ALTER TABLE public.provider_payouts ADD COLUMN IF NOT EXISTS review_required boolean NOT NULL DEFAULT false;
ALTER TABLE public.provider_payouts ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

CREATE OR REPLACE FUNCTION public.stamp_provider_payout_update()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := GREATEST(clock_timestamp(), OLD.updated_at + interval '1 microsecond');
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS set_provider_payouts_updated_at ON public.provider_payouts;
CREATE TRIGGER set_provider_payouts_updated_at
  BEFORE UPDATE ON public.provider_payouts
  FOR EACH ROW EXECUTE FUNCTION public.stamp_provider_payout_update();

-- Keep references claimed by this workflow even if a legacy financial record is
-- corrected later. Historical, unclaimed receipt columns are still checked.
CREATE TABLE IF NOT EXISTS public.provider_payout_review_evidence (
  evidence_reference text PRIMARY KEY,
  payout_id uuid NOT NULL UNIQUE REFERENCES public.provider_payouts(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('record_paid', 'record_no_transfer'))
);

ALTER TABLE public.provider_payout_review_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_payout_review_evidence FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS provider_payouts_normalized_mpesa_receipt_idx
  ON public.provider_payouts (upper(btrim(mpesa_receipt_number))) WHERE mpesa_receipt_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS booking_payments_normalized_mpesa_receipt_idx
  ON public.booking_payments (upper(btrim(mpesa_receipt_number))) WHERE mpesa_receipt_number IS NOT NULL;

-- Booking payments and provider payouts use the same M-Pesa receipt namespace.
-- Serialize new copies of a normalized receipt across the two directions.
CREATE OR REPLACE FUNCTION public.guard_booking_and_payout_receipt()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  receipt text := NULLIF(upper(btrim(NEW.mpesa_receipt_number)), '');
BEGIN
  IF receipt IS NULL OR (TG_OP = 'UPDATE' AND receipt = upper(btrim(OLD.mpesa_receipt_number))) THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(84322, hashtext(receipt));

  IF TG_TABLE_NAME = 'booking_payments' THEN
    IF EXISTS (SELECT 1 FROM public.provider_payouts WHERE mpesa_receipt_number IS NOT NULL
        AND upper(btrim(mpesa_receipt_number)) = receipt)
      OR EXISTS (SELECT 1 FROM public.provider_payout_review_evidence
        WHERE evidence_reference = receipt AND action = 'record_paid') THEN
      RAISE EXCEPTION 'M-Pesa receipt is already associated with a provider payout.' USING ERRCODE = '23505';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM public.booking_payments WHERE mpesa_receipt_number IS NOT NULL
        AND upper(btrim(mpesa_receipt_number)) = receipt)
      OR EXISTS (SELECT 1 FROM public.provider_payouts WHERE id <> NEW.id AND mpesa_receipt_number IS NOT NULL
        AND upper(btrim(mpesa_receipt_number)) = receipt)
      OR EXISTS (SELECT 1 FROM public.provider_payout_review_evidence
        WHERE evidence_reference = receipt AND payout_id <> NEW.id) THEN
      RAISE EXCEPTION 'M-Pesa receipt is already associated with another transaction.' USING ERRCODE = '23505';
    END IF;
  END IF;

  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.guard_booking_and_payout_receipt() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS guard_booking_and_payout_receipt ON public.booking_payments;
CREATE TRIGGER guard_booking_and_payout_receipt
  BEFORE INSERT OR UPDATE OF mpesa_receipt_number ON public.booking_payments
  FOR EACH ROW EXECUTE FUNCTION public.guard_booking_and_payout_receipt();

DROP TRIGGER IF EXISTS guard_booking_and_payout_receipt ON public.provider_payouts;
CREATE TRIGGER guard_booking_and_payout_receipt
  BEFORE INSERT OR UPDATE OF mpesa_receipt_number ON public.provider_payouts
  FOR EACH ROW EXECUTE FUNCTION public.guard_booking_and_payout_receipt();

CREATE OR REPLACE FUNCTION public.review_provider_payout(
  p_payout_id uuid,
  p_admin_id uuid,
  p_expected_updated_at timestamptz,
  p_action text,
  p_reason text,
  p_evidence_reference text DEFAULT NULL,
  p_amount numeric DEFAULT NULL,
  p_destination_last_four text DEFAULT NULL,
  p_statement_confirmed boolean DEFAULT false
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  payout public.provider_payouts%ROWTYPE;
  target_provider uuid;
  provider_user uuid;
  include_notice boolean;
  destination text;
  available_balance numeric;
  recorded_at timestamptz;
  financial_review boolean := p_action IN ('record_paid', 'record_no_transfer');
  reason text := regexp_replace(COALESCE(p_reason, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  evidence text := upper(btrim(p_evidence_reference));
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  IF p_action IS NULL OR p_action NOT IN ('record_paid', 'record_no_transfer', 'add_note', 'flag_for_review', 'clear_flag')
    OR length(reason) NOT BETWEEN 1 AND 800 OR reason ~ '[^[:space:]@]+@[^[:space:]@]+'
    OR reason ~ '([0-9][[:blank:]().+-]*){9}' THEN
    RAISE EXCEPTION 'Choose a payout review action and enter a reason of 1–800 characters without contact details.' USING ERRCODE = '22023';
  END IF;

  IF financial_review THEN
    IF p_statement_confirmed IS NOT TRUE OR p_amount IS NULL OR p_amount <= 0
      OR p_amount::text IN ('NaN', 'Infinity', '-Infinity') OR p_amount <> round(p_amount, 2)
      OR p_destination_last_four IS NULL OR p_destination_last_four !~ '^[0-9]{4}$'
      OR evidence IS NULL OR regexp_replace(evidence, '[_-]', '', 'g') ~ '[0-9]{9}'
      OR (p_action = 'record_paid' AND (evidence !~ '^[A-Z0-9]{10}$' OR evidence !~ '[A-Z]'))
      OR (p_action = 'record_no_transfer' AND (evidence !~ '^[A-Z0-9][A-Z0-9_-]{5,39}$'
        OR evidence !~ '[A-Z]' OR evidence !~ '[0-9]')) THEN
      RAISE EXCEPTION 'Confirm the M-Pesa evidence, exact amount and the last four digits of the recipient number.' USING ERRCODE = '22023';
    END IF;

    -- Incoming settlement locks a receipt before updating the provider wallet.
    PERFORM pg_advisory_xact_lock(84322, hashtext(evidence));
  ELSE
    evidence := NULL;
  END IF;

  SELECT provider_id INTO target_provider FROM public.provider_payouts WHERE id = p_payout_id;
  IF NOT FOUND THEN RETURN 'conflict'; END IF;

  -- Match the provider-first order of request_provider_payout and account erasure.
  SELECT user_id INTO provider_user FROM public.service_providers WHERE id = target_provider FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN 'conflict'; END IF;

  SELECT * INTO payout FROM public.provider_payouts WHERE id = p_payout_id AND provider_id = target_provider FOR UPDATE;
  IF NOT FOUND OR payout.updated_at IS DISTINCT FROM p_expected_updated_at THEN RETURN 'conflict'; END IF;

  PERFORM 1 FROM public.user_roles WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501'; END IF;

  IF financial_review THEN
    IF payout.status NOT IN ('pending', 'processing') OR payout.payout_method <> 'mpesa'
      OR payout.currency IS DISTINCT FROM 'KES' OR payout.amount <= 0
      OR payout.amount::text IN ('NaN', 'Infinity', '-Infinity')
      OR NOT EXISTS (SELECT 1 FROM public.provider_wallet_ledger WHERE payout_id = payout.id
        AND entry_type = 'debit_payout' AND provider_id = payout.provider_id AND amount = -payout.amount)
      OR EXISTS (SELECT 1 FROM public.provider_wallet_ledger WHERE payout_id = payout.id AND entry_type = 'reversal_payout') THEN
      RETURN 'payout_review_required';
    END IF;

    destination := regexp_replace(btrim(payout.mpesa_phone), '[[:space:]()-]', '', 'g');
    IF destination IS NULL OR destination !~ '^(\+?254|0)?[17][0-9]{8}$'
      OR payout.amount IS DISTINCT FROM p_amount OR right(destination, 4) IS DISTINCT FROM p_destination_last_four THEN
      RETURN 'evidence_mismatch';
    END IF;

    SELECT NOT (profile.metadata->>'erased_at' IS NOT NULL
      AND profile.email IS NOT DISTINCT FROM ('erased-' || replace(profile.id::text, '-', '') || '@erased.invalid'))
    INTO include_notice FROM public.profiles AS profile WHERE profile.id = provider_user FOR SHARE;

    IF p_action = 'record_no_transfer' AND (include_notice IS NOT TRUE
      OR NULLIF(btrim(payout.mpesa_receipt_number), '') IS NOT NULL OR payout.processed_at IS NOT NULL
      OR NULLIF(btrim(payout.mpesa_conversation_id), '') IS NOT NULL
      OR NULLIF(btrim(payout.mpesa_originator_id), '') IS NOT NULL) THEN
      RETURN 'payout_review_required';
    END IF;

    IF (p_action = 'record_paid' AND NULLIF(btrim(payout.mpesa_receipt_number), '') IS NOT NULL
        AND upper(btrim(payout.mpesa_receipt_number)) <> evidence)
      OR EXISTS (SELECT 1 FROM public.booking_payments WHERE mpesa_receipt_number IS NOT NULL
        AND upper(btrim(mpesa_receipt_number)) = evidence)
      OR EXISTS (SELECT 1 FROM public.provider_payouts WHERE id <> payout.id AND mpesa_receipt_number IS NOT NULL
        AND upper(btrim(mpesa_receipt_number)) = evidence) THEN
      RETURN 'receipt_in_use';
    END IF;

    INSERT INTO public.provider_payout_review_evidence (evidence_reference, payout_id, action)
    VALUES (evidence, payout.id, p_action) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN 'receipt_in_use'; END IF;
  END IF;

  recorded_at := clock_timestamp();
  CASE p_action
    WHEN 'record_paid' THEN
      UPDATE public.provider_payouts SET status = 'completed', mpesa_receipt_number = evidence,
        processed_at = COALESCE(processed_at, recorded_at), failure_reason = NULL,
        review_required = false, reviewed_at = recorded_at WHERE id = payout.id;

    WHEN 'record_no_transfer' THEN
      UPDATE public.service_providers SET wallet_balance = wallet_balance + payout.amount
      WHERE id = payout.provider_id RETURNING wallet_balance INTO STRICT available_balance;
      INSERT INTO public.provider_wallet_ledger (provider_id, entry_type, amount, balance_after, payout_id, note)
      VALUES (payout.provider_id, 'reversal_payout', payout.amount, available_balance, payout.id, 'M-Pesa confirmed no transfer.');
      UPDATE public.provider_payouts SET status = 'failed', processed_at = recorded_at,
        failure_reason = 'M-Pesa confirmed no transfer. The funds were returned to the provider wallet.',
        review_required = false, reviewed_at = recorded_at WHERE id = payout.id;

    WHEN 'flag_for_review' THEN
      IF payout.review_required THEN RETURN 'conflict'; END IF;
      UPDATE public.provider_payouts SET review_required = true, reviewed_at = NULL WHERE id = payout.id;

    WHEN 'clear_flag' THEN
      IF NOT payout.review_required THEN RETURN 'conflict'; END IF;
      UPDATE public.provider_payouts SET review_required = false, reviewed_at = recorded_at WHERE id = payout.id;

    WHEN 'add_note' THEN
      UPDATE public.provider_payouts SET updated_at = recorded_at WHERE id = payout.id;
  END CASE;

  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id, details)
  VALUES (p_admin_id, 'admin', 'provider_payout_review_' || p_action, 'provider_payout', payout.id,
    jsonb_build_object('reason', reason, 'outcome', p_action, 'previous_status', payout.status,
      'amount', payout.amount, 'currency', payout.currency, 'evidence_reference', evidence));

  IF financial_review AND include_notice IS TRUE THEN
    INSERT INTO public.notifications (user_id, user_role, type, title, message, provider_id, action_url, in_app, email, sms, metadata)
    VALUES (provider_user, 'provider', 'system',
      CASE WHEN p_action = 'record_paid' THEN 'M-Pesa payout confirmed' ELSE 'Payout funds returned' END,
      CASE WHEN p_action = 'record_paid' THEN 'Your M-Pesa payout has been confirmed. You can view the receipt in payout activity.'
        ELSE 'M-Pesa confirmed the payout was not sent. The funds are back in your available balance.' END,
      payout.provider_id, '/dashboard/provider/earnings?type=payout#activity', true, false, false,
      jsonb_build_object('event', 'provider_payout_reviewed', 'payout_id', payout.id));
  END IF;

  RETURN p_action;
END
$$;

REVOKE ALL ON FUNCTION public.review_provider_payout(uuid, uuid, timestamptz, text, text, text, numeric, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_provider_payout(uuid, uuid, timestamptz, text, text, text, numeric, text, boolean)
  TO service_role;

-- Erasure deletes notifications before locking the provider; cover notices
-- committed in that gap when the recipient profile is finally tombstoned.
CREATE OR REPLACE FUNCTION public.remove_erased_provider_payout_notices()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.notifications WHERE user_id = NEW.id AND type = 'system'
    AND metadata->>'event' = 'provider_payout_reviewed';
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS remove_erased_provider_payout_notices ON public.profiles;
CREATE TRIGGER remove_erased_provider_payout_notices
  AFTER UPDATE OF email, metadata ON public.profiles FOR EACH ROW WHEN (
    NEW.metadata->>'erased_at' IS NOT NULL
    AND NEW.email = ('erased-' || replace(NEW.id::text, '-', '') || '@erased.invalid')
    AND (OLD.metadata->>'erased_at' IS NULL OR OLD.email IS DISTINCT FROM NEW.email)
  ) EXECUTE FUNCTION public.remove_erased_provider_payout_notices();

REVOKE ALL ON FUNCTION public.stamp_provider_payout_update(), public.remove_erased_provider_payout_notices()
  FROM PUBLIC, anon, authenticated, service_role;
