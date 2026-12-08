CREATE OR REPLACE FUNCTION public.lease_deposit_attempt_payload(attempt public.lease_deposit_payment_attempts)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT jsonb_build_object('invoice_id',attempt.lease_id,'lease_id',attempt.lease_id,'amount',attempt.amount,
    'currency',attempt.currency,'status',attempt.status,'attempt_id',attempt.id,'merchant_reference',attempt.merchant_reference,
    'provider_transaction_id',attempt.provider_transaction_id,'channel_id',attempt.channel_id,
    'phone',attempt.phone,'created_at',attempt.created_at,'review_reason',attempt.review_reason,
    'receipt',proof.receipt,'paid_on',proof.paid_on)
  FROM (SELECT 1) AS anchor LEFT JOIN public.lease_deposit_receipts AS proof ON proof.attempt_id = attempt.id;
$$;

CREATE OR REPLACE FUNCTION public.get_lease_deposit_checkout(p_actor_id uuid,p_lease_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  tenancy public.leases%ROWTYPE;
  scope record;
  attempt public.lease_deposit_payment_attempts%ROWTYPE;
  channel uuid;
  outcome text := 'unavailable';
  reason text;
BEGIN
  IF NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN NULL; END IF;
  SELECT * INTO scope FROM public.utility_lease_scope(p_lease_id) WHERE renter_id = p_actor_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO STRICT tenancy FROM public.leases WHERE id = p_lease_id;
  IF tenancy.deposit_amount IS NULL OR tenancy.deposit_amount <= 0 OR NOT (tenancy.deposit_amount < 'Infinity'::numeric)
  THEN RETURN NULL; END IF;

  SELECT * INTO attempt FROM public.lease_deposit_payment_attempts AS payment WHERE payment.lease_id = p_lease_id
  ORDER BY CASE payment.status WHEN 'paid' THEN 0 WHEN 'review' THEN 1 WHEN 'processing' THEN 2
    WHEN 'pending' THEN 2 WHEN 'initiating' THEN 2 ELSE 3 END,payment.created_at DESC,payment.id DESC LIMIT 1;
  IF attempt.status IN ('paid','review','initiating','pending','processing') THEN
    IF attempt.renter_id <> p_actor_id OR attempt.landlord_id <> scope.landlord_id
      OR attempt.unit_id <> scope.unit_id OR attempt.tenant_id <> scope.tenant_id THEN
      outcome := 'review';
      reason := 'lease_changed';
    ELSIF attempt.status = 'initiating' AND attempt.provider_transaction_id IS NULL
      AND attempt.created_at <= statement_timestamp() - interval '15 minutes' THEN
      RETURN public.lease_deposit_attempt_payload(attempt) || jsonb_build_object('outcome','review','status','review',
        'phone',NULL,'review_reason','unknown_start');
    ELSE
      RETURN public.lease_deposit_attempt_payload(attempt) || jsonb_build_object('outcome',
        CASE attempt.status WHEN 'paid' THEN 'paid' WHEN 'review' THEN 'review' ELSE 'pending' END);
    END IF;
  ELSIF tenancy.deposit_status = 'pending' AND public.lease_has_legacy_deposit_payment(p_lease_id) THEN
    outcome := 'review';
    reason := 'legacy_payment';
  ELSIF tenancy.deposit_status = 'pending' AND coalesce(tenancy.deposit_refunded,0) = 0
    AND tenancy.deposit_amount BETWEEN 1 AND 10000000 AND public.lease_deposit_contract_active(tenancy)
    AND scope.unit_currency = 'KES'
    AND scope.landlord_id <> p_actor_id THEN
    channel := public.lease_deposit_channel(scope.landlord_id);
    IF channel IS NOT NULL THEN outcome := 'available'; END IF;
  END IF;
  IF outcome = 'available' AND attempt.status IN ('failed','cancelled','expired') AND attempt.renter_id = p_actor_id
    AND attempt.landlord_id = scope.landlord_id AND attempt.unit_id = scope.unit_id AND attempt.tenant_id = scope.tenant_id
    AND attempt.amount = tenancy.deposit_amount THEN
    RETURN public.lease_deposit_attempt_payload(attempt) || jsonb_build_object('outcome',outcome,'channel_id',channel);
  END IF;
  RETURN jsonb_build_object('invoice_id',p_lease_id,'lease_id',p_lease_id,'amount',tenancy.deposit_amount,'currency','KES',
    'outcome',outcome,'status',CASE WHEN outcome = 'review' THEN 'review' END,'attempt_id',NULL,'merchant_reference',NULL,
    'provider_transaction_id',NULL,'channel_id',channel,'phone',NULL,'receipt',NULL,'paid_on',NULL,'review_reason',reason);
END;
$$;

CREATE OR REPLACE FUNCTION public.prepare_lease_deposit_payment(
  p_actor_id uuid,p_lease_id uuid,p_expected_amount numeric,p_phone text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  checkout jsonb;
  scope record;
  attempt public.lease_deposit_payment_attempts%ROWTYPE;
  ref text;
BEGIN
  IF NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.leases AS lease JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
  WHERE lease.id = p_lease_id AND tenant.user_id = p_actor_id FOR UPDATE OF lease;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.leases AS lease JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
  JOIN public.units AS unit ON unit.id = lease.unit_id WHERE lease.id = p_lease_id FOR SHARE OF tenant,unit;
  checkout := public.get_lease_deposit_checkout(p_actor_id,p_lease_id);
  IF checkout IS NULL OR checkout->>'outcome' <> 'available' THEN RETURN checkout; END IF;
  IF p_expected_amount IS DISTINCT FROM (checkout->>'amount')::numeric THEN
    RETURN checkout || jsonb_build_object('outcome','price_changed');
  END IF;
  IF p_phone IS NULL OR p_phone COLLATE "C" !~ '^254[17][0-9]{8}$' THEN
    RETURN checkout || jsonb_build_object('outcome','unavailable');
  END IF;
  SELECT * INTO STRICT scope FROM public.utility_lease_scope(p_lease_id);
  FOR retry IN 1..5 LOOP
    ref := 'D' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,11));
    INSERT INTO public.lease_deposit_payment_attempts(lease_id,tenant_id,renter_id,landlord_id,unit_id,
      merchant_reference,channel_id,amount,phone)
    VALUES (p_lease_id,scope.tenant_id,p_actor_id,scope.landlord_id,scope.unit_id,ref,(checkout->>'channel_id')::uuid,p_expected_amount,p_phone)
    ON CONFLICT (merchant_reference) DO NOTHING RETURNING * INTO attempt;
    IF FOUND THEN RETURN public.lease_deposit_attempt_payload(attempt) || jsonb_build_object('outcome','created'); END IF;
  END LOOP;
  RAISE EXCEPTION 'Could not reserve security deposit payment reference.' USING ERRCODE = '40001';
END;
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_transaction_used(p_transaction_id uuid,p_attempt_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.utility_payment_attempts WHERE provider_transaction_id = p_transaction_id)
    OR EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts WHERE provider_transaction_id = p_transaction_id)
    OR EXISTS (SELECT 1 FROM public.booking_payments WHERE palpluss_transaction_id = p_transaction_id)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_payment_attempts
      WHERE provider_transaction_id = p_transaction_id AND id <> p_attempt_id);
$$;

CREATE OR REPLACE FUNCTION public.bind_lease_deposit_payment(
  p_attempt_id uuid,p_provider_transaction_id uuid,p_merchant_reference text,p_channel_id uuid,p_amount numeric,p_currency text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  attempt public.lease_deposit_payment_attempts%ROWTYPE;
  target_lease uuid;
BEGIN
  IF p_provider_transaction_id IS NULL THEN RETURN jsonb_build_object('outcome','mismatch'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_provider_transaction_id::text,262121026));
  SELECT lease_id INTO target_lease FROM public.lease_deposit_payment_attempts WHERE id = p_attempt_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM 1 FROM public.leases WHERE id = target_lease FOR UPDATE;
  SELECT * INTO STRICT attempt FROM public.lease_deposit_payment_attempts WHERE id = p_attempt_id FOR UPDATE;
  IF attempt.merchant_reference IS DISTINCT FROM p_merchant_reference OR attempt.channel_id IS DISTINCT FROM p_channel_id
    OR attempt.amount IS DISTINCT FROM p_amount OR attempt.currency IS DISTINCT FROM p_currency
    OR (attempt.provider_transaction_id IS NOT NULL AND attempt.provider_transaction_id <> p_provider_transaction_id)
    OR public.lease_deposit_transaction_used(p_provider_transaction_id,attempt.id)
  THEN RETURN jsonb_build_object('outcome','mismatch'); END IF;
  UPDATE public.lease_deposit_payment_attempts SET provider_transaction_id = p_provider_transaction_id,phone = NULL,
    status = CASE WHEN status = 'initiating' OR review_reason = 'unknown_start' THEN 'pending' ELSE status END,
    review_reason = CASE WHEN review_reason = 'unknown_start' THEN NULL ELSE review_reason END,updated_at = statement_timestamp()
  WHERE id = attempt.id RETURNING * INTO attempt;
  RETURN public.lease_deposit_attempt_payload(attempt) || jsonb_build_object('outcome','bound');
END;
$$;

CREATE OR REPLACE FUNCTION public.fail_lease_deposit_payment_start(p_attempt_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  attempt public.lease_deposit_payment_attempts%ROWTYPE;
  target_lease uuid;
BEGIN
  SELECT lease_id INTO target_lease FROM public.lease_deposit_payment_attempts WHERE id = p_attempt_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unchanged'); END IF;
  PERFORM 1 FROM public.leases WHERE id = target_lease FOR UPDATE;
  UPDATE public.lease_deposit_payment_attempts SET status = 'failed',phone = NULL,updated_at = statement_timestamp()
  WHERE id = p_attempt_id AND status = 'initiating' AND provider_transaction_id IS NULL RETURNING * INTO attempt;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unchanged'); END IF;
  RETURN public.lease_deposit_attempt_payload(attempt) || jsonb_build_object('outcome','failed');
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_lease_deposit_payment(
  p_merchant_reference text,p_provider_transaction_id uuid,p_channel_id uuid,p_amount numeric,p_currency text,p_status text,
  p_receipt text DEFAULT NULL,p_occurred_at timestamptz DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  tenancy public.leases%ROWTYPE;
  attempt public.lease_deposit_payment_attempts%ROWTYPE;
  code text := public.landlord_rent_receipt(p_receipt);
  valid_evidence boolean;
  ledger_id uuid;
  reason text;
  effective_status text;
BEGIN
  IF p_provider_transaction_id IS NULL OR p_channel_id IS NULL OR p_merchant_reference IS NULL
    OR p_status IS NULL OR p_status NOT IN ('PENDING','PROCESSING','SUCCESS','FAILED','CANCELLED','EXPIRED','REVERSED')
  THEN RETURN jsonb_build_object('outcome','mismatch'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_provider_transaction_id::text,262121026));
  SELECT * INTO attempt FROM public.lease_deposit_payment_attempts WHERE merchant_reference = p_merchant_reference;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;

  -- Coordinate with rent, utility, booking, and reviewed payout receipt claims.
  -- These locks precede the lease lock (ordinary rent book entries may hold one).
  IF p_status = 'SUCCESS' AND code IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(code,262121027));
    PERFORM pg_advisory_xact_lock(hashtextextended(attempt.landlord_id::text || ':' || code,9042701));
    PERFORM pg_advisory_xact_lock(84322,hashtext(code));
    PERFORM pg_advisory_xact_lock(hashtextextended(code,262121049));
  END IF;
  SELECT * INTO STRICT tenancy FROM public.leases WHERE id = attempt.lease_id FOR UPDATE;
  SELECT * INTO STRICT attempt FROM public.lease_deposit_payment_attempts WHERE merchant_reference = p_merchant_reference FOR UPDATE;
  IF attempt.channel_id IS DISTINCT FROM p_channel_id OR attempt.amount IS DISTINCT FROM p_amount
    OR attempt.currency IS DISTINCT FROM p_currency
    OR (attempt.provider_transaction_id IS NOT NULL AND attempt.provider_transaction_id <> p_provider_transaction_id)
    OR public.lease_deposit_transaction_used(p_provider_transaction_id,attempt.id)
  THEN RETURN jsonb_build_object('outcome','mismatch'); END IF;

  IF attempt.status = 'paid' THEN
    reason := CASE WHEN p_status = 'REVERSED' THEN 'unexpected_reversal'
      WHEN p_status = 'SUCCESS' AND code IS NOT NULL AND code <> attempt.observed_receipt THEN 'evidence_mismatch' END;
    IF reason IS NOT NULL AND attempt.review_reason IS DISTINCT FROM reason THEN
      UPDATE public.lease_deposit_payment_attempts SET review_reason = reason,updated_at = statement_timestamp()
      WHERE id = attempt.id RETURNING * INTO attempt;
    END IF;
    RETURN public.lease_deposit_attempt_payload(attempt) || jsonb_build_object('outcome','already_paid');
  END IF;
  IF p_status <> 'SUCCESS' THEN
    effective_status := CASE WHEN p_status = 'REVERSED' THEN 'review'
      WHEN attempt.review_reason = 'unknown_start' THEN lower(p_status)
      WHEN attempt.status NOT IN ('initiating','pending','processing') THEN attempt.status
      WHEN p_status = 'PENDING' AND attempt.status = 'processing' THEN 'processing' ELSE lower(p_status) END;
    UPDATE public.lease_deposit_payment_attempts SET provider_transaction_id = p_provider_transaction_id,phone = NULL,
      status = effective_status,review_reason = CASE WHEN p_status = 'REVERSED' THEN 'unexpected_reversal'
        WHEN review_reason = 'unknown_start' THEN NULL ELSE review_reason END,
      updated_at = statement_timestamp() WHERE id = attempt.id RETURNING * INTO attempt;
    RETURN public.lease_deposit_attempt_payload(attempt) || jsonb_build_object('outcome',
      CASE WHEN effective_status = 'review' THEN 'review' ELSE 'updated' END);
  END IF;

  valid_evidence := code IS NOT NULL AND p_occurred_at IS NOT NULL AND isfinite(p_occurred_at)
    AND p_occurred_at >= attempt.created_at - interval '5 minutes' AND p_occurred_at <= statement_timestamp() + interval '1 minute';
  IF attempt.status IN ('failed','cancelled','expired') OR attempt.review_reason = 'late_success'
    OR EXISTS (SELECT 1 FROM public.lease_deposit_receipts WHERE lease_id = tenancy.id) THEN
    reason := 'late_success';
  ELSIF attempt.review_reason IN ('unexpected_reversal','lease_changed','legacy_payment','receipt_conflict','evidence_mismatch') THEN
    reason := attempt.review_reason;
  ELSIF NOT valid_evidence THEN
    reason := coalesce(attempt.review_reason,'missing_evidence');
    IF reason = 'unknown_start' THEN reason := 'missing_evidence'; END IF;
  ELSIF attempt.observed_receipt IS NOT NULL AND attempt.observed_receipt <> code THEN
    reason := 'evidence_mismatch';
  ELSE
    PERFORM 1 FROM public.tenants AS tenant JOIN public.units AS unit ON unit.id = tenancy.unit_id
    WHERE tenant.id = tenancy.tenant_id FOR SHARE OF tenant,unit;
    IF tenancy.deposit_status IS DISTINCT FROM 'pending' OR tenancy.deposit_amount IS DISTINCT FROM attempt.amount
      OR coalesce(tenancy.deposit_refunded,0) <> 0 OR NOT public.lease_deposit_contract_active(tenancy) OR NOT EXISTS (
        SELECT 1 FROM public.utility_lease_scope(tenancy.id) AS scope
        WHERE scope.unit_currency = 'KES'
          AND scope.landlord_id = attempt.landlord_id AND scope.tenant_id = attempt.tenant_id
          AND scope.renter_id = attempt.renter_id AND scope.unit_id = attempt.unit_id)
    THEN reason := 'lease_changed';
    ELSIF public.lease_has_legacy_deposit_payment(tenancy.id) THEN reason := 'legacy_payment';
    ELSIF EXISTS (SELECT 1 FROM public.lease_deposit_receipts WHERE receipt = code)
      OR EXISTS (SELECT 1 FROM public.utility_payment_receipts WHERE receipt = code)
      OR EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts WHERE receipt = code)
      OR EXISTS (SELECT 1 FROM public.booking_payments WHERE mpesa_receipt_number IS NOT NULL
        AND upper(btrim(mpesa_receipt_number)) = code)
      OR EXISTS (SELECT 1 FROM public.provider_payouts WHERE mpesa_receipt_number IS NOT NULL
        AND upper(btrim(mpesa_receipt_number)) = code)
      OR EXISTS (SELECT 1 FROM public.provider_payout_review_evidence
        WHERE evidence_reference = code AND action = 'record_paid')
      OR EXISTS (SELECT 1 FROM public.payments AS ledger WHERE ledger.payment_method = 'mpesa'
        AND (upper(btrim(ledger.mpesa_receipt)) = code
          OR (ledger.mpesa_receipt IS NULL AND upper(btrim(ledger.reference_number)) = code)))
    THEN reason := 'receipt_conflict'; END IF;
  END IF;
  IF reason IS NOT NULL THEN
    UPDATE public.lease_deposit_payment_attempts SET provider_transaction_id = p_provider_transaction_id,phone = NULL,
      status = 'review',review_reason = reason,updated_at = statement_timestamp(),
      observed_receipt = coalesce(observed_receipt,CASE WHEN valid_evidence THEN code END),
      observed_at = coalesce(observed_at,CASE WHEN valid_evidence THEN p_occurred_at END)
    WHERE id = attempt.id RETURNING * INTO attempt;
    RETURN public.lease_deposit_attempt_payload(attempt) || jsonb_build_object('outcome',
      CASE WHEN reason = 'missing_evidence' THEN reason ELSE 'review' END);
  END IF;

  -- Mark the exact evidence inside this transaction before the guarded ledger
  -- insert. Other sessions cannot observe a paid attempt without its receipt.
  UPDATE public.lease_deposit_payment_attempts SET provider_transaction_id = p_provider_transaction_id,phone = NULL,
    status = 'paid',review_reason = NULL,observed_receipt = code,observed_at = p_occurred_at,updated_at = statement_timestamp()
  WHERE id = attempt.id RETURNING * INTO attempt;
  INSERT INTO public.payments (lease_id,amount,payment_type,payment_method,payment_date,
    mpesa_receipt,reference_number,status,confirmed_at,auto_matched,metadata)
  VALUES (tenancy.id,attempt.amount,'deposit','mpesa',(p_occurred_at AT TIME ZONE 'Africa/Nairobi')::date,
    code,attempt.merchant_reference,'confirmed',p_occurred_at,true,jsonb_build_object('lease_deposit_attempt_id',attempt.id))
  RETURNING id INTO ledger_id;
  UPDATE public.leases SET deposit_status = 'held',deposit_refunded = 0 WHERE id = tenancy.id;
  INSERT INTO public.lease_deposit_receipts(lease_id,attempt_id,payment_id,receipt,amount,currency,occurred_at)
  VALUES (tenancy.id,attempt.id,ledger_id,code,attempt.amount,attempt.currency,p_occurred_at);
  RETURN public.lease_deposit_attempt_payload(attempt) || jsonb_build_object('outcome','posted');
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_lease_deposit_poll(p_attempt_id uuid)
RETURNS public.lease_deposit_payment_attempts LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
  UPDATE public.lease_deposit_payment_attempts AS payment SET last_poll_at = statement_timestamp(),
    status = CASE WHEN payment.status = 'initiating' AND payment.provider_transaction_id IS NULL
      AND payment.created_at <= statement_timestamp() - interval '15 minutes' THEN 'review' ELSE payment.status END,
    review_reason = CASE WHEN payment.status = 'initiating' AND payment.provider_transaction_id IS NULL
      AND payment.created_at <= statement_timestamp() - interval '15 minutes' THEN 'unknown_start' ELSE payment.review_reason END,
    phone = CASE WHEN payment.created_at <= statement_timestamp() - interval '10 minutes' THEN NULL ELSE payment.phone END
  WHERE payment.id = p_attempt_id
    AND (payment.status IN ('initiating','pending','processing') OR payment.review_reason IN ('unknown_start','missing_evidence'))
    AND payment.created_at <= statement_timestamp() - interval '20 seconds'
    AND (payment.last_poll_at IS NULL OR payment.last_poll_at <= statement_timestamp() - interval '20 seconds')
  RETURNING payment.*;
$$;

CREATE OR REPLACE FUNCTION public.claim_lease_deposit_payment_poll(p_actor_id uuid,p_lease_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  checkout jsonb := public.get_lease_deposit_checkout(p_actor_id,p_lease_id);
  attempt public.lease_deposit_payment_attempts%ROWTYPE;
BEGIN
  IF checkout IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO attempt FROM public.mark_lease_deposit_poll((checkout->>'attempt_id')::uuid);
  IF attempt.id IS NULL THEN RETURN checkout || jsonb_build_object('outcome','waiting'); END IF;
  RETURN public.lease_deposit_attempt_payload(attempt) || jsonb_build_object('outcome','claimed');
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_due_lease_deposit_payment_polls(p_limit integer DEFAULT 15)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 30
  THEN RAISE EXCEPTION 'Choose up to 30 security deposit attempts.' USING ERRCODE = '22023'; END IF;
  WITH candidates AS MATERIALIZED (
    SELECT id FROM public.lease_deposit_payment_attempts
    WHERE (status IN ('initiating','pending','processing') OR review_reason IN ('unknown_start','missing_evidence'))
      AND created_at <= statement_timestamp() - interval '20 seconds'
      AND (last_poll_at IS NULL OR last_poll_at <= statement_timestamp() -
        CASE WHEN created_at > statement_timestamp() - interval '15 minutes' THEN interval '1 minute'
          WHEN created_at > statement_timestamp() - interval '7 days' THEN interval '30 minutes' ELSE interval '12 hours' END)
    ORDER BY last_poll_at NULLS FIRST,created_at,id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ), claimed AS MATERIALIZED (
    SELECT payment.* FROM candidates CROSS JOIN LATERAL public.mark_lease_deposit_poll(candidates.id) AS payment
    WHERE payment.id IS NOT NULL
  )
  SELECT coalesce(jsonb_agg(public.lease_deposit_attempt_payload(claimed) ORDER BY claimed.created_at,claimed.id),'[]'::jsonb)
  INTO result FROM claimed;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_lease_deposit_receipt(p_actor_id uuid,p_lease_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('invoice_id',proof.lease_id,'lease_id',proof.lease_id,'unit_label',scope.unit_label,
    'amount',proof.amount,'currency',proof.currency,'paid_on',proof.paid_on,'receipt',proof.receipt)
  FROM public.lease_deposit_receipts AS proof
  JOIN public.lease_deposit_payment_attempts AS attempt ON attempt.id = proof.attempt_id
  JOIN LATERAL public.utility_lease_scope(proof.lease_id) AS scope
    ON scope.landlord_id = attempt.landlord_id AND scope.tenant_id = attempt.tenant_id AND scope.unit_id = attempt.unit_id
  WHERE proof.lease_id = p_lease_id AND public.rent_notice_actor_active(p_actor_id)
    AND ((attempt.renter_id = p_actor_id AND scope.renter_id = p_actor_id)
      OR (attempt.landlord_id = p_actor_id AND EXISTS (SELECT 1 FROM public.user_roles AS role
        WHERE role.user_id = p_actor_id AND role.role = 'landlord' AND role.is_active)));
$$;

REVOKE ALL ON FUNCTION public.lease_deposit_attempt_payload(public.lease_deposit_payment_attempts),
  public.lease_deposit_transaction_used(uuid,uuid),public.mark_lease_deposit_poll(uuid),
  public.get_lease_deposit_checkout(uuid,uuid),public.prepare_lease_deposit_payment(uuid,uuid,numeric,text),
  public.bind_lease_deposit_payment(uuid,uuid,text,uuid,numeric,text),public.fail_lease_deposit_payment_start(uuid),
  public.apply_lease_deposit_payment(text,uuid,uuid,numeric,text,text,text,timestamptz),
  public.claim_lease_deposit_payment_poll(uuid,uuid),public.claim_due_lease_deposit_payment_polls(integer),
  public.get_lease_deposit_receipt(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_lease_deposit_checkout(uuid,uuid),public.prepare_lease_deposit_payment(uuid,uuid,numeric,text),
  public.bind_lease_deposit_payment(uuid,uuid,text,uuid,numeric,text),public.fail_lease_deposit_payment_start(uuid),
  public.apply_lease_deposit_payment(text,uuid,uuid,numeric,text,text,text,timestamptz),
  public.claim_lease_deposit_payment_poll(uuid,uuid),public.claim_due_lease_deposit_payment_polls(integer),
  public.get_lease_deposit_receipt(uuid,uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
