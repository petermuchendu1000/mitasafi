ALTER TABLE public.booking_payments
  ADD COLUMN IF NOT EXISTS collection_gateway text NOT NULL DEFAULT 'daraja',
  ADD COLUMN IF NOT EXISTS palpluss_reference text,
  ADD COLUMN IF NOT EXISTS palpluss_channel_id uuid,
  ADD COLUMN IF NOT EXISTS palpluss_transaction_id uuid,
  ADD COLUMN IF NOT EXISTS palpluss_last_checked_at timestamptz;

ALTER TABLE public.booking_payments DROP CONSTRAINT IF EXISTS booking_payments_collection_identity;
ALTER TABLE public.booking_payments
  ADD CONSTRAINT booking_payments_collection_identity CHECK (
    (collection_gateway = 'daraja' AND palpluss_reference IS NULL
      AND palpluss_channel_id IS NULL AND palpluss_transaction_id IS NULL AND palpluss_last_checked_at IS NULL)
    OR (collection_gateway = 'palpluss' AND payment_method = 'mpesa' AND currency = 'KES'
      AND palpluss_reference IS NOT NULL AND palpluss_reference ~ '^B[0-9A-F]{11}$'
      AND palpluss_channel_id IS NOT NULL AND mpesa_checkout_request_id IS NULL
      AND mpesa_merchant_request_id IS NULL)
  );

CREATE UNIQUE INDEX IF NOT EXISTS booking_payments_palpluss_reference_unique
  ON public.booking_payments (palpluss_reference) WHERE palpluss_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS booking_payments_palpluss_transaction_unique
  ON public.booking_payments (palpluss_transaction_id) WHERE palpluss_transaction_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS booking_payments_palpluss_recovery_queue
  ON public.booking_payments ((COALESCE(palpluss_last_checked_at, created_at)))
  WHERE collection_gateway = 'palpluss' AND status IN ('pending', 'processing');

CREATE OR REPLACE FUNCTION public.reserve_booking_palpluss_payment(
  p_booking_id uuid, p_customer_id uuid, p_reference text, p_channel_id uuid, p_phone text, p_idempotency_key uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  booking public.bookings%ROWTYPE;
  attempt public.booking_payments%ROWTYPE;
  commission record;
BEGIN
  IF p_booking_id IS NULL OR p_customer_id IS NULL OR p_channel_id IS NULL OR p_idempotency_key IS NULL
    OR p_reference IS NULL OR p_reference !~ '^B[0-9A-F]{11}$'
    OR p_phone IS NULL OR p_phone !~ '^254[17][0-9]{8}$' THEN
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;

  PERFORM pg_advisory_xact_lock(84321, hashtext(p_booking_id::text));
  SELECT * INTO booking FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR booking.customer_id IS DISTINCT FROM p_customer_id THEN
    RETURN jsonb_build_object('outcome', 'not_found');
  END IF;

  IF booking.payment_status = 'paid' OR EXISTS (
    SELECT 1 FROM public.booking_payment_settlement_claims WHERE booking_id = p_booking_id
  ) OR EXISTS (
    SELECT 1 FROM public.booking_payments AS previous WHERE previous.booking_id = p_booking_id
      AND (previous.status IN ('completed', 'refunded') OR EXISTS (
        SELECT 1 FROM public.provider_wallet_ledger WHERE payment_id = previous.id AND entry_type = 'credit_payment'
      ))
  ) THEN
    RETURN jsonb_build_object('outcome', 'already_paid');
  END IF;

  SELECT * INTO attempt FROM public.booking_payments
  WHERE booking_id = p_booking_id AND status IN ('pending', 'processing');
  IF FOUND THEN
    RETURN jsonb_build_object('outcome', 'open', 'payment_id', attempt.id);
  END IF;

  IF booking.status NOT IN ('customer_confirmed', 'payment_failed') OR booking.provider_id IS NULL
    OR COALESCE(booking.currency, 'KES') <> 'KES' OR booking.agreed_price IS NULL
    OR booking.agreed_price < 1 OR booking.agreed_price::text IN ('NaN', 'Infinity', '-Infinity') THEN
    RETURN jsonb_build_object('outcome', 'not_payable');
  END IF;

  SELECT * INTO commission FROM public.commission_breakdown(booking.agreed_price);
  IF NOT FOUND OR commission.config_id IS NULL OR commission.provider_amount_cents <= 0
    OR commission.total_cents::numeric / 100 <> booking.agreed_price THEN
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;

  INSERT INTO public.booking_payments (
    booking_id, payer_id, provider_id, amount, currency, platform_fee, provider_amount,
    payment_method, mpesa_phone, status, idempotency_key, metadata,
    commission_config_id, commission_rate_bps, commission_min_fee_cents,
    commission_max_fee_cents, commission_min_job_amount_cents,
    collection_gateway, palpluss_reference, palpluss_channel_id
  ) VALUES (
    booking.id, p_customer_id, booking.provider_id, booking.agreed_price, 'KES',
    commission.platform_fee_cents::numeric / 100, commission.provider_amount_cents::numeric / 100,
    'mpesa', p_phone, 'pending', p_idempotency_key::text,
    jsonb_build_object('commission_rate', round(commission.platform_fee_cents::numeric / commission.total_cents, 4),
      'booking_agreed_price', booking.agreed_price),
    commission.config_id, commission.rate_bps, commission.min_fee_cents,
    commission.max_fee_cents, commission.min_job_amount_cents, 'palpluss', p_reference, p_channel_id
  ) RETURNING * INTO attempt;

  PERFORM set_config('app.current_user_id', p_customer_id::text, true);
  PERFORM set_config('app.current_user_role', 'customer', true);
  UPDATE public.bookings SET status = 'payment_pending', payment_status = 'processing', payment_method = 'mpesa'
  WHERE id = booking.id;

  RETURN jsonb_build_object('outcome', 'reserved', 'payment_id', attempt.id, 'amount', attempt.amount);
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_booking_palpluss_transaction(
  p_reference text, p_transaction_id uuid, p_channel_id uuid, p_phone text, p_amount numeric,
  p_currency text, p_status text, p_receipt text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  attempt public.booking_payments%ROWTYPE;
  target_booking uuid;
  result jsonb;
  reason text;
BEGIN
  IF p_reference IS NULL OR p_reference !~ '^B[0-9A-F]{11}$' OR p_transaction_id IS NULL
    OR p_status IS NULL OR p_status NOT IN ('PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'CANCELLED', 'EXPIRED', 'REVERSED') THEN
    RETURN jsonb_build_object('outcome', 'unmatched');
  END IF;

  SELECT booking_id INTO target_booking FROM public.booking_payments
  WHERE collection_gateway = 'palpluss' AND palpluss_reference = p_reference;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unmatched'); END IF;

  PERFORM pg_advisory_xact_lock(84321, hashtext(target_booking::text));
  SELECT * INTO attempt FROM public.booking_payments
  WHERE collection_gateway = 'palpluss' AND palpluss_reference = p_reference AND booking_id = target_booking FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unmatched'); END IF;

  IF attempt.palpluss_channel_id IS DISTINCT FROM p_channel_id OR attempt.mpesa_phone IS DISTINCT FROM p_phone
    OR attempt.amount IS DISTINCT FROM p_amount OR attempt.currency IS DISTINCT FROM p_currency
    OR (attempt.palpluss_transaction_id IS NOT NULL AND attempt.palpluss_transaction_id <> p_transaction_id) THEN
    reason := 'PalPluss transaction does not match this payment. Verify the original charge in PalPluss.';
  ELSIF attempt.palpluss_transaction_id IS NULL THEN
    BEGIN
      UPDATE public.booking_payments SET palpluss_transaction_id = p_transaction_id WHERE id = attempt.id;
    EXCEPTION WHEN unique_violation THEN
      reason := 'PalPluss transaction is already linked elsewhere. Verify the original charge in PalPluss.';
    END;
  END IF;

  IF reason IS NOT NULL THEN
    UPDATE public.booking_payments SET needs_reconciliation = true, reconciliation_note = reason,
      reconciliation_reviewed_at = NULL WHERE id = attempt.id AND reconciliation_note IS DISTINCT FROM reason;
    RETURN jsonb_build_object('outcome', 'mismatch');
  END IF;

  IF p_status = 'REVERSED' OR (p_status = 'SUCCESS' AND attempt.status IN ('failed', 'cancelled')) THEN
    reason := CASE WHEN p_status = 'REVERSED' THEN 'PalPluss reports a reversal. Review the original charge and existing settlement.'
      ELSE 'PalPluss reports success after this attempt was closed. Review the original charge.' END;
    UPDATE public.booking_payments SET needs_reconciliation = true, reconciliation_note = reason,
      reconciliation_reviewed_at = NULL WHERE id = attempt.id AND reconciliation_note IS DISTINCT FROM reason;
    RETURN jsonb_build_object('outcome', 'mismatch');
  END IF;

  IF attempt.status NOT IN ('pending', 'processing') THEN
    RETURN jsonb_build_object('outcome', 'duplicate');
  END IF;

  IF p_status IN ('PENDING', 'PROCESSING') THEN
    RETURN jsonb_build_object('outcome', 'pending');
  END IF;

  IF p_status = 'SUCCESS' AND (p_receipt IS NULL OR p_receipt !~ '^[A-Z0-9]{10}$' OR p_receipt !~ '[A-Z]') THEN
    reason := 'PalPluss confirms success. The verified M-Pesa receipt is still missing.';
    UPDATE public.booking_payments SET needs_reconciliation = true, reconciliation_note = reason,
      reconciliation_reviewed_at = NULL WHERE id = attempt.id AND reconciliation_note IS DISTINCT FROM reason;
    RETURN jsonb_build_object('outcome', 'pending');
  END IF;

  -- Clear provisional alerts before the ledger recomputes whether the attempt still needs review.
  UPDATE public.booking_payments SET needs_reconciliation = false, reconciliation_note = NULL
  WHERE id = attempt.id AND reconciliation_note IN (
    'PalPluss initiation was not confirmed. Verify the original charge in PalPluss.',
    'PalPluss confirms success. The verified M-Pesa receipt is still missing.'
  );

  IF p_status = 'SUCCESS' THEN
    result := public.settle_booking_payment(attempt.id, p_receipt, 0,
      'Confirmed by PalPluss', p_amount, 'authoritative_query');
    IF result->>'outcome' = 'settled' THEN
      RETURN jsonb_build_object('outcome', 'settled', 'payment_id', attempt.id);
    END IF;
    RETURN jsonb_build_object('outcome', 'mismatch');
  END IF;

  reason := CASE p_status WHEN 'CANCELLED' THEN 'The M-Pesa prompt was cancelled.'
    WHEN 'EXPIRED' THEN 'The M-Pesa prompt expired.' ELSE 'M-Pesa did not complete this payment.' END;
  result := public.fail_booking_payment(attempt.id, -1, reason);
  IF result->>'outcome' = 'failed_recorded' THEN
    RETURN jsonb_build_object('outcome', 'failed', 'payment_id', attempt.id, 'reason', reason);
  END IF;
  RETURN jsonb_build_object('outcome', 'duplicate');
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_booking_palpluss_start(p_payment_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  attempt public.booking_payments%ROWTYPE;
  target_booking uuid;
  result jsonb;
BEGIN
  SELECT booking_id INTO target_booking FROM public.booking_payments WHERE id = p_payment_id AND collection_gateway = 'palpluss';
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(84321, hashtext(target_booking::text));
  SELECT * INTO attempt FROM public.booking_payments WHERE id = p_payment_id AND booking_id = target_booking FOR UPDATE;
  IF NOT FOUND OR attempt.palpluss_transaction_id IS NOT NULL OR attempt.status NOT IN ('pending', 'processing') THEN
    RETURN false;
  END IF;
  result := public.fail_booking_payment(attempt.id, -1, 'M-Pesa could not start the payment.');
  RETURN result->>'outcome' = 'failed_recorded';
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_booking_palpluss_recovery()
RETURNS TABLE (palpluss_reference text, palpluss_channel_id uuid, palpluss_transaction_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH candidates AS (
    SELECT payment.id FROM public.booking_payments AS payment
    WHERE payment.collection_gateway = 'palpluss' AND payment.status IN ('pending', 'processing')
      AND payment.created_at <= now() - interval '90 seconds'
      AND (payment.palpluss_last_checked_at IS NULL OR payment.palpluss_last_checked_at <= now() - interval '30 minutes')
    ORDER BY COALESCE(payment.palpluss_last_checked_at, payment.created_at), payment.id
    LIMIT 6 FOR UPDATE SKIP LOCKED
  )
  UPDATE public.booking_payments AS payment SET palpluss_last_checked_at = now()
  FROM candidates WHERE payment.id = candidates.id
  RETURNING payment.palpluss_reference, payment.palpluss_channel_id, payment.palpluss_transaction_id;
$$;

REVOKE ALL ON FUNCTION public.reserve_booking_palpluss_payment(uuid, uuid, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_booking_palpluss_payment(uuid, uuid, text, uuid, text, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.apply_booking_palpluss_transaction(text, uuid, uuid, text, numeric, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_booking_palpluss_transaction(text, uuid, uuid, text, numeric, text, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.reject_booking_palpluss_start(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reject_booking_palpluss_start(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.claim_booking_palpluss_recovery() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_booking_palpluss_recovery() TO service_role;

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
  WHERE collection_gateway = 'daraja' AND status IN ('pending', 'processing') AND created_at < now() - p_older_than
    AND (p_booking_id IS NULL OR booking_id = p_booking_id);
  GET DIAGNOSTICS expired_count = ROW_COUNT;
  RETURN expired_count;
END;
$$;
