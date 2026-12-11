-- An independently proven return before delivery closes the old authorization
-- without writing a receipt or changing the held deposit.
ALTER TABLE public.lease_deposit_refund_authorizations
  ADD COLUMN IF NOT EXISTS expired_at timestamptz
    CHECK (expired_at IS NULL OR (isfinite(expired_at) AND expired_at >= authorized_at AND cancelled_at IS NULL));
DO $index$
BEGIN
  IF strpos(coalesce(pg_get_indexdef(to_regclass('public.lease_deposit_one_open_refund_authorization')),''),'expired_at') = 0 THEN
    DROP INDEX IF EXISTS public.lease_deposit_one_open_refund_authorization;
  END IF;
END;
$index$;
CREATE UNIQUE INDEX IF NOT EXISTS lease_deposit_one_open_refund_authorization
  ON public.lease_deposit_refund_authorizations(statement_id) WHERE cancelled_at IS NULL AND expired_at IS NULL;

CREATE TABLE IF NOT EXISTS public.lease_deposit_refund_returned_attempts (
  authorization_id uuid PRIMARY KEY REFERENCES public.lease_deposit_refund_authorizations(id) ON DELETE RESTRICT,
  statement_id uuid NOT NULL REFERENCES public.lease_move_out_statements(id) ON DELETE RESTRICT,
  merchant_id uuid NOT NULL,
  claim_token uuid NOT NULL,
  transaction_id uuid NOT NULL UNIQUE,
  debit_id text NOT NULL CHECK (debit_id COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'),
  credit_id text NOT NULL CHECK (credit_id COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'),
  recipient_mac bytea NOT NULL CHECK (octet_length(recipient_mac) = 32),
  transaction_created_at timestamptz NOT NULL CHECK (isfinite(transaction_created_at)),
  debit_at timestamptz NOT NULL CHECK (isfinite(debit_at) AND debit_at >= transaction_created_at),
  credit_at timestamptz NOT NULL CHECK (isfinite(credit_at) AND credit_at >= debit_at),
  reversed_at timestamptz NOT NULL CHECK (isfinite(reversed_at) AND reversed_at >= transaction_created_at),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (merchant_id,debit_id),
  UNIQUE (merchant_id,credit_id),
  CHECK (debit_id <> credit_id)
);
CREATE INDEX IF NOT EXISTS lease_deposit_refund_returned_statement
  ON public.lease_deposit_refund_returned_attempts(statement_id,recorded_at DESC,authorization_id);
ALTER TABLE public.lease_deposit_refund_returned_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_deposit_refund_returned_attempts FROM PUBLIC,anon,authenticated,service_role;

DROP TRIGGER IF EXISTS guard_lease_deposit_refund_record ON public.lease_deposit_refund_returned_attempts;
CREATE TRIGGER guard_lease_deposit_refund_record BEFORE UPDATE OR DELETE ON public.lease_deposit_refund_returned_attempts
  FOR EACH ROW EXECUTE FUNCTION public.guard_lease_deposit_receipt();

CREATE OR REPLACE FUNCTION public.guard_lease_deposit_refund_record()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_TABLE_NAME = 'lease_deposit_refund_authorizations' AND TG_OP = 'UPDATE'
    AND OLD.cancelled_at IS NULL AND OLD.expired_at IS NULL
    AND (to_jsonb(OLD)-ARRAY['cancelled_at','expired_at']) = (to_jsonb(NEW)-ARRAY['cancelled_at','expired_at'])
    AND ((NEW.cancelled_at IS NOT NULL AND NEW.expired_at IS NULL)
      OR (NEW.cancelled_at IS NULL AND NEW.expired_at IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_returned_attempts AS proof
        WHERE proof.authorization_id = OLD.id AND proof.statement_id = OLD.statement_id)))
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Refund consent and authorization evidence is immutable.' USING ERRCODE = '23514';
END;
$$;

CREATE OR REPLACE FUNCTION public.close_returned_lease_deposit_refund_attempt(
  p_merchant_id uuid,p_authorization_id uuid,p_claim_token uuid,p_transaction_id uuid,p_reference text,p_amount numeric,
  p_currency text,p_phone text,p_debit_id text,p_debit_at timestamptz,p_credit_id text,p_credit_at timestamptz,
  p_reversed_at timestamptz,p_created_at timestamptz
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  permit public.lease_deposit_refund_authorizations%ROWTYPE;
  proof public.lease_deposit_refund_returned_attempts%ROWTYPE;
  context record;
  merchant uuid;
  phone text;
  phone_mac bytea;
  claim_deadline timestamptz;
  now_at timestamptz := clock_timestamp();
BEGIN
  IF p_authorization_id IS NULL OR p_merchant_id IS NULL OR p_claim_token IS NULL OR p_transaction_id IS NULL
    OR p_reference IS DISTINCT FROM public.lease_deposit_refund_reference(p_authorization_id)
    OR p_amount IS NULL OR p_amount NOT BETWEEN 10 AND 99999999.99 OR p_amount <> round(p_amount,2)
    OR p_currency IS DISTINCT FROM 'KES'
    OR p_phone IS NULL OR p_phone COLLATE "C" !~ '^\+?254[17][0-9]{8}$'
    OR p_debit_id IS NULL OR p_debit_id COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'
    OR p_credit_id IS NULL OR p_credit_id COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'
    OR p_debit_id = p_credit_id OR p_created_at IS NULL OR p_debit_at IS NULL OR p_credit_at IS NULL OR p_reversed_at IS NULL
    OR NOT (isfinite(p_created_at) AND isfinite(p_debit_at) AND isfinite(p_credit_at) AND isfinite(p_reversed_at))
    OR p_debit_at < p_created_at OR p_credit_at < p_debit_at OR p_reversed_at < p_created_at
    OR p_credit_at > now_at OR p_reversed_at > now_at
  THEN RETURN jsonb_build_object('outcome','invalid'); END IF;

  phone := '+' || ltrim(p_phone,'+');
  phone_mac := public.lease_deposit_refund_mac('provider-recipient',jsonb_build_array(p_authorization_id,phone));
  SELECT * INTO permit FROM public.lease_deposit_refund_authorizations WHERE id = p_authorization_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  SELECT merchant_id INTO STRICT merchant FROM public.lease_deposit_refund_sources WHERE id = permit.source_id;
  IF merchant IS DISTINCT FROM p_merchant_id OR p_amount IS DISTINCT FROM permit.amount
    OR p_currency IS DISTINCT FROM permit.currency OR p_created_at < permit.authorized_at
  THEN RETURN jsonb_build_object('outcome','invalid'); END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_transaction_id::text,262121026));
  PERFORM pg_advisory_xact_lock(hashtextextended(p_merchant_id::text || ':' || least(p_debit_id,p_credit_id),262121061));
  PERFORM pg_advisory_xact_lock(hashtextextended(p_merchant_id::text || ':' || greatest(p_debit_id,p_credit_id),262121061));
  PERFORM public.lock_lease_deposit_refund(permit.statement_id);
  SELECT * INTO proof FROM public.lease_deposit_refund_returned_attempts WHERE authorization_id = permit.id;
  IF FOUND THEN
    IF proof.claim_token IS DISTINCT FROM p_claim_token THEN RETURN jsonb_build_object('outcome','stale'); END IF;
    IF ROW(proof.merchant_id,proof.transaction_id,proof.debit_id,proof.credit_id,proof.recipient_mac,
      proof.transaction_created_at,proof.debit_at,proof.credit_at,proof.reversed_at)
      IS NOT DISTINCT FROM ROW(p_merchant_id,p_transaction_id,p_debit_id,p_credit_id,phone_mac,
        p_created_at,p_debit_at,p_credit_at,p_reversed_at)
    THEN RETURN jsonb_build_object('outcome','duplicate'); END IF;
    RETURN jsonb_build_object('outcome','review');
  END IF;
  SELECT claim_until INTO claim_deadline FROM public.lease_deposit_refund_checks
  WHERE authorization_id = permit.id AND claim_token = p_claim_token FOR UPDATE;
  now_at := clock_timestamp();
  IF NOT FOUND OR claim_deadline <= now_at THEN RETURN jsonb_build_object('outcome','stale'); END IF;

  SELECT * INTO STRICT context FROM public.lease_deposit_refund_context(permit.statement_id);
  IF context.authorization_id IS DISTINCT FROM permit.id OR NOT context.held_ok OR NOT context.current_authorization
    OR context.source_id IS DISTINCT FROM permit.source_id OR context.source_status <> 'verified'
    OR NOT EXISTS (SELECT 1 FROM public.rent_notice_contact(permit.renter_id,'sms') AS verified WHERE verified.address = phone)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements WHERE statement_id = permit.statement_id)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events AS event
      WHERE event.statement_id = permit.statement_id OR event.transaction_id = p_transaction_id
        OR (event.merchant_id = p_merchant_id AND event.wallet_entry_id IN (p_debit_id,p_credit_id)))
    OR public.lease_deposit_transaction_used(p_transaction_id,NULL)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_payment_attempts WHERE provider_transaction_id = p_transaction_id)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_returned_attempts AS returned
      WHERE returned.transaction_id = p_transaction_id OR (returned.merchant_id = p_merchant_id AND
        (returned.debit_id IN (p_debit_id,p_credit_id) OR returned.credit_id IN (p_debit_id,p_credit_id))))
  THEN RETURN jsonb_build_object('outcome','review'); END IF;

  INSERT INTO public.lease_deposit_refund_returned_attempts(authorization_id,statement_id,merchant_id,claim_token,transaction_id,
    debit_id,credit_id,recipient_mac,transaction_created_at,debit_at,credit_at,reversed_at)
  VALUES (permit.id,permit.statement_id,p_merchant_id,p_claim_token,p_transaction_id,p_debit_id,p_credit_id,phone_mac,
    p_created_at,p_debit_at,p_credit_at,p_reversed_at);
  UPDATE public.lease_deposit_refund_authorizations SET expired_at = now_at WHERE id = permit.id;
  UPDATE public.lease_deposit_refund_checks SET claim_token = NULL,claim_until = NULL WHERE authorization_id = permit.id;
  RETURN jsonb_build_object('outcome','closed');
END;
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_context(p_statement_id uuid)
RETURNS TABLE (statement_id uuid,lease_id uuid,landlord_id uuid,renter_id uuid,unit_label text,amount numeric,currency text,
  association_ok boolean,held_ok boolean,contact_digest bytea,last4 text,recipient_status text,recipient_token text,
  source_status text,source_id uuid,consent_id uuid,authorization_id uuid,authorized_at timestamptz,
  authorization_token text,current_authorization boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT agreement.id,agreement.lease_id,agreement.landlord_id,agreement.renter_id,agreement.unit_label,
    agreement.return_amount,agreement.currency,binding.matches,
    binding.matches AND tenancy.blocked_reason IS NULL AND
      ROW(agreement.held,agreement.currency,agreement.ended_on) IS NOT DISTINCT FROM ROW(tenancy.held,tenancy.currency,tenancy.ended_on),
    contact.digest,contact.last4,
    CASE WHEN contact.digest IS NULL AND consent.id IS NULL THEN 'unverified'
      WHEN consent.id IS NULL THEN 'not_confirmed'
      WHEN consent.contact_digest = contact.digest THEN 'confirmed' ELSE 'changed' END,
    CASE WHEN contact.digest IS NOT NULL THEN encode(public.lease_deposit_refund_mac('recipient',
      jsonb_build_array(agreement.id,agreement.draft_scope,encode(contact.digest,'hex'))),'hex') END,
    CASE WHEN source.id IS NULL THEN 'missing' WHEN source.status = 'active'
      AND public.lease_deposit_refund_landlord_eligible(agreement.landlord_id) THEN 'verified' ELSE 'suspended' END,
    source.id,consent.id,saved.id,saved.authorized_at,
    CASE WHEN source.id IS NOT NULL AND consent.contact_digest = contact.digest THEN
      encode(public.lease_deposit_refund_mac('authorization',
        jsonb_build_array(agreement.id,agreement.draft_scope,agreement.return_amount,agreement.currency,source.id,consent.id,
          cancellation.id)),'hex') END,
    coalesce(saved.source_id = source.id AND source.status = 'active' AND saved.consent_id = consent.id
      AND consent.contact_digest = contact.digest AND public.lease_deposit_refund_landlord_eligible(agreement.landlord_id),false)
  FROM public.lease_move_out_statements AS agreement
  LEFT JOIN LATERAL public.lease_move_out_scope(agreement.lease_id) AS tenancy ON true
  CROSS JOIN LATERAL (SELECT tenancy.lease_id IS NOT NULL
    AND ROW(agreement.landlord_id,agreement.renter_id,agreement.tenant_id,agreement.unit_id) IS NOT DISTINCT FROM
      ROW(tenancy.landlord_id,tenancy.renter_id,tenancy.tenant_id,tenancy.unit_id) AS matches) AS binding
  LEFT JOIN LATERAL (
    SELECT public.lease_deposit_refund_mac('phone-proof',
      jsonb_build_array(agreement.id,agreement.renter_id,encode(verified.signature,'hex'))) AS digest,
      right(verified.address,4) AS last4
    FROM public.rent_notice_contact(agreement.renter_id,'sms') AS verified WHERE binding.matches
  ) AS contact ON true
  LEFT JOIN LATERAL (
    SELECT stored.* FROM public.lease_deposit_refund_consents AS stored WHERE stored.statement_id = agreement.id
    ORDER BY stored.confirmed_at DESC,stored.id DESC LIMIT 1
  ) AS consent ON true
  LEFT JOIN LATERAL (
    SELECT reviewed.* FROM public.lease_deposit_refund_sources AS reviewed WHERE reviewed.landlord_id = agreement.landlord_id
    ORDER BY reviewed.verified_at DESC,reviewed.id DESC LIMIT 1
  ) AS source ON true
  LEFT JOIN public.lease_deposit_refund_authorizations AS saved
    ON saved.statement_id = agreement.id AND saved.cancelled_at IS NULL AND saved.expired_at IS NULL
  LEFT JOIN LATERAL (
    SELECT prior.id FROM public.lease_deposit_refund_authorizations AS prior
    WHERE prior.statement_id = agreement.id AND (prior.cancelled_at IS NOT NULL OR prior.expired_at IS NOT NULL)
    ORDER BY coalesce(prior.cancelled_at,prior.expired_at) DESC,prior.id DESC LIMIT 1
  ) AS cancellation ON true
  WHERE agreement.id = p_statement_id AND agreement.status = 'agreed';
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_check_scope(p_source_id uuid,p_now timestamptz)
RETURNS TABLE (authorization_id uuid,statement_id uuid,authorized_at timestamptz,amount numeric,
  original_receipt text,transaction_id uuid,observed_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH eligible AS (
    SELECT permit.id AS authorization_id,permit.statement_id,permit.authorized_at,permit.amount,
      NULL::text AS original_receipt,NULL::uuid AS transaction_id,NULL::timestamptz AS observed_at
    FROM public.lease_deposit_refund_authorizations AS permit
    WHERE permit.source_id = p_source_id AND permit.cancelled_at IS NULL AND permit.expired_at IS NULL AND permit.authorized_at <= p_now
      AND permit.authorized_at > p_now - interval '30 days'
      AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events AS evidence
        WHERE evidence.statement_id = permit.statement_id)
    UNION ALL
    SELECT permit.id,permit.statement_id,permit.authorized_at,settlement.amount,
      settlement.receipt,settlement.transaction_id,settlement.occurred_at
    FROM public.lease_deposit_refund_authorizations AS permit
    JOIN public.lease_deposit_refund_settlements AS settlement ON settlement.authorization_id = permit.id
    WHERE permit.source_id = p_source_id AND settlement.occurred_at <= p_now
      AND settlement.occurred_at > p_now - interval '45 days'
      AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events AS reversal
        WHERE reversal.authorization_id = permit.id AND reversal.transaction_id = settlement.transaction_id
          AND reversal.status = 'REVERSED' AND reversal.rationale = 'provider_reversed')
  )
  SELECT eligible.* FROM eligible
  JOIN public.lease_move_out_statements AS agreement ON agreement.id = eligible.statement_id AND agreement.status = 'agreed'
  JOIN LATERAL public.utility_lease_scope(agreement.lease_id) AS scope
    ON ROW(scope.landlord_id,scope.renter_id,scope.tenant_id,scope.unit_id)
      IS NOT DISTINCT FROM ROW(agreement.landlord_id,agreement.renter_id,agreement.tenant_id,agreement.unit_id);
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
    'returned_at',(SELECT proof.credit_at FROM public.lease_deposit_refund_returned_attempts AS proof
      WHERE proof.statement_id = p_statement_id ORDER BY proof.recorded_at DESC,proof.authorization_id DESC LIMIT 1),
    'amount',context.amount,'currency',context.currency,'status',status,'recipient',context.recipient_status,'source',context.source_status,
    'masked_phone',CASE WHEN context.last4 IS NOT NULL AND (p_side = 'tenant' OR context.recipient_status = 'confirmed')
      THEN '•••• ' || context.last4 END,'authorization_id',coalesce((evidence->>'authorization_id')::uuid,context.authorization_id),
    'authorized_at',coalesce((SELECT authorized_at FROM public.lease_deposit_refund_authorizations
      WHERE id = (evidence->>'authorization_id')::uuid),context.authorized_at),
    'can_confirm',can_confirm,'can_authorize',p_side = 'landlord' AND status = 'ready',
    'can_cancel',evidence IS NULL AND p_side = 'landlord' AND context.authorization_id IS NOT NULL
      AND NOT public.lease_deposit_refund_check_blocks_cancellation(context.authorization_id),
    'recipient_token',CASE WHEN can_confirm THEN context.recipient_token END,
    'authorization_token',CASE WHEN p_side = 'landlord' AND status IN ('ready','authorized') THEN context.authorization_token END);
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_lease_deposit_refund_authorization(p_actor_id uuid,p_authorization_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  saved public.lease_deposit_refund_authorizations%ROWTYPE;
  merchant uuid;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  SELECT * INTO saved FROM public.lease_deposit_refund_authorizations
  WHERE id = p_authorization_id AND landlord_id = p_actor_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT merchant_id INTO STRICT merchant FROM public.lease_deposit_refund_sources WHERE id = saved.source_id;
  PERFORM pg_advisory_xact_lock(hashtextextended(merchant::text,262121063));
  PERFORM 1 FROM public.leases WHERE id = saved.lease_id AND landlord_id = p_actor_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events WHERE statement_id = saved.statement_id)
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_returned_attempts WHERE authorization_id = saved.id)
    OR public.lease_deposit_refund_check_blocks_cancellation(saved.id)
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  UPDATE public.lease_deposit_refund_authorizations SET cancelled_at = clock_timestamp()
  WHERE id = saved.id AND cancelled_at IS NULL;
  RETURN jsonb_build_object('outcome','cancelled','id',saved.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_refund_cross_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  code text;
  prior_code text;
  candidate_transaction uuid;
  prior_transaction_id uuid;
BEGIN
  IF TG_ARGV[0] = 'transaction' THEN
    IF TG_TABLE_NAME = 'booking_payments' THEN
      candidate_transaction := NEW.palpluss_transaction_id;
      IF TG_OP = 'UPDATE' THEN prior_transaction_id := OLD.palpluss_transaction_id; END IF;
    ELSE
      candidate_transaction := NEW.provider_transaction_id;
      IF TG_OP = 'UPDATE' THEN prior_transaction_id := OLD.provider_transaction_id; END IF;
    END IF;
    IF candidate_transaction IS NULL OR candidate_transaction = prior_transaction_id THEN RETURN NEW; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(candidate_transaction::text,262121026));
    IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events AS event
        WHERE event.transaction_id = candidate_transaction)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_returned_attempts AS returned
        WHERE returned.transaction_id = candidate_transaction) THEN
      RAISE EXCEPTION 'Payment transaction belongs to independently observed refund evidence.' USING ERRCODE = '23505';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'payments' THEN
    IF NEW.payment_method <> 'mpesa' THEN RETURN NEW; END IF;
    code := public.landlord_rent_receipt(coalesce(NEW.mpesa_receipt,NEW.reference_number));
    IF TG_OP = 'UPDATE' AND OLD.payment_method = 'mpesa' THEN
      prior_code := public.landlord_rent_receipt(coalesce(OLD.mpesa_receipt,OLD.reference_number));
    END IF;
  ELSE
    code := public.landlord_rent_receipt(NEW.mpesa_receipt_number);
    IF TG_OP = 'UPDATE' THEN prior_code := public.landlord_rent_receipt(OLD.mpesa_receipt_number); END IF;
  END IF;
  IF code IS NULL OR code = prior_code THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'payments' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(code,262121049));
    IF TG_OP = 'INSERT' AND public.lease_deposit_refund_payment_matches(NEW) THEN RETURN NEW; END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(84322,hashtext(code));
  END IF;
  IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events WHERE receipt = code) THEN
    RAISE EXCEPTION 'M-Pesa receipt belongs to independently observed refund evidence.' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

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
  ELSIF permit.cancelled_at IS NOT NULL OR permit.expired_at IS NOT NULL OR context.authorization_id IS DISTINCT FROM permit.id THEN
    rationale := 'authorization_changed';
  ELSIF NOT context.held_ok THEN
    rationale := 'deposit_changed';
  ELSIF context.source_id IS DISTINCT FROM permit.source_id OR context.source_status <> 'verified' THEN
    rationale := 'source_changed';
  ELSIF NOT context.current_authorization OR NOT EXISTS (
    SELECT 1 FROM public.rent_notice_contact(permit.renter_id,'sms') AS verified WHERE verified.address = phone) THEN
    rationale := 'recipient_changed';
  ELSIF EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events WHERE transaction_id = p_transaction_id)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_returned_attempts AS returned
      WHERE returned.transaction_id = p_transaction_id OR
        (returned.merchant_id = p_merchant_id AND p_wallet_entry_id IN (returned.debit_id,returned.credit_id)))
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

REVOKE ALL ON FUNCTION public.close_returned_lease_deposit_refund_attempt(uuid,uuid,uuid,uuid,text,numeric,text,text,text,
  timestamptz,text,timestamptz,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.close_returned_lease_deposit_refund_attempt(uuid,uuid,uuid,uuid,text,numeric,text,text,text,
  timestamptz,text,timestamptz,timestamptz,timestamptz) TO service_role;
NOTIFY pgrst,'reload schema';
