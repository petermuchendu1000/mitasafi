-- A utility payment reserves one exact KES invoice before the provider call.
-- A timeout leaves the same reference available for recovery.
CREATE OR REPLACE FUNCTION public.utility_attempt_payload(attempt public.utility_payment_attempts)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT jsonb_build_object('invoice_id',attempt.invoice_id,'amount',attempt.amount,'currency',attempt.currency,
    'status',attempt.status,'attempt_id',attempt.id,'merchant_reference',attempt.merchant_reference,
    'provider_transaction_id',attempt.provider_transaction_id,'channel_id',attempt.channel_id,
    'phone',attempt.phone,'created_at',attempt.created_at,'review_reason',attempt.review_reason)
    || coalesce((SELECT jsonb_build_object('receipt',proof.receipt,'paid_on',proof.paid_on)
      FROM public.utility_payment_receipts AS proof WHERE proof.attempt_id = attempt.id),
      jsonb_build_object('receipt',NULL,'paid_on',NULL));
$$;

CREATE OR REPLACE FUNCTION public.get_utility_checkout(p_actor_id uuid,p_invoice_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  invoice public.utility_invoices%ROWTYPE;
  attempt public.utility_payment_attempts%ROWTYPE;
  channel uuid;
BEGIN
  IF NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN NULL; END IF;
  SELECT bill.* INTO invoice FROM public.utility_invoices AS bill
  JOIN LATERAL public.utility_lease_scope(bill.lease_id) AS lease
    ON lease.landlord_id = bill.landlord_id AND lease.tenant_id = bill.tenant_id AND lease.unit_id = bill.unit_id
    AND lease.renter_id = p_actor_id
  WHERE bill.id = p_invoice_id AND bill.renter_id = p_actor_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO attempt FROM public.utility_payment_attempts AS payment WHERE payment.invoice_id = invoice.id
  ORDER BY CASE payment.status WHEN 'paid' THEN 0 WHEN 'review' THEN 1 WHEN 'processing' THEN 2
    WHEN 'pending' THEN 2 WHEN 'initiating' THEN 2 ELSE 3 END,payment.created_at DESC,payment.id DESC LIMIT 1;
  IF attempt.status = 'initiating' AND attempt.provider_transaction_id IS NULL
    AND attempt.created_at <= statement_timestamp() - interval '15 minutes' THEN
    RETURN public.utility_attempt_payload(attempt) || jsonb_build_object('outcome','review','status','review',
      'phone',NULL,'review_reason','unknown_start');
  END IF;
  IF attempt.status IN ('paid','review','initiating','pending','processing') THEN
    RETURN public.utility_attempt_payload(attempt) || jsonb_build_object('outcome',
      CASE attempt.status WHEN 'paid' THEN 'paid' WHEN 'review' THEN 'review' ELSE 'pending' END);
  END IF;
  IF invoice.voided_at IS NULL AND public.rent_notice_actor_active(invoice.landlord_id) AND EXISTS (
      SELECT 1 FROM public.user_roles AS role WHERE role.user_id = invoice.landlord_id
        AND role.role = 'landlord' AND role.is_active) THEN
    SELECT destination.channel_id INTO channel FROM public.landlord_palpluss_channels AS destination
    WHERE destination.landlord_id = invoice.landlord_id AND destination.enabled
      AND destination.verified_at <= statement_timestamp();
  END IF;
  RETURN jsonb_build_object('invoice_id',invoice.id,'amount',invoice.amount,'currency',invoice.currency,
    'status',attempt.status,'attempt_id',attempt.id,'merchant_reference',attempt.merchant_reference,
    'provider_transaction_id',attempt.provider_transaction_id,'channel_id',channel,'phone',NULL,'receipt',NULL,'review_reason',NULL,
    'paid_on',NULL,'outcome',CASE WHEN channel IS NULL THEN 'unavailable' ELSE 'available' END);
END;
$$;

CREATE OR REPLACE FUNCTION public.prepare_utility_payment(
  p_actor_id uuid,p_invoice_id uuid,p_expected_amount numeric,p_phone text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  checkout jsonb;
  attempt public.utility_payment_attempts%ROWTYPE;
  ref text;
BEGIN
  PERFORM 1 FROM public.utility_invoices WHERE id = p_invoice_id AND renter_id = p_actor_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  checkout := public.get_utility_checkout(p_actor_id,p_invoice_id);
  IF checkout IS NULL OR checkout->>'outcome' <> 'available' THEN RETURN checkout; END IF;
  IF p_expected_amount IS DISTINCT FROM (checkout->>'amount')::numeric THEN
    RETURN checkout || jsonb_build_object('outcome','price_changed');
  END IF;
  IF p_phone IS NULL OR p_phone COLLATE "C" !~ '^254[17][0-9]{8}$' THEN
    RETURN checkout || jsonb_build_object('outcome','unavailable');
  END IF;

  FOR retry IN 1..5 LOOP
    ref := 'U' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,11));
    INSERT INTO public.utility_payment_attempts(invoice_id,merchant_reference,channel_id,amount,currency,phone)
    VALUES (p_invoice_id,ref,(checkout->>'channel_id')::uuid,p_expected_amount,'KES',p_phone)
    ON CONFLICT (merchant_reference) DO NOTHING RETURNING * INTO attempt;
    IF FOUND THEN RETURN public.utility_attempt_payload(attempt) || jsonb_build_object('outcome','created'); END IF;
  END LOOP;
  RAISE EXCEPTION 'Could not reserve utility payment reference.' USING ERRCODE = '40001';
END;
$$;

CREATE OR REPLACE FUNCTION public.utility_transaction_used(p_transaction_id uuid,p_attempt_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.utility_payment_attempts AS attempt
      WHERE attempt.provider_transaction_id = p_transaction_id AND attempt.id <> p_attempt_id)
    OR EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts WHERE provider_transaction_id = p_transaction_id)
    OR EXISTS (SELECT 1 FROM public.booking_payments WHERE palpluss_transaction_id = p_transaction_id);
$$;

-- Existing booking/payout and rent rails cannot claim evidence that already
-- belongs to a utility invoice. Keep original unrelated claims untouched.
CREATE OR REPLACE FUNCTION public.guard_utility_cross_receipt()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  code text;
  prior text;
BEGIN
  IF TG_TABLE_NAME = 'payments' THEN
    IF NEW.payment_method <> 'mpesa' THEN RETURN NEW; END IF;
    code := public.landlord_rent_receipt(coalesce(NEW.mpesa_receipt,NEW.reference_number));
    IF TG_OP = 'UPDATE' AND OLD.payment_method = 'mpesa' THEN
      prior := public.landlord_rent_receipt(coalesce(OLD.mpesa_receipt,OLD.reference_number));
    END IF;
  ELSE
    code := public.landlord_rent_receipt(NEW.mpesa_receipt_number);
    IF TG_OP = 'UPDATE' THEN prior := public.landlord_rent_receipt(OLD.mpesa_receipt_number); END IF;
  END IF;
  IF code IS NULL OR code = prior THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'payments' THEN
    -- Manual rent writes hold a per-landlord lock before reaching the ledger.
    PERFORM pg_advisory_xact_lock(hashtextextended(code,262121049));
  ELSE
    PERFORM pg_advisory_xact_lock(84322,hashtext(code));
  END IF;
  IF EXISTS (SELECT 1 FROM public.utility_payment_receipts WHERE receipt = code) THEN
    RAISE EXCEPTION 'M-Pesa receipt is already associated with a utility payment.' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_utility_cross_receipt ON public.payments;
CREATE TRIGGER guard_utility_cross_receipt BEFORE INSERT OR UPDATE OF payment_method,mpesa_receipt,reference_number
  ON public.payments FOR EACH ROW EXECUTE FUNCTION public.guard_utility_cross_receipt();
DROP TRIGGER IF EXISTS guard_utility_cross_receipt ON public.booking_payments;
CREATE TRIGGER guard_utility_cross_receipt BEFORE INSERT OR UPDATE OF mpesa_receipt_number
  ON public.booking_payments FOR EACH ROW EXECUTE FUNCTION public.guard_utility_cross_receipt();
DROP TRIGGER IF EXISTS guard_utility_cross_receipt ON public.provider_payouts;
CREATE TRIGGER guard_utility_cross_receipt BEFORE INSERT OR UPDATE OF mpesa_receipt_number
  ON public.provider_payouts FOR EACH ROW EXECUTE FUNCTION public.guard_utility_cross_receipt();

CREATE OR REPLACE FUNCTION public.guard_verified_utility_ledger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND to_jsonb(OLD) - ARRAY['notes','updated_at'] = to_jsonb(NEW) - ARRAY['notes','updated_at']
  THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.utility_payment_receipts WHERE payment_id = OLD.id) THEN
    RAISE EXCEPTION 'Verified utility ledger evidence is immutable.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_verified_utility_ledger ON public.payments;
CREATE TRIGGER guard_verified_utility_ledger BEFORE UPDATE OR DELETE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.guard_verified_utility_ledger();

CREATE OR REPLACE FUNCTION public.guard_utility_cross_transaction()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  transaction_id uuid;
  prior uuid;
BEGIN
  IF TG_TABLE_NAME = 'booking_payments' THEN
    transaction_id := NEW.palpluss_transaction_id;
    IF TG_OP = 'UPDATE' THEN prior := OLD.palpluss_transaction_id; END IF;
  ELSE
    transaction_id := NEW.provider_transaction_id;
    IF TG_OP = 'UPDATE' THEN prior := OLD.provider_transaction_id; END IF;
  END IF;
  IF transaction_id IS NULL OR transaction_id = prior THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(transaction_id::text,262121026));
  IF EXISTS (SELECT 1 FROM public.utility_payment_attempts WHERE provider_transaction_id = transaction_id) THEN
    RAISE EXCEPTION 'Palpluss transaction is already associated with a utility payment.' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

-- Acquire the provider-transaction lock before any receipt lock for combined writes.
DROP TRIGGER IF EXISTS booking_guard_utility_cross_transaction ON public.booking_payments;
CREATE TRIGGER booking_guard_utility_cross_transaction BEFORE INSERT OR UPDATE OF palpluss_transaction_id
  ON public.booking_payments FOR EACH ROW EXECUTE FUNCTION public.guard_utility_cross_transaction();
DROP TRIGGER IF EXISTS rent_guard_utility_cross_transaction ON public.tenant_rent_payment_attempts;
CREATE TRIGGER rent_guard_utility_cross_transaction BEFORE INSERT OR UPDATE OF provider_transaction_id
  ON public.tenant_rent_payment_attempts FOR EACH ROW EXECUTE FUNCTION public.guard_utility_cross_transaction();

CREATE OR REPLACE FUNCTION public.bind_utility_payment(
  p_attempt_id uuid,p_provider_transaction_id uuid,p_merchant_reference text,p_channel_id uuid,p_amount numeric,p_currency text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  attempt public.utility_payment_attempts%ROWTYPE;
  invoice_id uuid;
BEGIN
  IF p_provider_transaction_id IS NULL THEN RETURN jsonb_build_object('outcome','mismatch'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_provider_transaction_id::text,262121026));
  SELECT payment.invoice_id INTO invoice_id FROM public.utility_payment_attempts AS payment WHERE payment.id = p_attempt_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM 1 FROM public.utility_invoices WHERE id = invoice_id FOR UPDATE;
  SELECT * INTO STRICT attempt FROM public.utility_payment_attempts WHERE id = p_attempt_id FOR UPDATE;
  IF attempt.merchant_reference IS DISTINCT FROM p_merchant_reference OR attempt.channel_id IS DISTINCT FROM p_channel_id
    OR attempt.amount IS DISTINCT FROM p_amount OR attempt.currency IS DISTINCT FROM p_currency
    OR (attempt.provider_transaction_id IS NOT NULL AND attempt.provider_transaction_id <> p_provider_transaction_id)
    OR public.utility_transaction_used(p_provider_transaction_id,attempt.id)
  THEN RETURN jsonb_build_object('outcome','mismatch'); END IF;
  UPDATE public.utility_payment_attempts SET provider_transaction_id = p_provider_transaction_id,phone = NULL,
    status = CASE WHEN status = 'initiating' OR review_reason = 'unknown_start' THEN 'pending' ELSE status END,
    review_reason = CASE WHEN review_reason = 'unknown_start' THEN NULL ELSE review_reason END,updated_at = statement_timestamp()
  WHERE id = attempt.id RETURNING * INTO attempt;
  RETURN public.utility_attempt_payload(attempt) || jsonb_build_object('outcome','bound');
END;
$$;

CREATE OR REPLACE FUNCTION public.fail_utility_payment_start(p_attempt_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  attempt public.utility_payment_attempts%ROWTYPE;
  invoice_id uuid;
BEGIN
  SELECT payment.invoice_id INTO invoice_id FROM public.utility_payment_attempts AS payment WHERE payment.id = p_attempt_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unchanged'); END IF;
  PERFORM 1 FROM public.utility_invoices WHERE id = invoice_id FOR UPDATE;
  UPDATE public.utility_payment_attempts SET status = 'failed',phone = NULL,updated_at = statement_timestamp()
  WHERE id = p_attempt_id AND status = 'initiating' AND provider_transaction_id IS NULL RETURNING * INTO attempt;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unchanged'); END IF;
  RETURN public.utility_attempt_payload(attempt) || jsonb_build_object('outcome','failed');
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_utility_payment(
  p_merchant_reference text,p_provider_transaction_id uuid,p_channel_id uuid,p_amount numeric,p_currency text,p_status text,
  p_receipt text DEFAULT NULL,p_occurred_at timestamptz DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  invoice public.utility_invoices%ROWTYPE;
  attempt public.utility_payment_attempts%ROWTYPE;
  proof public.utility_payment_receipts%ROWTYPE;
  code text := public.landlord_rent_receipt(p_receipt);
  ledger_id uuid;
  reason text;
  effective_status text;
BEGIN
  IF p_provider_transaction_id IS NULL OR p_channel_id IS NULL OR p_merchant_reference IS NULL
    OR p_status IS NULL OR p_status NOT IN ('PENDING','PROCESSING','SUCCESS','FAILED','CANCELLED','EXPIRED','REVERSED')
  THEN RETURN jsonb_build_object('outcome','mismatch'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_provider_transaction_id::text,262121026));
  SELECT bill.* INTO invoice FROM public.utility_invoices AS bill
  JOIN public.utility_payment_attempts AS payment ON payment.invoice_id = bill.id
  WHERE payment.merchant_reference = p_merchant_reference FOR UPDATE OF bill;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO STRICT attempt FROM public.utility_payment_attempts
  WHERE merchant_reference = p_merchant_reference FOR UPDATE;
  IF attempt.channel_id IS DISTINCT FROM p_channel_id OR attempt.amount IS DISTINCT FROM p_amount
    OR attempt.currency IS DISTINCT FROM p_currency
    OR (attempt.provider_transaction_id IS NOT NULL AND attempt.provider_transaction_id <> p_provider_transaction_id)
    OR public.utility_transaction_used(p_provider_transaction_id,attempt.id)
  THEN RETURN jsonb_build_object('outcome','mismatch'); END IF;

  IF attempt.status = 'paid' THEN
    SELECT * INTO STRICT proof FROM public.utility_payment_receipts WHERE attempt_id = attempt.id;
    reason := CASE WHEN p_status = 'REVERSED' THEN 'unexpected_reversal'
      WHEN p_status = 'SUCCESS' AND code IS NOT NULL AND code <> proof.receipt THEN 'evidence_mismatch' END;
    IF reason IS NOT NULL AND attempt.review_reason IS DISTINCT FROM reason THEN
      UPDATE public.utility_payment_attempts SET review_reason = reason,updated_at = statement_timestamp()
      WHERE id = attempt.id RETURNING * INTO attempt;
    END IF;
    RETURN public.utility_attempt_payload(attempt) || jsonb_build_object('outcome','already_paid');
  END IF;
  IF p_status <> 'SUCCESS' THEN
    effective_status := CASE WHEN p_status = 'REVERSED' THEN 'review'
      WHEN attempt.review_reason = 'unknown_start' THEN lower(p_status)
      WHEN attempt.status NOT IN ('initiating','pending','processing') THEN attempt.status
      WHEN p_status = 'PENDING' AND attempt.status = 'processing' THEN 'processing'
      ELSE lower(p_status) END;
    UPDATE public.utility_payment_attempts SET provider_transaction_id = p_provider_transaction_id,phone = NULL,
      status = effective_status,review_reason = CASE WHEN p_status = 'REVERSED' THEN 'unexpected_reversal'
        WHEN review_reason = 'unknown_start' THEN NULL ELSE review_reason END,
      updated_at = statement_timestamp() WHERE id = attempt.id RETURNING * INTO attempt;
    RETURN public.utility_attempt_payload(attempt) || jsonb_build_object('outcome',
      CASE WHEN effective_status = 'review' THEN 'review' ELSE 'updated' END);
  END IF;

  IF attempt.status IN ('failed','cancelled','expired') OR attempt.review_reason = 'late_success'
    OR invoice.voided_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.utility_payment_receipts WHERE invoice_id = invoice.id) THEN
    reason := 'late_success';
  ELSIF attempt.review_reason = 'unexpected_reversal' THEN
    reason := 'unexpected_reversal';
  ELSIF code IS NULL OR p_occurred_at IS NULL OR NOT isfinite(p_occurred_at)
    OR p_occurred_at < attempt.created_at - interval '5 minutes'
    OR p_occurred_at > statement_timestamp() + interval '1 minute' THEN
    reason := 'missing_evidence';
  ELSE
    -- The rent/utility settlement paths share the receipt and landlord locks.
    PERFORM pg_advisory_xact_lock(hashtextextended(code,262121027));
    PERFORM pg_advisory_xact_lock(hashtextextended(invoice.landlord_id::text || ':' || code,9042701));
    PERFORM pg_advisory_xact_lock(84322,hashtext(code));
    PERFORM pg_advisory_xact_lock(hashtextextended(code,262121049));
    PERFORM 1 FROM public.leases AS lease
    JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
    JOIN public.units AS unit ON unit.id = lease.unit_id
    WHERE lease.id = invoice.lease_id FOR SHARE OF lease,tenant,unit;
    IF NOT EXISTS (SELECT 1 FROM public.utility_lease_scope(invoice.lease_id) AS lease
      WHERE lease.landlord_id = invoice.landlord_id AND lease.tenant_id = invoice.tenant_id
        AND lease.unit_id = invoice.unit_id AND lease.renter_id = invoice.renter_id) THEN
      reason := 'ownership_changed';
    ELSIF EXISTS (SELECT 1 FROM public.utility_payment_receipts AS utility WHERE utility.receipt = code)
      OR EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts AS rent WHERE rent.receipt = code)
      OR EXISTS (SELECT 1 FROM public.booking_payments AS booking WHERE booking.mpesa_receipt_number IS NOT NULL
        AND upper(btrim(booking.mpesa_receipt_number)) = code)
      OR EXISTS (SELECT 1 FROM public.provider_payouts AS payout WHERE payout.mpesa_receipt_number IS NOT NULL
        AND upper(btrim(payout.mpesa_receipt_number)) = code)
      OR EXISTS (SELECT 1 FROM public.provider_payout_review_evidence AS evidence
        WHERE evidence.evidence_reference = code AND evidence.action = 'record_paid')
      OR EXISTS (SELECT 1 FROM public.payments AS ledger WHERE ledger.payment_method = 'mpesa'
        AND (upper(btrim(ledger.mpesa_receipt)) = code
          OR (ledger.mpesa_receipt IS NULL AND upper(btrim(ledger.reference_number)) = code))) THEN
      reason := 'receipt_conflict';
    END IF;
  END IF;
  IF reason IS NOT NULL THEN
    UPDATE public.utility_payment_attempts SET provider_transaction_id = p_provider_transaction_id,phone = NULL,
      status = 'review',review_reason = reason,updated_at = statement_timestamp()
    WHERE id = attempt.id RETURNING * INTO attempt;
    RETURN public.utility_attempt_payload(attempt) || jsonb_build_object('outcome',
      CASE WHEN reason = 'missing_evidence' THEN reason ELSE 'review' END);
  END IF;

  INSERT INTO public.payments (lease_id,amount,payment_type,payment_method,payment_date,period_year,period_month,
    mpesa_receipt,reference_number,status,confirmed_at,auto_matched,metadata)
  VALUES (invoice.lease_id,invoice.amount,CASE WHEN invoice.category IN ('water','electricity') THEN invoice.category ELSE 'other' END,
    'mpesa',(p_occurred_at AT TIME ZONE 'Africa/Nairobi')::date,extract(year FROM invoice.period_start),extract(month FROM invoice.period_start),
    code,attempt.merchant_reference,'confirmed',p_occurred_at,true,
    jsonb_build_object('utility_invoice_id',invoice.id,'utility_category',invoice.category))
  RETURNING id INTO ledger_id;
  INSERT INTO public.utility_payment_receipts(invoice_id,attempt_id,payment_id,receipt,amount,currency,occurred_at)
  VALUES (invoice.id,attempt.id,ledger_id,code,invoice.amount,invoice.currency,p_occurred_at);
  UPDATE public.utility_payment_attempts SET provider_transaction_id = p_provider_transaction_id,phone = NULL,
    status = 'paid',review_reason = NULL,updated_at = statement_timestamp()
  WHERE id = attempt.id RETURNING * INTO attempt;
  RETURN public.utility_attempt_payload(attempt) || jsonb_build_object('outcome','posted');
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_utility_payment_poll(p_actor_id uuid,p_invoice_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  checkout jsonb := public.get_utility_checkout(p_actor_id,p_invoice_id);
  attempt public.utility_payment_attempts%ROWTYPE;
BEGIN
  IF checkout IS NULL THEN RETURN NULL; END IF;
  UPDATE public.utility_payment_attempts AS payment SET last_poll_at = statement_timestamp(),
    status = CASE WHEN payment.status = 'initiating' AND payment.provider_transaction_id IS NULL
      AND payment.created_at <= statement_timestamp() - interval '15 minutes' THEN 'review' ELSE payment.status END,
    review_reason = CASE WHEN payment.status = 'initiating' AND payment.provider_transaction_id IS NULL
      AND payment.created_at <= statement_timestamp() - interval '15 minutes' THEN 'unknown_start' ELSE payment.review_reason END,
    phone = CASE WHEN payment.created_at <= statement_timestamp() - interval '10 minutes' THEN NULL ELSE payment.phone END
  WHERE payment.id = (checkout->>'attempt_id')::uuid
    AND (payment.status IN ('initiating','pending','processing') OR payment.review_reason IN ('missing_evidence','unknown_start'))
    AND payment.created_at <= statement_timestamp() - interval '20 seconds'
    AND (payment.last_poll_at IS NULL OR payment.last_poll_at <= statement_timestamp() - interval '20 seconds')
  RETURNING * INTO attempt;
  IF NOT FOUND THEN RETURN checkout || jsonb_build_object('outcome','waiting'); END IF;
  RETURN public.utility_attempt_payload(attempt) || jsonb_build_object('outcome','claimed');
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_due_utility_payment_polls(p_limit integer DEFAULT 15)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Choose up to 30 utility payment attempts.' USING ERRCODE = '22023';
  END IF;
  WITH candidate AS (
    SELECT id FROM public.utility_payment_attempts
    WHERE (status IN ('initiating','pending','processing') OR review_reason IN ('missing_evidence','unknown_start'))
      AND created_at <= statement_timestamp() - interval '20 seconds'
      AND (last_poll_at IS NULL OR last_poll_at <= statement_timestamp() -
        CASE WHEN created_at > statement_timestamp() - interval '15 minutes' THEN interval '1 minute'
          WHEN created_at > statement_timestamp() - interval '7 days' THEN interval '30 minutes' ELSE interval '12 hours' END)
    ORDER BY last_poll_at NULLS FIRST,created_at,id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.utility_payment_attempts AS payment SET last_poll_at = statement_timestamp(),
      status = CASE WHEN payment.status = 'initiating' AND payment.provider_transaction_id IS NULL
        AND payment.created_at <= statement_timestamp() - interval '15 minutes' THEN 'review' ELSE payment.status END,
      review_reason = CASE WHEN payment.status = 'initiating' AND payment.provider_transaction_id IS NULL
        AND payment.created_at <= statement_timestamp() - interval '15 minutes' THEN 'unknown_start' ELSE payment.review_reason END,
      phone = CASE WHEN payment.created_at < statement_timestamp() - interval '10 minutes' THEN NULL ELSE payment.phone END
    FROM candidate WHERE payment.id = candidate.id RETURNING payment.*
  )
  SELECT coalesce(jsonb_agg(public.utility_attempt_payload(claimed) ORDER BY claimed.created_at,claimed.id),'[]'::jsonb)
  INTO result FROM claimed;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_utility_receipt(p_actor_id uuid,p_invoice_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('invoice_id',invoice.id,'lease_id',invoice.lease_id,'unit_label',lease.unit_label,
    'category',invoice.category,'period',to_char(invoice.period_start,'YYYY-MM'),'amount',proof.amount,'currency',proof.currency,
    'paid_on',proof.paid_on,'receipt',proof.receipt)
  FROM public.utility_invoices AS invoice
  JOIN public.utility_payment_receipts AS proof ON proof.invoice_id = invoice.id
  JOIN LATERAL public.utility_lease_scope(invoice.lease_id) AS lease
    ON lease.landlord_id = invoice.landlord_id AND lease.tenant_id = invoice.tenant_id AND lease.unit_id = invoice.unit_id
  WHERE invoice.id = p_invoice_id AND public.rent_notice_actor_active(p_actor_id)
    AND ((invoice.renter_id = p_actor_id AND lease.renter_id = p_actor_id)
      OR (invoice.landlord_id = p_actor_id AND EXISTS (SELECT 1 FROM public.user_roles AS role
        WHERE role.user_id = p_actor_id AND role.role = 'landlord' AND role.is_active)));
$$;

REVOKE ALL ON FUNCTION public.utility_attempt_payload(public.utility_payment_attempts),
  public.utility_transaction_used(uuid,uuid),public.guard_utility_cross_receipt(),public.guard_utility_cross_transaction(),
  public.guard_verified_utility_ledger(),
  public.get_utility_checkout(uuid,uuid),
  public.prepare_utility_payment(uuid,uuid,numeric,text),public.bind_utility_payment(uuid,uuid,text,uuid,numeric,text),
  public.fail_utility_payment_start(uuid),public.apply_utility_payment(text,uuid,uuid,numeric,text,text,text,timestamptz),
  public.claim_utility_payment_poll(uuid,uuid),public.claim_due_utility_payment_polls(integer),public.get_utility_receipt(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_utility_checkout(uuid,uuid),
  public.prepare_utility_payment(uuid,uuid,numeric,text),public.bind_utility_payment(uuid,uuid,text,uuid,numeric,text),
  public.fail_utility_payment_start(uuid),public.apply_utility_payment(text,uuid,uuid,numeric,text,text,text,timestamptz),
  public.claim_utility_payment_poll(uuid,uuid),public.claim_due_utility_payment_polls(integer),public.get_utility_receipt(uuid,uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';
