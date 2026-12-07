ALTER TABLE public.booking_payments ADD COLUMN IF NOT EXISTS reconciliation_reviewed_at timestamptz;

-- Claim the booking before crediting a new payment. Historical payments and the
-- append-only wallet ledger are kept as-is and also count as prior settlement.
CREATE TABLE IF NOT EXISTS public.booking_payment_settlement_claims (
  booking_id uuid PRIMARY KEY REFERENCES public.bookings(id) ON DELETE RESTRICT,
  payment_id uuid NOT NULL UNIQUE REFERENCES public.booking_payments(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.booking_payment_settlement_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_payment_settlement_claims FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.stamp_booking_payment_update()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := GREATEST(clock_timestamp(), OLD.updated_at + interval '1 microsecond');
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS set_booking_payments_updated_at ON public.booking_payments;
CREATE TRIGGER set_booking_payments_updated_at
  BEFORE UPDATE ON public.booking_payments
  FOR EACH ROW EXECUTE FUNCTION public.stamp_booking_payment_update();

CREATE OR REPLACE FUNCTION public.has_other_booking_settlement(p_booking_id uuid, p_payment_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.booking_payment_settlement_claims
    WHERE booking_id = p_booking_id AND payment_id <> p_payment_id
  ) OR EXISTS (
    SELECT 1 FROM public.booking_payments AS other
    WHERE other.booking_id = p_booking_id AND other.id <> p_payment_id AND (
      other.status IN ('completed', 'refunded') OR EXISTS (
        SELECT 1 FROM public.provider_wallet_ledger AS credit
        WHERE credit.payment_id = other.id AND credit.entry_type = 'credit_payment'
      )
    )
  );
$$;

REVOKE ALL ON FUNCTION public.has_other_booking_settlement(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- The only work here is synchronising an already settled payment's local booking.
-- Keep disputes and refund reviews in their operational state. Never mark a
-- terminal or otherwise incompatible booking as completed.
CREATE OR REPLACE FUNCTION public.sync_settled_booking_fields(p_payment_id uuid, p_actor_id uuid, p_actor_role text)
RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  payment public.booking_payments%ROWTYPE;
  booking public.bookings%ROWTYPE;
  has_open_dispute boolean;
  old_actor_id text := current_setting('app.current_user_id', true);
  old_actor_role text := current_setting('app.current_user_role', true);
BEGIN
  SELECT * INTO payment FROM public.booking_payments WHERE id = p_payment_id AND status = 'completed';
  IF NOT FOUND THEN RETURN false; END IF;

  BEGIN
    SELECT * INTO booking FROM public.bookings WHERE id = payment.booking_id FOR NO KEY UPDATE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RETURN false;
  END;
  IF NOT FOUND OR booking.customer_id IS DISTINCT FROM payment.payer_id OR booking.provider_id IS DISTINCT FROM payment.provider_id
    OR (booking.payment_ref IS NOT NULL AND payment.mpesa_receipt_number IS NOT NULL
      AND upper(btrim(booking.payment_ref)) <> upper(btrim(payment.mpesa_receipt_number))) THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.booking_disputes AS dispute
    WHERE dispute.booking_id = booking.id AND (dispute.status IN ('open', 'investigating')
      OR dispute.refund_status IN ('pending', 'approved'))
  ) INTO has_open_dispute;

  IF booking.status = 'disputed' AND has_open_dispute THEN
    UPDATE public.bookings SET payment_status = 'paid', payment_ref = COALESCE(payment.mpesa_receipt_number, payment_ref)
    WHERE id = booking.id;
    RETURN true;
  END IF;
  IF has_open_dispute OR booking.status NOT IN ('payment_pending', 'payment_failed', 'customer_confirmed', 'resolved') THEN
    RETURN false;
  END IF;

  PERFORM set_config('app.current_user_id', p_actor_id::text, true);
  PERFORM set_config('app.current_user_role', p_actor_role, true);
  IF booking.status IN ('payment_failed', 'customer_confirmed') THEN
    UPDATE public.bookings SET status = 'payment_pending' WHERE id = booking.id;
  END IF;
  UPDATE public.bookings SET status = 'resolved', payment_status = 'paid',
    payment_ref = COALESCE(payment.mpesa_receipt_number, payment_ref) WHERE id = booking.id;
  PERFORM set_config('app.current_user_id', COALESCE(old_actor_id, ''), true);
  PERFORM set_config('app.current_user_role', COALESCE(old_actor_role, ''), true);
  RETURN true;
END
$$;

REVOKE ALL ON FUNCTION public.sync_settled_booking_fields(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.settle_booking_payment(
  p_payment_id uuid,
  p_receipt_number text DEFAULT NULL,
  p_result_code integer DEFAULT NULL,
  p_result_desc text DEFAULT NULL,
  p_claimed_amount numeric DEFAULT NULL,
  p_verified_by text DEFAULT 'authoritative_query',
  p_operator_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_payment public.booking_payments%ROWTYPE;
  v_booking_id uuid;
  v_new_balance numeric(12,2);
  v_mismatch boolean := false;
  v_booking_moved boolean := false;
  v_booking_err text;
  v_receipt text;
  v_input_receipt text := NULLIF(upper(btrim(p_receipt_number)), '');
  v_conflict text;
  v_note text;
BEGIN
  IF p_verified_by IS NULL OR p_verified_by NOT IN ('authoritative_query', 'manual_reconciliation') THEN
    RAISE EXCEPTION 'settle_booking_payment: p_verified_by must name an authoritative source, got %', p_verified_by;
  END IF;

  SELECT booking_id INTO v_booking_id FROM public.booking_payments WHERE id = p_payment_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found', 'credited', false); END IF;

  -- Both known settlement entry points acquire this lock before any row locks.
  PERFORM pg_advisory_xact_lock(84321, hashtext(v_booking_id::text));
  SELECT * INTO v_payment FROM public.booking_payments WHERE id = p_payment_id AND booking_id = v_booking_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found', 'credited', false); END IF;

  IF v_payment.status IN ('completed', 'refunded') THEN
    RETURN jsonb_build_object('outcome', 'not_settleable', 'current_status', v_payment.status, 'credited', false);
  END IF;
  IF p_verified_by = 'authoritative_query' THEN
    IF v_payment.status NOT IN ('pending', 'processing') THEN
      RETURN jsonb_build_object('outcome', 'not_settleable', 'current_status', v_payment.status, 'credited', false);
    END IF;
  ELSE
    IF p_operator_id IS NULL THEN
      RAISE EXCEPTION 'settle_booking_payment: manual_reconciliation requires p_operator_id';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_operator_id) THEN
      RAISE EXCEPTION 'settle_booking_payment: operator % does not exist', p_operator_id;
    END IF;
    IF v_payment.status NOT IN ('pending', 'processing', 'failed') THEN
      RETURN jsonb_build_object('outcome', 'not_settleable', 'current_status', v_payment.status, 'credited', false);
    END IF;
  END IF;

  v_receipt := COALESCE(NULLIF(upper(btrim(v_payment.mpesa_receipt_number)), ''), v_input_receipt);
  IF public.has_other_booking_settlement(v_booking_id, p_payment_id) OR EXISTS (
    SELECT 1 FROM public.provider_wallet_ledger WHERE payment_id = p_payment_id AND entry_type = 'credit_payment'
  ) THEN
    v_conflict := 'duplicate_settlement';
  ELSIF NOT EXISTS (SELECT 1 FROM public.bookings AS booking WHERE booking.id = v_booking_id
    AND booking.customer_id = v_payment.payer_id AND booking.provider_id = v_payment.provider_id) THEN
    v_conflict := 'payment_review_required';
  ELSIF v_input_receipt IS NOT NULL AND v_receipt IS DISTINCT FROM v_input_receipt THEN
    v_conflict := 'receipt_in_use';
  ELSIF v_receipt IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.booking_payments AS other
    WHERE other.id <> p_payment_id AND upper(btrim(other.mpesa_receipt_number)) = v_receipt
  ) THEN
    v_conflict := 'receipt_in_use';
  END IF;

  v_mismatch := p_claimed_amount IS NOT NULL AND p_claimed_amount <> v_payment.amount;
  IF v_conflict IS NULL THEN
    BEGIN
      INSERT INTO public.booking_payment_settlement_claims (booking_id, payment_id)
      VALUES (v_booking_id, p_payment_id) ON CONFLICT DO NOTHING;
      IF NOT FOUND THEN
        v_conflict := 'duplicate_settlement';
      ELSE
        UPDATE public.booking_payments
        SET status = 'completed', mpesa_receipt_number = v_receipt,
          mpesa_result_code = COALESCE(p_result_code, mpesa_result_code),
          mpesa_result_desc = COALESCE(p_result_desc, mpesa_result_desc), confirmed_at = now(),
          settlement_verified_by = p_verified_by, claimed_amount = COALESCE(p_claimed_amount, claimed_amount),
          amount_mismatch = v_mismatch,
          metadata = (COALESCE(metadata, '{}'::jsonb) - 'settlement_conflict') || jsonb_build_object(
            'settled_at', now(), 'settlement_verified_by', p_verified_by, 'claimed_amount', p_claimed_amount,
            'amount_mismatch', v_mismatch, 'operator_id', p_operator_id,
            'recovered_from_status', CASE WHEN v_payment.status = 'failed' THEN v_payment.status::text END
          )
        WHERE id = p_payment_id;
      END IF;
    EXCEPTION WHEN unique_violation THEN
      -- The failed write rolls back its claim so a correct reference remains recoverable.
      v_conflict := 'receipt_in_use';
    END;
  END IF;

  IF v_conflict IS NOT NULL THEN
    UPDATE public.booking_payments SET needs_reconciliation = true, reconciliation_reviewed_at = NULL,
      reconciliation_note = CASE v_conflict
        WHEN 'duplicate_settlement' THEN 'Another settlement is already recorded for this booking. Review the original charge.'
        WHEN 'receipt_in_use' THEN 'The receipt conflicts with an existing record. Review the original charge.'
        ELSE 'This payment does not match the booking participants. Review the original charge.'
      END,
      metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('settlement_conflict', v_conflict)
    WHERE id = p_payment_id;
    RETURN jsonb_build_object('outcome', v_conflict, 'credited', false);
  END IF;

  UPDATE public.service_providers SET wallet_balance = wallet_balance + v_payment.provider_amount,
    total_earnings = total_earnings + v_payment.provider_amount
  WHERE id = v_payment.provider_id RETURNING wallet_balance INTO v_new_balance;
  IF v_new_balance IS NULL THEN RAISE EXCEPTION 'settle_booking_payment: provider % not found', v_payment.provider_id; END IF;

  v_note := format('settled via %s, receipt %s', p_verified_by, COALESCE(v_receipt, 'none'));
  IF p_operator_id IS NOT NULL THEN v_note := format('%s, recovered by operator %s', v_note, p_operator_id); END IF;
  INSERT INTO public.provider_wallet_ledger (provider_id, entry_type, amount, balance_after, payment_id, note)
  VALUES (v_payment.provider_id, 'credit_payment', v_payment.provider_amount, v_new_balance, p_payment_id, v_note);

  BEGIN
    v_booking_moved := public.sync_settled_booking_fields(p_payment_id, COALESCE(p_operator_id, v_payment.payer_id),
      CASE WHEN p_operator_id IS NULL THEN 'customer' ELSE 'admin' END);
  EXCEPTION WHEN OTHERS THEN
    v_booking_err := SQLERRM;
  END;
  IF NOT v_booking_moved THEN
    v_booking_err := COALESCE(v_booking_err, 'Booking status requires separate review.');
    UPDATE public.booking_payments SET needs_reconciliation = true, reconciliation_reviewed_at = NULL,
      reconciliation_note = 'Payment settled and wallet credited. The booking still needs review.' WHERE id = p_payment_id;
  END IF;

  RETURN jsonb_build_object('outcome', 'settled', 'credited', true, 'verified_by', p_verified_by,
    'operator_id', p_operator_id, 'credited_amount', v_payment.provider_amount, 'balance_after', v_new_balance,
    'amount_mismatch', v_mismatch, 'booking_moved', v_booking_moved, 'booking_error', v_booking_err);
END
$$;

REVOKE ALL ON FUNCTION public.settle_booking_payment(uuid, text, integer, text, numeric, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_booking_payment(uuid, text, integer, text, numeric, text, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.reconcile_booking_payment(
  p_payment_id uuid,
  p_admin_id uuid,
  p_expected_updated_at timestamptz,
  p_action text,
  p_reason text,
  p_receipt_number text DEFAULT NULL,
  p_amount numeric DEFAULT NULL,
  p_currency text DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  booking public.bookings%ROWTYPE;
  payment public.booking_payments%ROWTYPE;
  target_booking_id uuid;
  provider_user_id uuid;
  reason text := NULLIF(regexp_replace(p_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  receipt text := NULLIF(upper(btrim(p_receipt_number)), '');
  result text;
  settlement jsonb;
  synced boolean := false;
  matching_credit boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('record_settlement', 'attach_receipt', 'sync_booking', 'dismiss_no_charge', 'flag_for_review', 'add_note')
    OR reason IS NULL OR length(reason) > 1000 THEN
    RAISE EXCEPTION 'Choose a reconciliation action and provide a reason between 1 and 1000 characters.' USING ERRCODE = '22023';
  END IF;
  IF p_action IN ('record_settlement', 'attach_receipt') AND (receipt IS NULL OR receipt !~ '^[A-Z0-9]{10}$'
    OR p_currency IS DISTINCT FROM 'KES' OR p_amount IS NULL OR p_amount <= 0
    OR p_amount::text IN ('NaN', 'Infinity', '-Infinity') OR p_amount <> round(p_amount, 2)) THEN
    RAISE EXCEPTION 'Enter the verified M-Pesa receipt, currency and exact amount.' USING ERRCODE = '22023';
  END IF;

  SELECT target.booking_id INTO target_booking_id FROM public.booking_payments AS target WHERE target.id = p_payment_id;
  IF NOT FOUND THEN RETURN 'conflict'; END IF;
  PERFORM pg_advisory_xact_lock(84321, hashtext(target_booking_id::text));
  SELECT * INTO payment FROM public.booking_payments AS target
  WHERE target.id = p_payment_id AND target.booking_id = target_booking_id FOR UPDATE;
  IF NOT FOUND OR payment.updated_at IS DISTINCT FROM p_expected_updated_at THEN RETURN 'conflict'; END IF;

  -- Dispute filing and review already hold the booking before checking payments.
  -- Never wait on that booking while holding a payment row lock.
  BEGIN
    SELECT * INTO booking FROM public.bookings WHERE id = target_booking_id FOR NO KEY UPDATE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RETURN 'conflict';
  END;
  IF NOT FOUND THEN RETURN 'conflict'; END IF;

  PERFORM 1 FROM public.user_roles WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501'; END IF;

  IF p_action NOT IN ('add_note', 'flag_for_review') AND (booking.customer_id IS DISTINCT FROM payment.payer_id
    OR booking.provider_id IS DISTINCT FROM payment.provider_id OR payment.payment_method <> 'mpesa'
    OR payment.currency IS DISTINCT FROM 'KES' OR COALESCE(booking.currency, 'KES') IS DISTINCT FROM payment.currency
    OR payment.amount <= 0 OR payment.amount::text IN ('NaN', 'Infinity', '-Infinity')) THEN
    RETURN 'payment_review_required';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.provider_wallet_ledger AS credit
    WHERE credit.payment_id = payment.id AND credit.entry_type = 'credit_payment'
      AND credit.provider_id = payment.provider_id AND credit.amount = payment.provider_amount
  ) INTO matching_credit;

  IF p_action IN ('attach_receipt', 'sync_booking') AND public.has_other_booking_settlement(booking.id, payment.id) THEN
    RETURN 'duplicate_settlement';
  END IF;

  CASE p_action
    WHEN 'record_settlement' THEN
      IF (payment.status NOT IN ('pending', 'processing', 'failed')) OR (
        payment.status IN ('pending', 'processing') AND payment.needs_reconciliation IS NOT TRUE
          AND (payment.created_at IS NULL OR payment.created_at >= now() - interval '15 minutes')
      ) OR payment.amount IS DISTINCT FROM p_amount OR payment.confirmed_at IS NOT NULL OR matching_credit
        OR payment.provider_amount <= 0 OR payment.provider_amount::text IN ('NaN', 'Infinity', '-Infinity') THEN
        RETURN 'payment_review_required';
      END IF;
      IF payment.mpesa_receipt_number IS NOT NULL AND upper(btrim(payment.mpesa_receipt_number)) <> receipt THEN
        RETURN 'receipt_in_use';
      END IF;

      settlement := public.settle_booking_payment(payment.id, receipt, 0, 'Externally verified M-Pesa settlement',
        p_amount, 'manual_reconciliation', p_admin_id);
      IF (settlement->>'outcome') IN ('duplicate_settlement', 'receipt_in_use', 'payment_review_required') THEN
        RETURN settlement->>'outcome';
      END IF;
      IF settlement->>'outcome' IS DISTINCT FROM 'settled' OR (settlement->>'credited')::boolean IS NOT TRUE THEN
        RETURN 'conflict';
      END IF;

      synced := (settlement->>'booking_moved')::boolean IS TRUE;
      IF synced THEN
        UPDATE public.booking_payments SET needs_reconciliation = false, reconciliation_note = NULL,
          reconciliation_reviewed_at = clock_timestamp() WHERE id = payment.id;
      END IF;
      result := CASE WHEN synced THEN 'settled' ELSE 'settled_needs_sync' END;

    WHEN 'attach_receipt' THEN
      IF payment.status <> 'completed' OR payment.confirmed_at IS NULL OR NOT matching_credit
        OR payment.amount IS DISTINCT FROM p_amount OR NULLIF(btrim(payment.mpesa_receipt_number), '') IS NOT NULL
        OR payment.settlement_verified_by IS NULL
        OR payment.settlement_verified_by NOT IN ('authoritative_query', 'manual_reconciliation') THEN
        RETURN 'payment_review_required';
      END IF;
      IF EXISTS (SELECT 1 FROM public.booking_payments AS other WHERE other.id <> payment.id
        AND upper(btrim(other.mpesa_receipt_number)) = receipt) THEN
        RETURN 'receipt_in_use';
      END IF;
      BEGIN
        UPDATE public.booking_payments SET mpesa_receipt_number = receipt, amount_mismatch = false,
          metadata = COALESCE(metadata, '{}'::jsonb) - 'settlement_conflict' WHERE id = payment.id;
      EXCEPTION WHEN unique_violation THEN
        RETURN 'receipt_in_use';
      END;

      BEGIN
        synced := public.sync_settled_booking_fields(payment.id, p_admin_id, 'admin');
      EXCEPTION WHEN check_violation OR raise_exception THEN
        synced := false;
      END;
      UPDATE public.booking_payments SET needs_reconciliation = NOT synced,
        reconciliation_note = CASE WHEN NOT synced THEN 'The verified receipt was recorded. The booking still needs review.' END,
        reconciliation_reviewed_at = CASE WHEN synced THEN clock_timestamp() END WHERE id = payment.id;
      result := CASE WHEN synced THEN 'receipt_attached' ELSE 'receipt_attached_needs_sync' END;

    WHEN 'sync_booking' THEN
      IF payment.status <> 'completed' OR payment.confirmed_at IS NULL OR NOT matching_credit
        OR payment.amount_mismatch IS TRUE OR payment.metadata->>'settlement_conflict' IS NOT NULL
        OR payment.settlement_verified_by IS NULL
        OR payment.settlement_verified_by NOT IN ('authoritative_query', 'manual_reconciliation') THEN
        RETURN 'payment_review_required';
      END IF;

      BEGIN
        synced := public.sync_settled_booking_fields(payment.id, p_admin_id, 'admin');
      EXCEPTION WHEN check_violation OR raise_exception THEN
        synced := false;
      END;
      IF NOT synced THEN RETURN 'booking_sync_required'; END IF;
      UPDATE public.booking_payments SET needs_reconciliation = false, reconciliation_note = NULL,
        reconciliation_reviewed_at = clock_timestamp() WHERE id = payment.id;
      result := 'booking_synced';

    WHEN 'dismiss_no_charge' THEN
      IF payment.status <> 'failed' OR payment.needs_reconciliation IS NOT TRUE OR payment.confirmed_at IS NOT NULL
        OR payment.amount_mismatch IS TRUE OR payment.mpesa_receipt_number IS NOT NULL
        OR NULLIF(btrim(payment.mpesa_checkout_request_id), '') IS NULL
        OR payment.metadata->>'settlement_conflict' IS NOT NULL OR payment.settlement_verified_by IS NOT NULL
        OR EXISTS (SELECT 1 FROM public.provider_wallet_ledger WHERE payment_id = payment.id AND entry_type = 'credit_payment')
        OR public.has_other_booking_settlement(booking.id, payment.id) THEN
        RETURN 'payment_review_required';
      END IF;
      UPDATE public.booking_payments SET needs_reconciliation = false, reconciliation_note = NULL,
        reconciliation_reviewed_at = clock_timestamp() WHERE id = payment.id;
      result := 'dismissed';

    WHEN 'flag_for_review' THEN
      IF payment.payment_method <> 'mpesa' OR payment.currency IS DISTINCT FROM 'KES'
        OR payment.status NOT IN ('pending', 'processing', 'failed', 'completed') THEN
        RETURN 'payment_review_required';
      END IF;
      UPDATE public.booking_payments SET needs_reconciliation = true, reconciliation_reviewed_at = NULL,
        reconciliation_note = COALESCE(reconciliation_note, 'An administrator flagged this payment for review.')
      WHERE id = payment.id;
      result := 'flagged';

    WHEN 'add_note' THEN
      UPDATE public.booking_payments SET updated_at = clock_timestamp() WHERE id = payment.id;
      result := 'note_added';
  END CASE;

  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id, details)
  VALUES (p_admin_id, 'admin', 'booking_payment_reconciliation_' || p_action, 'booking_payment', payment.id,
    jsonb_build_object('booking_id', booking.id, 'reason', reason, 'outcome', result,
      'previous_payment_status', payment.status, 'previous_amount_mismatch', payment.amount_mismatch,
      'previous_settlement_conflict', payment.metadata->>'settlement_conflict', 'amount', payment.amount, 'currency', payment.currency));

  IF p_action = 'record_settlement' THEN
    SELECT user_id INTO provider_user_id FROM public.service_providers WHERE id = booking.provider_id;
    WITH recipients AS (
      SELECT profile.id, profile.id = booking.customer_id AS is_customer
      FROM public.profiles AS profile WHERE profile.id IN (booking.customer_id, provider_user_id)
        AND profile.metadata->>'erased_at' IS NULL ORDER BY profile.id FOR SHARE
    )
    INSERT INTO public.notifications
      (user_id, user_role, type, title, message, booking_id, action_url, in_app, email, sms, metadata)
    SELECT id, CASE WHEN is_customer THEN 'customer' ELSE 'provider' END, 'system', 'M-Pesa payment recorded',
      CASE WHEN synced THEN 'The verified M-Pesa payment was recorded for this booking.'
        ELSE 'The verified M-Pesa payment was recorded. The booking status still needs review.' END,
      booking.id, CASE WHEN is_customer THEN '/dashboard/bookings/' || booking.id::text
        ELSE '/dashboard/provider/jobs/' || booking.id::text END,
      true, false, false, jsonb_build_object('event', 'booking_payment_reconciled')
    FROM recipients;
  END IF;

  RETURN result;
END
$$;

REVOKE ALL ON FUNCTION public.reconcile_booking_payment(uuid, uuid, timestamptz, text, text, text, numeric, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_booking_payment(uuid, uuid, timestamptz, text, text, text, numeric, text) TO service_role;

CREATE OR REPLACE FUNCTION public.remove_erased_booking_payment_notices()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.notifications WHERE user_id = NEW.id AND type = 'system'
    AND metadata->>'event' = 'booking_payment_reconciled';
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS remove_erased_booking_payment_notices ON public.profiles;
CREATE TRIGGER remove_erased_booking_payment_notices
  AFTER UPDATE OF email, metadata ON public.profiles FOR EACH ROW WHEN (
    NEW.metadata->>'erased_at' IS NOT NULL
    AND NEW.email = ('erased-' || replace(NEW.id::text, '-', '') || '@erased.invalid')
    AND (OLD.metadata->>'erased_at' IS NULL OR OLD.email IS DISTINCT FROM NEW.email)
  ) EXECUTE FUNCTION public.remove_erased_booking_payment_notices();

-- Expiry retires an open attempt. It must not discard an existing duplicate
-- settlement alert simply because that attempt has a checkout ID.
CREATE OR REPLACE FUNCTION public.expire_stale_booking_payments(
  p_older_than interval DEFAULT interval '15 minutes', p_booking_id uuid DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  expired_count integer;
BEGIN
  UPDATE public.booking_payments SET status = 'failed',
    failure_reason = CASE WHEN mpesa_checkout_request_id IS NULL
      THEN 'expired: no provider reference was ever recorded (possible orphan)'
      ELSE 'expired: no settlement received within the STK window' END,
    failed_at = now(), needs_reconciliation = needs_reconciliation OR mpesa_checkout_request_id IS NULL,
    reconciliation_note = CASE WHEN mpesa_checkout_request_id IS NULL
      THEN COALESCE(reconciliation_note, 'Orphan: expired with no checkout id. Verify the original charge in the provider portal.')
      ELSE reconciliation_note END,
    metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
      'expired_at', now(), 'orphan', mpesa_checkout_request_id IS NULL
    )
  WHERE status IN ('pending', 'processing') AND created_at < now() - p_older_than
    AND (p_booking_id IS NULL OR booking_id = p_booking_id);
  GET DIAGNOSTICS expired_count = ROW_COUNT;
  RETURN expired_count;
END
$$;

REVOKE ALL ON FUNCTION public.expire_stale_booking_payments(interval, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_stale_booking_payments(interval, uuid) TO service_role;

CREATE OR REPLACE VIEW public.admin_booking_payment_queue
WITH (security_invoker = true) AS
SELECT
  payment.id AS payment_id,
  payment.booking_id,
  payment.amount,
  payment.currency,
  payment.status AS payment_status,
  payment.created_at,
  booking.status AS booking_status,
  payment.mpesa_receipt_number AS receipt_number,
  payment.mpesa_checkout_request_id AS checkout_request_id,
  service.name AS service_name,
  provider.business_name AS provider_name,
  payment.status IN ('pending', 'processing') AS awaiting_confirmation,
  state.stale,
  payment.amount_mismatch,
  state.booking_out_of_sync,
  (
    state.stale OR state.booking_out_of_sync OR payment.needs_reconciliation
    OR (payment.amount_mismatch AND payment.reconciliation_reviewed_at IS NULL)
    OR (payment.status = 'completed' AND payment.payment_method = 'mpesa' AND payment.currency = 'KES'
      AND NULLIF(btrim(payment.mpesa_receipt_number), '') IS NULL)
  ) AS needs_review,
  payment.reconciliation_reviewed_at AS reviewed_at
FROM public.booking_payments AS payment
JOIN public.bookings AS booking ON booking.id = payment.booking_id
LEFT JOIN public.services AS service ON service.id = booking.service_id
LEFT JOIN public.service_providers AS provider ON provider.id = payment.provider_id
CROSS JOIN LATERAL (
  SELECT
    (
      payment.status IN ('pending', 'processing')
      AND payment.created_at < now() - interval '15 minutes'
    ) AS stale,
    (
      payment.status = 'completed'
      AND payment.confirmed_at IS NOT NULL
      AND payment.settlement_verified_by IS NOT NULL
      AND payment.settlement_verified_by IN ('authoritative_query', 'manual_reconciliation')
      AND (
        booking.payment_status IS DISTINCT FROM 'paid'
        OR (
          payment.mpesa_receipt_number IS NOT NULL
          AND upper(btrim(booking.payment_ref)) IS DISTINCT FROM upper(btrim(payment.mpesa_receipt_number))
        )
        OR (
          booking.status IS DISTINCT FROM 'resolved'
          AND NOT (
            booking.status = 'disputed'
            AND EXISTS (
              SELECT 1
              FROM public.booking_disputes AS dispute
              WHERE dispute.booking_id = booking.id
                AND (
                  dispute.status IN ('open', 'investigating')
                  OR dispute.refund_status IN ('pending', 'approved')
                )
            )
          )
        )
      )
    ) AS booking_out_of_sync
) AS state;

REVOKE ALL ON public.admin_booking_payment_queue
FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.admin_booking_payment_queue TO service_role;
