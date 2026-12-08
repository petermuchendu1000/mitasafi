-- Only the authenticated reconciliation connector calls this service RPC.
-- The caller verifies both the B2C transaction and the separately posted
-- merchant principal entry. Nothing in this function initiates a transfer.
CREATE OR REPLACE FUNCTION public.apply_lease_deposit_refund_evidence(
  p_authorization_id uuid,p_event_id text,p_merchant_id uuid,p_transaction_id uuid,p_reference text,
  p_amount numeric,p_currency text,p_phone text,p_status text,p_receipt text,p_occurred_at timestamptz,
  p_wallet_entry_id text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  permit public.lease_deposit_refund_authorizations%ROWTYPE;
  proof public.lease_deposit_refund_settlements%ROWTYPE;
  existing public.lease_deposit_refund_evidence_events%ROWTYPE;
  agreement public.lease_move_out_statements%ROWTYPE;
  tenancy public.leases%ROWTYPE;
  context record;
  merchant uuid;
  phone text;
  supplied_recipient_mac bytea;
  code text := public.landlord_rent_receipt(p_receipt);
  event_row_id uuid;
  payment_id uuid;
  now_at constant timestamptz := clock_timestamp();
  rationale text;
  reverse_ledger boolean := false;
BEGIN
  IF p_authorization_id IS NULL OR p_merchant_id IS NULL OR p_transaction_id IS NULL
    OR p_reference IS DISTINCT FROM public.lease_deposit_refund_reference(p_authorization_id)
    OR p_event_id IS NULL OR p_event_id COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'
    OR p_wallet_entry_id IS NULL OR p_wallet_entry_id COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'
    OR p_amount IS NULL OR p_amount NOT BETWEEN 10 AND 99999999.99 OR p_amount <> round(p_amount,2)
    OR p_currency IS DISTINCT FROM 'KES' OR p_status IS NULL OR p_status NOT IN ('SUCCESS','REVERSED')
    OR p_phone IS NULL OR p_phone COLLATE "C" !~ '^\+?254[17][0-9]{8}$'
    OR code IS NULL OR code LIKE 'TEST%' OR p_occurred_at IS NULL OR NOT isfinite(p_occurred_at) OR p_occurred_at > now_at
  THEN RETURN jsonb_build_object('outcome','invalid'); END IF;
  phone := '+' || ltrim(p_phone,'+');
  supplied_recipient_mac := public.lease_deposit_refund_mac('provider-recipient',jsonb_build_array(p_authorization_id,phone));
  SELECT * INTO permit FROM public.lease_deposit_refund_authorizations WHERE id = p_authorization_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT merchant_id INTO STRICT merchant FROM public.lease_deposit_refund_sources WHERE id = permit.source_id;
  IF merchant IS DISTINCT FROM p_merchant_id OR p_amount IS DISTINCT FROM permit.amount
    OR p_currency IS DISTINCT FROM permit.currency OR p_occurred_at < permit.authorized_at
  THEN RETURN jsonb_build_object('outcome','conflict'); END IF;

  -- The shared order is provider transaction, receipt namespace, then lease.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_transaction_id::text,262121026));
  PERFORM pg_advisory_xact_lock(hashtextextended(p_merchant_id::text || ':' || p_event_id,262121060));
  PERFORM pg_advisory_xact_lock(hashtextextended(p_merchant_id::text || ':' || p_wallet_entry_id,262121061));
  PERFORM pg_advisory_xact_lock(hashtextextended(code,262121027));
  PERFORM pg_advisory_xact_lock(hashtextextended(permit.landlord_id::text || ':' || code,9042701));
  PERFORM pg_advisory_xact_lock(84322,hashtext(code));
  PERFORM pg_advisory_xact_lock(hashtextextended(code,262121049));
  PERFORM public.lock_lease_deposit_refund(permit.statement_id);

  SELECT * INTO existing FROM public.lease_deposit_refund_evidence_events AS event
  WHERE (event.merchant_id = p_merchant_id AND (event.event_id = p_event_id OR event.wallet_entry_id = p_wallet_entry_id))
    OR (event.authorization_id = permit.id AND event.transaction_id = p_transaction_id AND event.status = p_status)
  ORDER BY (event.event_id = p_event_id) DESC,event.id LIMIT 1;
  IF FOUND THEN
    IF existing.authorization_id = permit.id AND existing.merchant_id = p_merchant_id
      AND existing.transaction_id = p_transaction_id AND existing.wallet_entry_id = p_wallet_entry_id
      AND existing.status = p_status AND existing.receipt = code AND existing.occurred_at = p_occurred_at
      AND existing.recipient_mac = supplied_recipient_mac THEN
      RETURN jsonb_build_object('outcome','duplicate');
    END IF;
    RETURN jsonb_build_object('outcome','conflict');
  END IF;
  SELECT * INTO STRICT permit FROM public.lease_deposit_refund_authorizations WHERE id = p_authorization_id;
  SELECT * INTO STRICT agreement FROM public.lease_move_out_statements WHERE id = permit.statement_id;
  SELECT * INTO STRICT tenancy FROM public.leases WHERE id = permit.lease_id;
  SELECT * INTO proof FROM public.lease_deposit_refund_settlements WHERE statement_id = permit.statement_id;
  SELECT * INTO STRICT context FROM public.lease_deposit_refund_context(permit.statement_id);

  IF p_status = 'REVERSED' THEN
    IF proof.statement_id IS NULL THEN
      rationale := 'reversal_without_payment';
    ELSIF proof.authorization_id <> permit.id OR proof.transaction_id <> p_transaction_id OR proof.receipt <> code
      OR p_occurred_at < proof.occurred_at OR NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_evidence_events AS original
        WHERE original.id = proof.event_row_id AND original.recipient_mac = supplied_recipient_mac) THEN
      RETURN jsonb_build_object('outcome','conflict');
    ELSE
      rationale := 'provider_reversed';
      reverse_ledger := coalesce(context.association_ok AND tenancy.deposit_refunded = proof.prior_refunded + proof.amount
        AND tenancy.deposit_amount = agreement.held + proof.prior_refunded
        AND tenancy.deposit_status = CASE WHEN agreement.deductions = 0 THEN 'refunded' ELSE 'partially_refunded' END
        AND EXISTS (SELECT 1 FROM public.payments WHERE id = proof.payment_id AND status = 'confirmed'),false);
    END IF;
  ELSIF proof.statement_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events
    WHERE statement_id = permit.statement_id) THEN
    rationale := 'additional_transfer';
  ELSIF permit.cancelled_at IS NOT NULL OR context.authorization_id IS DISTINCT FROM permit.id THEN
    rationale := 'authorization_changed';
  ELSIF NOT context.held_ok THEN
    rationale := 'deposit_changed';
  ELSIF context.source_id IS DISTINCT FROM permit.source_id OR context.source_status <> 'verified' THEN
    rationale := 'source_changed';
  ELSIF NOT context.current_authorization OR NOT EXISTS (
    SELECT 1 FROM public.rent_notice_contact(permit.renter_id,'sms') AS verified WHERE verified.address = phone) THEN
    rationale := 'recipient_changed';
  ELSIF EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events WHERE transaction_id = p_transaction_id)
    OR public.lease_deposit_transaction_used(p_transaction_id,NULL)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_payment_attempts WHERE provider_transaction_id = p_transaction_id)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events WHERE receipt = code)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_receipts WHERE receipt = code)
    OR EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts WHERE receipt = code)
    OR EXISTS (SELECT 1 FROM public.utility_payment_receipts WHERE receipt = code)
    OR EXISTS (SELECT 1 FROM public.booking_payments WHERE mpesa_receipt_number IS NOT NULL AND upper(btrim(mpesa_receipt_number)) = code)
    OR EXISTS (SELECT 1 FROM public.provider_payouts WHERE mpesa_receipt_number IS NOT NULL AND upper(btrim(mpesa_receipt_number)) = code)
    OR EXISTS (SELECT 1 FROM public.provider_payout_review_evidence WHERE evidence_reference = code AND action = 'record_paid')
    OR EXISTS (SELECT 1 FROM public.payments AS ledger WHERE ledger.payment_method = 'mpesa'
      AND (upper(btrim(ledger.mpesa_receipt)) = code
        OR (ledger.mpesa_receipt IS NULL AND upper(btrim(ledger.reference_number)) = code))) THEN
    rationale := 'identity_conflict';
  END IF;

  INSERT INTO public.lease_deposit_refund_evidence_events(authorization_id,statement_id,merchant_id,event_id,
    transaction_id,wallet_entry_id,status,receipt,occurred_at,recipient_mac,decision,rationale,reversal_applied)
  VALUES (permit.id,permit.statement_id,p_merchant_id,p_event_id,p_transaction_id,p_wallet_entry_id,p_status,code,p_occurred_at,
    supplied_recipient_mac,CASE WHEN rationale IS NULL THEN 'confirmed' ELSE 'review' END,rationale,reverse_ledger)
  RETURNING id INTO event_row_id;
  IF rationale IS NOT NULL THEN
    IF reverse_ledger THEN
      UPDATE public.payments SET status = 'reversed' WHERE id = proof.payment_id;
      UPDATE public.leases SET deposit_refunded = proof.prior_refunded,
        deposit_status = proof.prior_status WHERE id = permit.lease_id;
    END IF;
    RETURN jsonb_build_object('outcome','review');
  END IF;

  payment_id := gen_random_uuid();
  INSERT INTO public.lease_deposit_refund_settlements(statement_id,authorization_id,lease_id,event_row_id,payment_id,
    transaction_id,receipt,amount,currency,prior_refunded,prior_status,occurred_at)
  VALUES (permit.statement_id,permit.id,permit.lease_id,event_row_id,payment_id,p_transaction_id,code,
    permit.amount,permit.currency,coalesce(tenancy.deposit_refunded,0),tenancy.deposit_status,p_occurred_at);
  INSERT INTO public.payments(id,lease_id,amount,payment_type,payment_method,payment_date,mpesa_receipt,reference_number,
    status,confirmed_at,auto_matched)
  VALUES (payment_id,permit.lease_id,permit.amount,'deposit_refund','mpesa',(p_occurred_at AT TIME ZONE 'Africa/Nairobi')::date,
    code,p_reference,'confirmed',p_occurred_at,true);
  UPDATE public.leases SET deposit_refunded = coalesce(tenancy.deposit_refunded,0) + permit.amount,
    deposit_status = CASE WHEN agreement.deductions = 0 THEN 'refunded' ELSE 'partially_refunded' END WHERE id = permit.lease_id;
  RETURN jsonb_build_object('outcome','confirmed');
END;
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_evidence_payload(p_statement_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT jsonb_build_object('statement_id',agreement.id,'lease_id',agreement.lease_id,'unit_label',agreement.unit_label,
    'status',CASE WHEN review.id IS NOT NULL THEN 'review' ELSE 'confirmed' END,
    'amount',agreement.return_amount,'currency',agreement.currency,'paid_on',proof.paid_on,'receipt',proof.receipt,
    'authorization_id',coalesce(proof.authorization_id,review.authorization_id),
    'reference',public.lease_deposit_refund_reference(coalesce(proof.authorization_id,review.authorization_id)),
    'balance_needs_review',review.id IS NOT NULL AND NOT coalesce(review.reversal_applied,false))
  FROM public.lease_move_out_statements AS agreement
  LEFT JOIN public.lease_deposit_refund_settlements AS proof ON proof.statement_id = agreement.id
  LEFT JOIN LATERAL (
    SELECT event.id,event.authorization_id,event.reversal_applied FROM public.lease_deposit_refund_evidence_events AS event
    WHERE event.statement_id = agreement.id AND event.decision = 'review'
    ORDER BY event.reversal_applied,event.observed_at DESC,event.id DESC LIMIT 1
  ) AS review ON true
  WHERE agreement.id = p_statement_id AND (proof.statement_id IS NOT NULL OR review.id IS NOT NULL);
$$;

CREATE OR REPLACE FUNCTION public.get_lease_deposit_refund_evidence(p_actor_id uuid,p_side text,p_statement_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  context record;
BEGIN
  IF p_side = 'landlord' THEN PERFORM public.require_landlord_rent_actor(p_actor_id);
  ELSIF p_side IS DISTINCT FROM 'tenant' OR NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN NULL; END IF;
  SELECT * INTO context FROM public.lease_deposit_refund_context(p_statement_id);
  IF NOT FOUND OR
    (p_side = 'tenant' AND (context.renter_id <> p_actor_id OR NOT context.association_ok))
    OR (p_side = 'landlord' AND (context.landlord_id <> p_actor_id OR NOT EXISTS (
      SELECT 1 FROM public.leases WHERE id = context.lease_id AND landlord_id = p_actor_id)))
  THEN RETURN NULL; END IF;
  RETURN public.lease_deposit_refund_evidence_payload(p_statement_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_lease_deposit_refund_readiness(p_actor_id uuid,p_side text,p_statement_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  context record;
  status text;
  evidence jsonb;
  supported boolean;
  ready boolean;
  can_confirm boolean;
BEGIN
  IF p_side = 'landlord' THEN PERFORM public.require_landlord_rent_actor(p_actor_id);
  ELSIF p_side IS DISTINCT FROM 'tenant' OR NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN NULL; END IF;
  SELECT * INTO context FROM public.lease_deposit_refund_context(p_statement_id);
  IF NOT FOUND OR
    (p_side = 'tenant' AND (context.renter_id <> p_actor_id OR NOT context.association_ok))
    OR (p_side = 'landlord' AND (context.landlord_id <> p_actor_id OR NOT EXISTS (
      SELECT 1 FROM public.leases WHERE id = context.lease_id AND landlord_id = p_actor_id)))
  THEN RETURN NULL; END IF;
  evidence := public.lease_deposit_refund_evidence_payload(p_statement_id);
  supported := context.currency = 'KES' AND context.amount >= 10;
  ready := supported AND context.held_ok AND context.recipient_status = 'confirmed' AND context.source_status = 'verified';
  status := CASE WHEN evidence->>'status' = 'confirmed' THEN 'paid' WHEN evidence IS NOT NULL THEN 'review'
    WHEN context.amount = 0 THEN 'no_refund' WHEN NOT supported THEN 'unsupported'
    WHEN NOT context.held_ok OR (context.authorization_id IS NOT NULL AND NOT context.current_authorization) THEN 'review'
    WHEN context.authorization_id IS NOT NULL THEN 'authorized' WHEN ready THEN 'ready' ELSE 'waiting_for_setup' END;
  can_confirm := evidence IS NULL AND p_side = 'tenant' AND supported AND context.held_ok AND context.contact_digest IS NOT NULL
    AND context.authorization_id IS NULL AND context.recipient_status IN ('not_confirmed','changed');
  RETURN jsonb_build_object('statement_id',context.statement_id,'lease_id',context.lease_id,'unit_label',context.unit_label,
    'amount',context.amount,'currency',context.currency,'status',status,'recipient',context.recipient_status,'source',context.source_status,
    'masked_phone',CASE WHEN context.last4 IS NOT NULL AND (p_side = 'tenant' OR context.recipient_status = 'confirmed')
      THEN '•••• ' || context.last4 END,'authorization_id',coalesce((evidence->>'authorization_id')::uuid,context.authorization_id),
    'authorized_at',coalesce((SELECT authorized_at FROM public.lease_deposit_refund_authorizations
      WHERE id = (evidence->>'authorization_id')::uuid),context.authorized_at),
    'can_confirm',can_confirm,'can_authorize',p_side = 'landlord' AND status = 'ready',
    'can_cancel',evidence IS NULL AND p_side = 'landlord' AND context.authorization_id IS NOT NULL,
    'recipient_token',CASE WHEN can_confirm THEN context.recipient_token END,
    'authorization_token',CASE WHEN p_side = 'landlord' AND status IN ('ready','authorized') THEN context.authorization_token END);
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_lease_deposit_refund_recipient(
  p_actor_id uuid,p_statement_id uuid,p_recipient_token text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  context record;
BEGIN
  IF NOT public.rent_notice_actor_active(p_actor_id) OR NOT EXISTS (
    SELECT 1 FROM public.lease_move_out_statements WHERE id = p_statement_id AND renter_id = p_actor_id AND status = 'agreed')
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM public.lock_lease_deposit_refund(p_statement_id);
  IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events WHERE statement_id = p_statement_id)
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO STRICT context FROM public.lease_deposit_refund_context(p_statement_id);
  IF NOT context.held_ok OR context.currency <> 'KES' OR context.amount < 10
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF p_recipient_token IS NULL OR p_recipient_token IS DISTINCT FROM context.recipient_token
  THEN RETURN jsonb_build_object('outcome','changed'); END IF;
  IF context.recipient_status <> 'confirmed' THEN
    IF context.authorization_id IS NOT NULL THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
    INSERT INTO public.lease_deposit_refund_consents(statement_id,renter_id,contact_digest,last4)
    VALUES (p_statement_id,p_actor_id,context.contact_digest,context.last4);
  END IF;
  RETURN jsonb_build_object('outcome','confirmed');
END;
$$;

CREATE OR REPLACE FUNCTION public.authorize_lease_deposit_refund(
  p_actor_id uuid,p_statement_id uuid,p_authorization_token text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  context record;
  new_id uuid;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF NOT EXISTS (
    SELECT 1 FROM public.lease_move_out_statements WHERE id = p_statement_id AND landlord_id = p_actor_id AND status = 'agreed')
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM public.lock_lease_deposit_refund(p_statement_id);
  IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events WHERE statement_id = p_statement_id)
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO STRICT context FROM public.lease_deposit_refund_context(p_statement_id);
  IF p_authorization_token IS NULL OR p_authorization_token IS DISTINCT FROM context.authorization_token
  THEN RETURN jsonb_build_object('outcome','changed'); END IF;
  IF NOT context.held_ok OR context.currency <> 'KES' OR context.amount < 10 OR context.source_status <> 'verified'
    OR context.recipient_status <> 'confirmed' THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF context.authorization_id IS NOT NULL THEN
    IF context.current_authorization THEN
      RETURN jsonb_build_object('outcome','duplicate','id',context.authorization_id);
    END IF;
    RETURN jsonb_build_object('outcome','changed');
  END IF;
  INSERT INTO public.lease_deposit_refund_authorizations(statement_id,lease_id,renter_id,landlord_id,source_id,
    consent_id,amount,currency,authorization_token)
  VALUES (p_statement_id,context.lease_id,context.renter_id,p_actor_id,context.source_id,
    context.consent_id,context.amount,context.currency,p_authorization_token) RETURNING id INTO new_id;
  RETURN jsonb_build_object('outcome','authorized','id',new_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_lease_deposit_refund_authorization(p_actor_id uuid,p_authorization_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  saved public.lease_deposit_refund_authorizations%ROWTYPE;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  SELECT * INTO saved FROM public.lease_deposit_refund_authorizations
  WHERE id = p_authorization_id AND landlord_id = p_actor_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM 1 FROM public.leases WHERE id = saved.lease_id AND landlord_id = p_actor_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events WHERE statement_id = saved.statement_id)
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  UPDATE public.lease_deposit_refund_authorizations SET cancelled_at = clock_timestamp()
  WHERE id = saved.id AND cancelled_at IS NULL;
  RETURN jsonb_build_object('outcome','cancelled','id',saved.id);
END;
$$;

REVOKE ALL ON FUNCTION public.lease_deposit_refund_evidence_payload(uuid),
  public.apply_lease_deposit_refund_evidence(uuid,text,uuid,uuid,text,numeric,text,text,text,text,timestamptz,text),
  public.get_lease_deposit_refund_evidence(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION
  public.apply_lease_deposit_refund_evidence(uuid,text,uuid,uuid,text,numeric,text,text,text,text,timestamptz,text),
  public.get_lease_deposit_refund_evidence(uuid,text,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
