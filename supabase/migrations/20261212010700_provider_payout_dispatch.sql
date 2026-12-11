-- The withdrawal request already holds the full principal in the provider ledger.
-- This private outbox authorizes at most one PalPluss initiation for that hold.
CREATE TABLE IF NOT EXISTS public.provider_payout_dispatches (
  payout_id uuid PRIMARY KEY REFERENCES public.provider_payouts(id) ON DELETE RESTRICT,
  approved_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  merchant_id uuid NOT NULL,
  channel_id uuid NOT NULL,
  dispatch_key_id uuid NOT NULL,
  read_key_id uuid NOT NULL CHECK (read_key_id <> dispatch_key_id),
  amount numeric(12,2) NOT NULL CHECK (amount BETWEEN 100 AND 150000 AND amount = trunc(amount)),
  recipient_signature bytea NOT NULL CHECK (octet_length(recipient_signature) = 32),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN (
    'queued','sending','pending_approval','submitted','review','paid','returned','blocked','cancelled')),
  queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  started_at timestamptz,
  initiation_token uuid,
  gateway_rejected boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  recheck_requested_at timestamptz,
  claim_token uuid,
  claim_until timestamptz,
  approval_id uuid UNIQUE,
  transaction_id uuid UNIQUE,
  debit_id uuid UNIQUE,
  debit_at timestamptz,
  credit_id uuid UNIQUE,
  credit_at timestamptz,
  paid_at timestamptz,
  returned_at timestamptz,
  receipt text UNIQUE,
  last_finished_token uuid,
  last_finished_outcome text,
  last_finished_provider_id uuid,
  last_finished_proof_hash bytea,
  CHECK ((claim_token IS NULL) = (claim_until IS NULL)),
  CHECK ((started_at IS NULL) = (initiation_token IS NULL)),
  CHECK ((state IN ('queued','cancelled','blocked')) = (started_at IS NULL)),
  CHECK (paid_at IS NULL OR (receipt IS NOT NULL AND debit_id IS NOT NULL AND debit_at IS NOT NULL)),
  CHECK ((state = 'returned') = (returned_at IS NOT NULL)),
  CHECK (state <> 'paid' OR paid_at IS NOT NULL),
  CHECK (state <> 'returned' OR (approval_id IS NOT NULL OR credit_id IS NOT NULL OR gateway_rejected)),
  CHECK (NOT gateway_rejected OR (state = 'returned' AND approval_id IS NULL AND transaction_id IS NULL)),
  CHECK (credit_id IS NULL OR (debit_id IS NOT NULL AND credit_id <> debit_id)),
  CHECK ((credit_id IS NULL) = (credit_at IS NULL)),
  CHECK ((debit_id IS NULL) = (debit_at IS NULL))
);
CREATE INDEX IF NOT EXISTS provider_payout_dispatch_due
  ON public.provider_payout_dispatches (merchant_id,channel_id,dispatch_key_id,read_key_id,next_attempt_at,payout_id)
  WHERE state IN ('queued','sending','pending_approval','submitted','review','paid');
ALTER TABLE public.provider_payout_dispatches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_payout_dispatches FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.provider_payout_canonical_phone(p_phone text)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT CASE WHEN phone COLLATE "C" ~ '^(?:\+?254|0)?[17][0-9]{8}$'
    THEN '254' || right(phone,9) END
  FROM (SELECT regexp_replace(btrim(p_phone),'[[:space:]()-]','','g') AS phone) AS normalized;
$$;

-- The claimant cannot substitute the requested recipient. The current private
-- Auth proof must still authorize the exact saved destination at initiation.
CREATE OR REPLACE FUNCTION public.provider_payout_dispatch_recipient(p_payout_id uuid)
RETURNS TABLE (phone text, signature bytea)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT public.provider_payout_canonical_phone(contact.address),contact.signature
  FROM public.provider_payouts AS payout
  JOIN public.service_providers AS provider ON provider.id = payout.provider_id
  CROSS JOIN LATERAL public.rent_notice_contact(provider.user_id,'sms') AS contact
  WHERE payout.id = p_payout_id AND provider.is_active IS TRUE
    AND coalesce(provider.account_status,'active') = 'active'
    AND payout.payout_method = 'mpesa' AND payout.currency = 'KES'
    AND payout.amount BETWEEN 100 AND 150000 AND payout.amount = trunc(payout.amount)
    AND public.provider_payout_canonical_phone(payout.mpesa_phone) =
      public.provider_payout_canonical_phone(contact.address)
    AND EXISTS (
      SELECT 1 FROM public.provider_wallet_ledger AS hold
      WHERE hold.payout_id = payout.id AND hold.provider_id = payout.provider_id
        AND hold.entry_type = 'debit_payout' AND hold.amount = -payout.amount)
    AND NOT EXISTS (
      SELECT 1 FROM public.provider_wallet_ledger AS released
      WHERE released.payout_id = payout.id AND released.entry_type = 'reversal_payout');
$$;

CREATE OR REPLACE FUNCTION public.provider_payout_dispatch_eligible(p_payout_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.provider_payouts AS payout
    CROSS JOIN LATERAL public.provider_payout_dispatch_recipient(payout.id) AS contact
    WHERE payout.id = p_payout_id AND payout.status = 'pending' AND NOT payout.review_required
      AND payout.approved_at IS NULL AND payout.approved_by IS NULL AND payout.processed_at IS NULL
      AND nullif(btrim(payout.mpesa_receipt_number),'') IS NULL
      AND nullif(btrim(payout.mpesa_conversation_id),'') IS NULL
      AND nullif(btrim(payout.mpesa_originator_id),'') IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.provider_payout_review_evidence AS evidence WHERE evidence.payout_id = payout.id)
      AND NOT EXISTS (SELECT 1 FROM public.provider_payout_dispatches AS job WHERE job.payout_id = payout.id));
$$;

CREATE OR REPLACE FUNCTION public.provider_payout_dispatch_log(p_payout_id uuid,p_actor_id uuid,p_action text,p_state text)
RETURNS void LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
  INSERT INTO public.audit_log(user_id,user_role,action,entity_type,entity_id,details)
  VALUES (p_actor_id,CASE WHEN p_actor_id IS NULL THEN 'system' ELSE 'admin' END,
    'provider_payout_dispatch_' || p_action,'provider_payout',p_payout_id,jsonb_build_object('outcome',p_state));
$$;

CREATE OR REPLACE FUNCTION public.queue_provider_payout_dispatch(
  p_payout_id uuid,p_admin_id uuid,p_expected_updated_at timestamptz,p_merchant_id uuid,p_channel_id uuid,
  p_dispatch_key_id uuid,p_read_key_id uuid
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  payout public.provider_payouts%ROWTYPE;
  owner_id uuid;
  proof bytea;
  empty_id constant uuid := '00000000-0000-0000-0000-000000000000';
BEGIN
  IF p_payout_id IS NULL OR p_expected_updated_at IS NULL
    OR p_merchant_id IS NULL OR p_merchant_id = empty_id
    OR p_channel_id IS NULL OR p_channel_id = empty_id
    OR p_dispatch_key_id IS NULL OR p_dispatch_key_id = empty_id
    OR p_read_key_id IS NULL OR p_read_key_id = empty_id OR p_read_key_id = p_dispatch_key_id
    OR NOT public.rent_notice_actor_active(p_admin_id)
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM 1 FROM public.user_roles WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;

  SELECT provider_id INTO owner_id FROM public.provider_payouts WHERE id = p_payout_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM 1 FROM public.service_providers WHERE id = owner_id FOR NO KEY UPDATE;
  SELECT * INTO payout FROM public.provider_payouts WHERE id = p_payout_id AND provider_id = owner_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF EXISTS (SELECT 1 FROM public.provider_payout_dispatches WHERE payout_id = payout.id AND
    merchant_id = p_merchant_id AND channel_id = p_channel_id AND dispatch_key_id = p_dispatch_key_id
    AND read_key_id = p_read_key_id AND state NOT IN ('blocked','cancelled'))
  THEN RETURN jsonb_build_object('outcome','already_queued'); END IF;
  IF payout.updated_at IS DISTINCT FROM p_expected_updated_at THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  IF NOT public.provider_payout_dispatch_eligible(payout.id) THEN RETURN jsonb_build_object('outcome','not_eligible'); END IF;
  SELECT checked.signature INTO proof FROM public.provider_payout_dispatch_recipient(payout.id) AS checked;
  IF proof IS NULL THEN RETURN jsonb_build_object('outcome','not_eligible'); END IF;

  INSERT INTO public.provider_payout_dispatches(payout_id,approved_by,merchant_id,channel_id,dispatch_key_id,
    read_key_id,amount,recipient_signature)
  VALUES (payout.id,p_admin_id,p_merchant_id,p_channel_id,p_dispatch_key_id,p_read_key_id,payout.amount,proof);
  UPDATE public.provider_payouts SET status = 'processing', approved_by = p_admin_id, approved_at = clock_timestamp()
  WHERE id = payout.id;
  PERFORM public.provider_payout_dispatch_log(payout.id,p_admin_id,'queued','queued');
  RETURN jsonb_build_object('outcome','queued');
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_provider_payout_dispatch(
  p_payout_id uuid,p_admin_id uuid,p_expected_updated_at timestamptz
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  payout public.provider_payouts%ROWTYPE;
  owner_id uuid;
BEGIN
  IF p_expected_updated_at IS NULL OR NOT public.rent_notice_actor_active(p_admin_id)
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM 1 FROM public.user_roles WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT provider_id INTO owner_id FROM public.provider_payouts WHERE id = p_payout_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM 1 FROM public.service_providers WHERE id = owner_id FOR NO KEY UPDATE;
  SELECT * INTO payout FROM public.provider_payouts WHERE id = p_payout_id AND provider_id = owner_id FOR UPDATE;
  IF NOT FOUND OR payout.updated_at IS DISTINCT FROM p_expected_updated_at THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  UPDATE public.provider_payout_dispatches SET state = 'cancelled',claim_token = NULL,claim_until = NULL,
    updated_at = clock_timestamp() WHERE payout_id = payout.id AND state = 'queued' AND started_at IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','stale'); END IF;

  -- Keep the original debit. The existing manual review can inspect this request.
  UPDATE public.provider_payouts SET status = 'pending',approved_by = NULL,approved_at = NULL
  WHERE id = payout.id;
  PERFORM public.provider_payout_dispatch_log(payout.id,p_admin_id,'cancelled','cancelled');
  RETURN jsonb_build_object('outcome','cancelled');
END;
$$;

CREATE OR REPLACE FUNCTION public.get_provider_payout_dispatch(p_payout_id uuid,p_actor_id uuid,p_admin boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'state',job.state,
    'reference',CASE WHEN job.payout_id IS NOT NULL THEN 'PW-' || job.payout_id::text END,
    'last_four',right(public.provider_payout_canonical_phone(payout.mpesa_phone),4),
    'updated_at',payout.updated_at,
    'can_queue',p_admin IS TRUE AND job.payout_id IS NULL AND public.provider_payout_dispatch_eligible(payout.id),
    'can_cancel',p_admin IS TRUE AND job.state IS NOT DISTINCT FROM 'queued' AND job.started_at IS NULL,
    'can_recheck',p_admin IS TRUE AND coalesce(job.state IN ('paid','review')
      AND (job.claim_until IS NULL OR job.claim_until <= statement_timestamp())
      AND NOT coalesce(job.recheck_requested_at > statement_timestamp() - interval '1 day'
        AND job.next_attempt_at <= job.recheck_requested_at,false),false))
    || CASE WHEN p_admin IS TRUE THEN jsonb_build_object('approval_id',job.approval_id) ELSE '{}'::jsonb END
  FROM public.provider_payouts AS payout
  JOIN public.service_providers AS provider ON provider.id = payout.provider_id
  LEFT JOIN public.provider_payout_dispatches AS job ON job.payout_id = payout.id
  WHERE payout.id = p_payout_id AND public.rent_notice_actor_active(p_actor_id)
    AND CASE WHEN p_admin IS TRUE THEN EXISTS (
      SELECT 1 FROM public.user_roles WHERE user_id = p_actor_id AND role = 'admin' AND is_active IS TRUE)
      ELSE provider.user_id = p_actor_id END;
$$;

CREATE OR REPLACE FUNCTION public.get_provider_payout_dispatches(p_payout_ids uuid[],p_actor_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('payout_id',payout.id,'state',job.state,
    'reference','PW-' || job.payout_id::text,'last_four',right(public.provider_payout_canonical_phone(payout.mpesa_phone),4),
    'updated_at',payout.updated_at) ORDER BY payout.requested_at DESC,payout.id),'[]'::jsonb)
  FROM public.provider_payouts AS payout
  JOIN public.service_providers AS provider ON provider.id = payout.provider_id AND provider.user_id = p_actor_id
  JOIN public.provider_payout_dispatches AS job ON job.payout_id = payout.id
  WHERE cardinality(p_payout_ids) BETWEEN 1 AND 50 AND payout.id = ANY(p_payout_ids)
    AND public.rent_notice_actor_active(p_actor_id);
$$;

CREATE OR REPLACE FUNCTION public.request_provider_payout_recheck(p_payout_id uuid,p_admin_id uuid,p_expected_updated_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  version_at timestamptz;
  now_at timestamptz;
BEGIN
  IF p_expected_updated_at IS NULL OR NOT public.rent_notice_actor_active(p_admin_id)
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM 1 FROM public.user_roles WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT updated_at INTO version_at FROM public.provider_payouts WHERE id = p_payout_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF version_at IS DISTINCT FROM p_expected_updated_at THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  now_at := clock_timestamp();
  UPDATE public.provider_payout_dispatches SET next_attempt_at = now_at,recheck_requested_at = now_at,updated_at = now_at
  WHERE payout_id = p_payout_id AND state IN ('paid','review') AND (claim_until IS NULL OR claim_until <= now_at)
    AND NOT coalesce(recheck_requested_at > now_at - interval '1 day' AND next_attempt_at <= recheck_requested_at,false);
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  UPDATE public.provider_payouts SET updated_at = now_at WHERE id = p_payout_id;
  PERFORM public.provider_payout_dispatch_log(p_payout_id,p_admin_id,'recheck_requested','queued');
  RETURN jsonb_build_object('outcome','queued');
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_provider_payout_dispatch(
  p_merchant_id uuid,p_channel_id uuid,p_dispatch_key_id uuid,p_read_key_id uuid,
  p_allow_dispatch boolean DEFAULT false,p_limit integer DEFAULT 2
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  now_at constant timestamptz := clock_timestamp();
  jobs jsonb;
BEGIN
  IF p_merchant_id IS NULL OR p_channel_id IS NULL OR p_dispatch_key_id IS NULL OR p_read_key_id IS NULL
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10
  THEN RAISE EXCEPTION 'Invalid provider payout worker configuration.' USING ERRCODE = '22023'; END IF;
  WITH candidates AS (
    SELECT job.payout_id
    FROM public.provider_payout_dispatches AS job
    WHERE job.merchant_id = p_merchant_id AND job.channel_id = p_channel_id
      AND job.dispatch_key_id = p_dispatch_key_id AND job.read_key_id = p_read_key_id
      AND (job.state IN ('sending','pending_approval','submitted','review')
        OR (job.state = 'paid' AND (job.paid_at > now_at - interval '30 days'
          OR job.recheck_requested_at > now_at - interval '1 day'))
        OR (p_allow_dispatch IS TRUE AND job.state = 'queued'))
      AND job.next_attempt_at <= now_at AND (job.claim_until IS NULL OR job.claim_until <= now_at)
    ORDER BY (job.state = 'paid'),coalesce(job.started_at < now_at - interval '1 day',false),job.next_attempt_at,job.payout_id
    LIMIT p_limit FOR UPDATE OF job SKIP LOCKED
  ), claimed AS (
    UPDATE public.provider_payout_dispatches AS job
    SET claim_token = gen_random_uuid(),claim_until = now_at + interval '5 minutes'
    FROM candidates WHERE job.payout_id = candidates.payout_id RETURNING job.*
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'kind',CASE WHEN job.state = 'queued' THEN 'dispatch'
      WHEN job.approval_id IS NOT NULL AND job.transaction_id IS NULL THEN 'approval' ELSE 'evidence' END,
    'payout_id',job.payout_id,'claim_token',job.claim_token,'reference','PW-' || job.payout_id::text,
    'amount',job.amount,'currency','KES','approval_id',job.approval_id,'transaction_id',job.transaction_id,
    'queued_at',job.queued_at,'started_at',job.started_at) ORDER BY (job.state = 'paid'),
      coalesce(job.started_at < now_at - interval '1 day',false),job.next_attempt_at,job.payout_id),'[]'::jsonb)
  INTO jobs FROM claimed AS job;
  RETURN jsonb_build_object('jobs',jobs);
END;
$$;

CREATE OR REPLACE FUNCTION public.begin_provider_payout_dispatch(
  p_merchant_id uuid,p_channel_id uuid,p_dispatch_key_id uuid,p_read_key_id uuid,p_payout_id uuid,p_claim_token uuid
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  payout public.provider_payouts%ROWTYPE;
  job public.provider_payout_dispatches%ROWTYPE;
  owner_id uuid;
  trusted_phone text;
  trusted_signature bytea;
  now_at timestamptz;
BEGIN
  IF p_claim_token IS NULL THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  SELECT provider_id INTO owner_id FROM public.provider_payouts WHERE id = p_payout_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  PERFORM 1 FROM public.service_providers WHERE id = owner_id FOR NO KEY UPDATE;
  SELECT * INTO payout FROM public.provider_payouts WHERE id = p_payout_id AND provider_id = owner_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  SELECT * INTO job FROM public.provider_payout_dispatches
  WHERE payout_id = payout.id AND merchant_id = p_merchant_id AND channel_id = p_channel_id
    AND dispatch_key_id = p_dispatch_key_id AND read_key_id = p_read_key_id FOR UPDATE;
  now_at := clock_timestamp();
  IF NOT FOUND OR job.state <> 'queued' OR job.started_at IS NOT NULL
    OR job.claim_token IS DISTINCT FROM p_claim_token OR job.claim_until <= now_at
  THEN RETURN jsonb_build_object('outcome','stale'); END IF;

  PERFORM 1 FROM public.user_roles WHERE user_id = job.approved_by AND role = 'admin' AND is_active IS TRUE FOR SHARE;
  IF FOUND THEN
    PERFORM 1 FROM auth.users WHERE id IN (job.approved_by,(SELECT user_id FROM public.service_providers WHERE id = owner_id))
    ORDER BY id FOR SHARE;
  END IF;
  SELECT contact.phone,contact.signature INTO trusted_phone,trusted_signature
  FROM public.provider_payout_dispatch_recipient(payout.id) AS contact;
  IF trusted_phone IS NULL OR trusted_signature IS DISTINCT FROM job.recipient_signature
    OR payout.status <> 'processing' OR payout.amount IS DISTINCT FROM job.amount OR payout.review_required
    OR payout.approved_by IS DISTINCT FROM job.approved_by OR payout.approved_at IS NULL
    OR payout.processed_at IS NOT NULL OR nullif(btrim(payout.mpesa_receipt_number),'') IS NOT NULL
    OR nullif(btrim(payout.mpesa_conversation_id),'') IS NOT NULL
    OR nullif(btrim(payout.mpesa_originator_id),'') IS NOT NULL
    OR NOT public.rent_notice_actor_active(job.approved_by)
    OR NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = job.approved_by AND role = 'admin' AND is_active IS TRUE)
  THEN
    UPDATE public.provider_payout_dispatches SET state = 'blocked',claim_token = NULL,claim_until = NULL,updated_at = now_at
    WHERE payout_id = payout.id;
    UPDATE public.provider_payouts SET status = 'pending',review_required = true,approved_by = NULL,approved_at = NULL
    WHERE id = payout.id;
    PERFORM public.provider_payout_dispatch_log(payout.id,NULL,'updated','blocked');
    RETURN jsonb_build_object('outcome','blocked');
  END IF;

  UPDATE public.provider_payout_dispatches SET state = 'sending',started_at = now_at,initiation_token = p_claim_token,updated_at = now_at,
    claim_until = now_at + interval '5 minutes'
  WHERE payout_id = payout.id RETURNING * INTO job;
  UPDATE public.provider_payouts SET updated_at = now_at WHERE id = payout.id;
  PERFORM public.provider_payout_dispatch_log(payout.id,NULL,'started','sending');
  RETURN jsonb_build_object('outcome','sending','phone',trusted_phone,'reference','PW-' || job.payout_id::text,
    'amount',job.amount,'currency','KES','started_at',job.started_at,'claim_until',job.claim_until);
END;
$$;

-- Share PalPluss transaction, approval, wallet movement and M-Pesa receipt
-- namespaces with booking settlements, rent, utilities, and deposit refunds.
CREATE OR REPLACE FUNCTION public.provider_payout_reserve_proof(p_payout_id uuid,p_merchant_id uuid,
  p_approval_id uuid,p_transaction_id uuid,p_debit_id uuid,p_credit_id uuid,p_receipt text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  movement_id uuid;
BEGIN
  IF p_approval_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_approval_id::text,262121117));
    IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_dispatches WHERE approval_id = p_approval_id)
      OR EXISTS (SELECT 1 FROM public.provider_payout_dispatches WHERE approval_id = p_approval_id AND payout_id <> p_payout_id)
    THEN RETURN false; END IF;
  END IF;
  IF p_transaction_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_transaction_id::text,262121026));
    IF public.lease_deposit_transaction_used(p_transaction_id,NULL)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_payment_attempts WHERE provider_transaction_id = p_transaction_id)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_dispatches WHERE transaction_id = p_transaction_id)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events WHERE transaction_id = p_transaction_id)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_returned_attempts WHERE transaction_id = p_transaction_id)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements WHERE transaction_id = p_transaction_id)
      OR EXISTS (SELECT 1 FROM public.provider_payout_dispatches WHERE transaction_id = p_transaction_id AND payout_id <> p_payout_id)
    THEN RETURN false; END IF;
  END IF;

  FOR movement_id IN SELECT id FROM unnest(ARRAY[p_debit_id,p_credit_id]) AS entries(id) WHERE id IS NOT NULL ORDER BY id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(p_merchant_id::text || ':' || movement_id::text,262121061));
    IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events
        WHERE merchant_id = p_merchant_id AND wallet_entry_id::text = movement_id::text)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_returned_attempts
        WHERE merchant_id = p_merchant_id AND movement_id::text IN (debit_id::text,credit_id::text))
      OR EXISTS (SELECT 1 FROM public.provider_payout_dispatches
        WHERE payout_id <> p_payout_id AND movement_id IN (debit_id,credit_id))
    THEN RETURN false; END IF;
  END LOOP;

  IF p_receipt IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(84322,hashtext(p_receipt));
    IF EXISTS (SELECT 1 FROM public.provider_payout_review_evidence WHERE evidence_reference = p_receipt AND payout_id <> p_payout_id)
      OR EXISTS (SELECT 1 FROM public.provider_payouts
        WHERE id <> p_payout_id AND public.landlord_rent_receipt(mpesa_receipt_number) = p_receipt)
      OR EXISTS (SELECT 1 FROM public.booking_payments WHERE public.landlord_rent_receipt(mpesa_receipt_number) = p_receipt)
      OR EXISTS (SELECT 1 FROM public.payments WHERE public.landlord_rent_receipt(mpesa_receipt) = p_receipt
        OR (payment_method IN ('mpesa','m-pesa') AND public.landlord_rent_receipt(reference_number) = p_receipt))
      OR EXISTS (SELECT 1 FROM public.tenant_rent_receipts WHERE receipt = p_receipt)
      OR EXISTS (SELECT 1 FROM public.utility_payment_receipts WHERE receipt = p_receipt)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_receipts WHERE receipt = p_receipt)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events WHERE receipt = p_receipt)
      OR EXISTS (SELECT 1 FROM public.provider_payout_dispatches WHERE receipt = p_receipt AND payout_id <> p_payout_id)
    THEN RETURN false; END IF;
  END IF;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_provider_payout_dispatch(
  p_merchant_id uuid,p_channel_id uuid,p_dispatch_key_id uuid,p_read_key_id uuid,p_payout_id uuid,p_claim_token uuid,
  p_outcome text,p_provider_id uuid DEFAULT NULL,p_proof jsonb DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  payout public.provider_payouts%ROWTYPE;
  job public.provider_payout_dispatches%ROWTYPE;
  owner_id uuid;
  provider_user uuid;
  available_balance numeric(12,2);
  now_at timestamptz;
  next_state text;
  new_approval uuid;
  new_transaction uuid;
  proof_debit uuid;
  proof_credit uuid;
  proof_created_at timestamptz;
  proof_occurred_at timestamptz;
  proof_debit_at timestamptz;
  proof_credit_at timestamptz;
  proof_receipt text;
  definitive_gateway_rejection boolean := false;
  proof_hash constant bytea := sha256(convert_to(p_proof::text,'UTF8'));
BEGIN
  IF p_claim_token IS NULL OR p_outcome IS NULL OR p_outcome NOT IN (
    'pending_approval','submitted','deferred','review','completed','returned','not_sent')
    OR (p_provider_id IS NOT NULL) <> (p_outcome IN ('pending_approval','submitted'))
    OR (p_proof IS NOT NULL) <> (p_outcome IN ('completed','returned','not_sent'))
    OR (p_proof IS NOT NULL AND (jsonb_typeof(p_proof) <> 'object' OR octet_length(p_proof::text) > 4096))
  THEN RETURN jsonb_build_object('outcome','invalid'); END IF;

  -- Reserve evidence before the provider lock. Manual provider review also
  -- locks the receipt first, so concurrent updates use one lock order.
  IF p_outcome IN ('completed','returned') THEN
    BEGIN
      new_transaction := (p_proof->>'transaction_id')::uuid;
      proof_debit := (p_proof->>'debit_id')::uuid;
      proof_credit := (p_proof->>'credit_id')::uuid;
      proof_created_at := (p_proof->>'created_at')::timestamptz;
      proof_occurred_at := (p_proof->>'occurred_at')::timestamptz;
      proof_debit_at := (p_proof->>'debit_at')::timestamptz;
      proof_credit_at := (p_proof->>'credit_at')::timestamptz;
      proof_receipt := p_proof->>'receipt';
    EXCEPTION WHEN data_exception THEN RETURN jsonb_build_object('outcome','evidence_mismatch'); END;
    IF NOT public.provider_payout_reserve_proof(p_payout_id,p_merchant_id,NULL,new_transaction,proof_debit,proof_credit,
      public.landlord_rent_receipt(proof_receipt))
    THEN RETURN jsonb_build_object('outcome','conflict'); END IF;
  ELSIF p_outcome = 'pending_approval' THEN
    IF NOT public.provider_payout_reserve_proof(p_payout_id,p_merchant_id,p_provider_id,NULL,NULL,NULL,NULL)
    THEN RETURN jsonb_build_object('outcome','conflict'); END IF;
  ELSIF p_outcome = 'submitted' THEN
    IF NOT public.provider_payout_reserve_proof(p_payout_id,p_merchant_id,NULL,p_provider_id,NULL,NULL,NULL)
    THEN RETURN jsonb_build_object('outcome','conflict'); END IF;
  END IF;

  SELECT provider_id INTO owner_id FROM public.provider_payouts WHERE id = p_payout_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  SELECT user_id INTO provider_user FROM public.service_providers WHERE id = owner_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  SELECT * INTO payout FROM public.provider_payouts WHERE id = p_payout_id AND provider_id = owner_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  SELECT * INTO job FROM public.provider_payout_dispatches WHERE payout_id = payout.id AND merchant_id = p_merchant_id
    AND channel_id = p_channel_id AND dispatch_key_id = p_dispatch_key_id AND read_key_id = p_read_key_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  IF job.last_finished_token = p_claim_token AND job.last_finished_outcome = p_outcome
    AND job.last_finished_provider_id IS NOT DISTINCT FROM p_provider_id
    AND job.last_finished_proof_hash IS NOT DISTINCT FROM proof_hash
  THEN RETURN jsonb_build_object('outcome','duplicate','state',job.state); END IF;
  now_at := clock_timestamp();
  IF job.claim_token IS DISTINCT FROM p_claim_token OR job.claim_until <= now_at
    OR job.state IN ('blocked','cancelled','returned')
  THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  IF job.started_at IS NULL AND NOT (job.state = 'queued' AND p_outcome IN ('deferred','review')) THEN
    RETURN jsonb_build_object('outcome','invalid');
  END IF;

  next_state := job.state;
  new_approval := job.approval_id;
  new_transaction := coalesce(new_transaction,job.transaction_id);
  CASE p_outcome
    WHEN 'pending_approval' THEN
      IF job.transaction_id IS NOT NULL OR job.paid_at IS NOT NULL
        OR (job.approval_id IS NULL AND job.state <> 'sending')
        OR (job.approval_id IS NOT NULL AND job.approval_id <> p_provider_id)
      THEN RETURN jsonb_build_object('outcome','conflict'); END IF;
      new_approval := p_provider_id;
      next_state := 'pending_approval';

    WHEN 'submitted' THEN
      IF job.paid_at IS NOT NULL OR (job.transaction_id IS NULL AND job.state <> 'sending' AND job.approval_id IS NULL)
        OR (job.transaction_id IS NOT NULL AND job.transaction_id <> p_provider_id)
      THEN RETURN jsonb_build_object('outcome','conflict'); END IF;
      new_transaction := p_provider_id;
      next_state := 'submitted';

    WHEN 'not_sent' THEN
      IF job.transaction_id IS NOT NULL OR job.paid_at IS NOT NULL OR payout.status <> 'processing' OR payout.processed_at IS NOT NULL
        OR p_proof->>'merchant_id' IS DISTINCT FROM job.merchant_id::text
        OR p_proof->'amount' IS DISTINCT FROM to_jsonb(job.amount)
      THEN RETURN jsonb_build_object('outcome','evidence_mismatch'); END IF;
      IF p_proof->>'source' = 'gateway_rejection' THEN
        IF job.state <> 'sending' OR job.approval_id IS NOT NULL OR job.initiation_token IS DISTINCT FROM p_claim_token
          OR p_proof->>'channel_id' IS DISTINCT FROM job.channel_id::text
          OR p_proof->>'reference' IS DISTINCT FROM ('PW-' || job.payout_id::text)
          OR NOT coalesce(
            (p_proof->'status' = '400'::jsonb AND p_proof->>'code' = 'INVALID_PHONE')
            OR (p_proof->'status' = '402'::jsonb AND p_proof->>'code' = 'INSUFFICIENT_SERVICE_BALANCE')
            OR (p_proof->'status' = '403'::jsonb AND p_proof->>'code' = 'KYC_NOT_VERIFIED'),false)
        THEN RETURN jsonb_build_object('outcome','evidence_mismatch'); END IF;
        definitive_gateway_rejection := true;
      ELSIF p_proof ? 'source' OR job.approval_id IS NULL OR p_proof->>'approval_id' IS DISTINCT FROM job.approval_id::text
        OR p_proof->>'action' IS DISTINCT FROM 'PAYOUT' OR coalesce(p_proof->>'status','') NOT IN ('REJECTED','EXPIRED')
        OR p_proof->'executed_at' IS DISTINCT FROM 'null'::jsonb OR p_proof->'result' IS DISTINCT FROM 'null'::jsonb
      THEN RETURN jsonb_build_object('outcome','evidence_mismatch'); END IF;
      next_state := 'returned';

    WHEN 'completed','returned' THEN
      IF p_proof->>'merchant_id' IS DISTINCT FROM job.merchant_id::text
        OR p_proof->>'reference' IS DISTINCT FROM ('PW-' || job.payout_id::text)
        OR p_proof->>'phone' IS DISTINCT FROM public.provider_payout_canonical_phone(payout.mpesa_phone)
        OR p_proof->'amount' IS DISTINCT FROM to_jsonb(job.amount)
        OR p_proof->>'currency' IS DISTINCT FROM 'KES'
        OR p_proof->>'transaction_id' IS NULL OR (job.transaction_id IS NOT NULL AND new_transaction <> job.transaction_id)
        OR proof_debit IS NULL OR (job.debit_id IS NOT NULL AND (proof_debit <> job.debit_id
          OR proof_debit_at IS DISTINCT FROM job.debit_at))
        OR proof_created_at IS NULL OR proof_occurred_at IS NULL OR proof_debit_at IS NULL
        OR NOT isfinite(proof_created_at) OR NOT isfinite(proof_occurred_at) OR NOT isfinite(proof_debit_at)
        OR proof_created_at < job.started_at OR proof_occurred_at < proof_created_at OR proof_debit_at < proof_created_at
        OR greatest(proof_occurred_at,proof_debit_at) > now_at + interval '30 seconds'
      THEN RETURN jsonb_build_object('outcome','evidence_mismatch'); END IF;

      IF p_outcome = 'completed' THEN
        IF p_proof->>'status' IS DISTINCT FROM 'SUCCESS' OR proof_receipt IS NULL
          OR public.landlord_rent_receipt(proof_receipt) IS DISTINCT FROM proof_receipt
          OR proof_receipt COLLATE "C" ~ '[0-9]{9}' OR proof_credit IS NOT NULL OR proof_credit_at IS NOT NULL
          OR (job.receipt IS NOT NULL AND proof_receipt <> job.receipt)
        THEN RETURN jsonb_build_object('outcome','evidence_mismatch'); END IF;
        next_state := 'paid';
      ELSE
        IF coalesce(p_proof->>'status','') NOT IN ('REVERSED','FAILED','TIMEOUT')
          OR NOT (p_proof ? 'receipt')
          OR (proof_receipt IS NOT NULL AND (p_proof->>'status' <> 'REVERSED'
            OR public.landlord_rent_receipt(proof_receipt) IS DISTINCT FROM proof_receipt
            OR proof_receipt COLLATE "C" ~ '[0-9]{9}' OR (job.receipt IS NOT NULL AND proof_receipt <> job.receipt)))
          OR proof_credit IS NULL OR proof_credit = proof_debit OR proof_credit_at IS NULL OR NOT isfinite(proof_credit_at)
          OR proof_credit_at < proof_debit_at OR proof_credit_at > now_at + interval '30 seconds'
        THEN RETURN jsonb_build_object('outcome','evidence_mismatch'); END IF;
        next_state := 'returned';
      END IF;

    WHEN 'review' THEN
      IF job.state = 'queued' THEN next_state := 'blocked';
      ELSIF job.state <> 'paid' THEN next_state := 'review'; END IF;

    WHEN 'deferred' THEN
      IF job.state = 'sending' THEN next_state := 'review'; END IF;
  END CASE;

  IF next_state IN ('pending_approval','submitted') AND job.started_at <= now_at - interval '1 hour'
  THEN next_state := 'review'; END IF;

  IF next_state IN ('paid','returned') AND (next_state <> job.state OR p_outcome = 'completed') AND
    (payout.amount <> job.amount OR payout.currency <> 'KES'
      OR payout.status NOT IN ('processing','completed')
      OR NOT EXISTS (SELECT 1 FROM public.provider_wallet_ledger WHERE provider_id = payout.provider_id
        AND payout_id = payout.id AND entry_type = 'debit_payout' AND amount = -job.amount)
      OR EXISTS (SELECT 1 FROM public.provider_wallet_ledger WHERE payout_id = payout.id AND entry_type = 'reversal_payout'))
  THEN RETURN jsonb_build_object('outcome','conflict'); END IF;

  UPDATE public.provider_payout_dispatches SET state = next_state,approval_id = new_approval,transaction_id = new_transaction,
    gateway_rejected = definitive_gateway_rejection,
    debit_id = coalesce(proof_debit,job.debit_id),debit_at = coalesce(proof_debit_at,job.debit_at),
    credit_id = coalesce(proof_credit,job.credit_id),credit_at = coalesce(proof_credit_at,job.credit_at),
    receipt = coalesce(proof_receipt,job.receipt),
    paid_at = CASE WHEN next_state = 'paid' THEN coalesce(job.paid_at,now_at) ELSE job.paid_at END,
    returned_at = CASE WHEN next_state = 'returned' THEN now_at END,
    next_attempt_at = now_at + CASE
      WHEN next_state = 'paid' OR job.started_at <= now_at - interval '1 day' THEN interval '1 day'
      WHEN job.started_at <= now_at - interval '1 hour' THEN interval '1 hour'
      WHEN next_state = 'review' THEN interval '15 minutes' ELSE interval '2 minutes' END,
    recheck_requested_at = CASE WHEN p_outcome = 'completed' THEN NULL ELSE job.recheck_requested_at END,
    claim_token = NULL,claim_until = NULL,updated_at = now_at,last_finished_token = p_claim_token,
    last_finished_outcome = p_outcome,last_finished_provider_id = p_provider_id,last_finished_proof_hash = proof_hash
  WHERE payout_id = payout.id;

  IF next_state = 'paid' AND job.state <> 'paid' THEN
    INSERT INTO public.provider_payout_review_evidence(evidence_reference,payout_id,action)
    VALUES (proof_receipt,payout.id,'record_paid');
    UPDATE public.provider_payouts SET status = 'completed',mpesa_receipt_number = proof_receipt,processed_at = now_at,
      failure_reason = NULL,review_required = false,reviewed_at = now_at WHERE id = payout.id;
  ELSIF next_state = 'returned' THEN
    IF job.receipt IS NULL AND proof_receipt IS NOT NULL THEN
      INSERT INTO public.provider_payout_review_evidence(evidence_reference,payout_id,action)
      VALUES (proof_receipt,payout.id,'record_paid');
    END IF;
    UPDATE public.service_providers SET wallet_balance = wallet_balance + job.amount WHERE id = payout.provider_id
      RETURNING wallet_balance INTO STRICT available_balance;
    INSERT INTO public.provider_wallet_ledger(provider_id,entry_type,amount,balance_after,payout_id,note)
    VALUES (payout.provider_id,'reversal_payout',job.amount,available_balance,payout.id,
      CASE WHEN definitive_gateway_rejection THEN 'PalPluss rejected the transfer before it was sent.'
        WHEN p_outcome = 'not_sent' THEN 'The payout approval ended before the transfer was sent.'
        ELSE 'PalPluss confirmed the payout funds were returned.' END);
    UPDATE public.provider_payouts SET status = 'failed',processed_at = now_at,
      mpesa_receipt_number = coalesce(payout.mpesa_receipt_number,proof_receipt),
      failure_reason = 'The payout funds were returned to your MitaSafi balance.',review_required = false,reviewed_at = now_at
    WHERE id = payout.id;
  ELSIF next_state = 'blocked' THEN
    UPDATE public.provider_payouts SET status = 'pending',review_required = true,approved_by = NULL,approved_at = NULL
    WHERE id = payout.id;
  ELSIF (next_state = 'review' OR p_outcome = 'review') AND NOT payout.review_required THEN
    UPDATE public.provider_payouts SET review_required = true,reviewed_at = NULL WHERE id = payout.id;
  ELSIF p_outcome = 'completed' AND payout.review_required THEN
    UPDATE public.provider_payouts SET review_required = false,reviewed_at = now_at WHERE id = payout.id;
  ELSIF next_state <> job.state THEN
    UPDATE public.provider_payouts SET updated_at = now_at WHERE id = payout.id;
  END IF;

  IF next_state <> job.state THEN
    PERFORM public.provider_payout_dispatch_log(payout.id,NULL,'updated',next_state);
    IF next_state IN ('paid','returned') THEN
      PERFORM 1 FROM public.profiles WHERE id = provider_user FOR SHARE;
      IF public.rent_notice_actor_active(provider_user) THEN
        INSERT INTO public.notifications(user_id,user_role,type,title,message,provider_id,action_url,in_app,email,sms,metadata)
        VALUES (provider_user,'provider','system',
          CASE WHEN next_state = 'paid' THEN 'M-Pesa payout confirmed' ELSE 'Payout funds returned' END,
          CASE WHEN next_state = 'paid' THEN 'Your payout was confirmed. The receipt is in your payout activity.'
            ELSE 'The payout funds are back in your available balance.' END,
          payout.provider_id,'/dashboard/provider/earnings?type=payout#activity',true,false,false,
          jsonb_build_object('event','provider_payout_reviewed','payout_id',payout.id));
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('outcome','finished','state',next_state);
END;
$$;

-- Manual review still owns unstarted manual requests. Once a dispatch is
-- authorized, only its proven state may change the monetary payout fields.
CREATE OR REPLACE FUNCTION public.guard_provider_payout_dispatch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  job public.provider_payout_dispatches%ROWTYPE;
BEGIN
  SELECT * INTO job FROM public.provider_payout_dispatches WHERE payout_id = OLD.id;
  IF NOT FOUND OR (job.state IN ('blocked','cancelled') AND job.started_at IS NULL) THEN RETURN NEW; END IF;
  IF ROW(NEW.id,NEW.provider_id,NEW.amount,NEW.currency,NEW.payout_method,NEW.mpesa_phone,NEW.requested_at,
      NEW.bank_name,NEW.bank_account,NEW.mpesa_conversation_id,NEW.mpesa_originator_id)
    IS DISTINCT FROM ROW(OLD.id,OLD.provider_id,OLD.amount,OLD.currency,OLD.payout_method,OLD.mpesa_phone,OLD.requested_at,
      OLD.bank_name,OLD.bank_account,OLD.mpesa_conversation_id,OLD.mpesa_originator_id)
  THEN RAISE EXCEPTION 'The automated payout holds these request details.' USING ERRCODE = '55000'; END IF;

  IF ROW(NEW.status,NEW.approved_by,NEW.approved_at,NEW.processed_at,NEW.failure_reason,NEW.mpesa_receipt_number)
    IS DISTINCT FROM ROW(OLD.status,OLD.approved_by,OLD.approved_at,OLD.processed_at,OLD.failure_reason,OLD.mpesa_receipt_number)
  THEN
    IF NOT (
      (job.state = 'queued' AND OLD.status = 'pending' AND NEW.status = 'processing' AND NEW.approved_by = job.approved_by
        AND NEW.approved_at IS NOT NULL AND NEW.processed_at IS NULL AND NEW.mpesa_receipt_number IS NULL)
      OR (job.state = 'paid' AND OLD.status = 'processing' AND NEW.status = 'completed'
        AND NEW.mpesa_receipt_number = job.receipt AND NEW.processed_at IS NOT NULL)
      OR (job.state = 'returned' AND OLD.status IN ('processing','completed') AND NEW.status = 'failed'
        AND NEW.mpesa_receipt_number IS NOT DISTINCT FROM coalesce(OLD.mpesa_receipt_number,job.receipt)
        AND NEW.processed_at IS NOT NULL)
    ) THEN RAISE EXCEPTION 'This payout requires verified PalPluss evidence.' USING ERRCODE = '55000'; END IF;
  END IF;
  IF job.state = 'review' AND OLD.review_required AND NOT NEW.review_required THEN
    RAISE EXCEPTION 'This payout still requires verified PalPluss evidence.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_automated_provider_payout ON public.provider_payouts;
CREATE TRIGGER guard_automated_provider_payout BEFORE UPDATE ON public.provider_payouts
FOR EACH ROW EXECUTE FUNCTION public.guard_provider_payout_dispatch();

CREATE OR REPLACE FUNCTION public.guard_foreign_provider_payout_proof()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  proof_row jsonb := to_jsonb(NEW);
  old_row jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  proof_id text;
  field_name text;
  proof_receipt text;
  merchant text;
BEGIN
  FOREACH field_name IN ARRAY TG_ARGV LOOP
    proof_id := proof_row->>field_name;
    IF proof_id IS NULL OR (proof_id IS NOT DISTINCT FROM old_row->>field_name
      AND (field_name <> 'reference_number' OR proof_row->>'payment_method' IS NOT DISTINCT FROM old_row->>'payment_method'))
    THEN CONTINUE; END IF;
    CASE field_name
      WHEN 'approval_id' THEN
        PERFORM pg_advisory_xact_lock(hashtextextended(proof_id,262121117));
        IF EXISTS (SELECT 1 FROM public.provider_payout_dispatches WHERE approval_id = proof_id::uuid)
        THEN RAISE EXCEPTION 'Approval is reserved for a provider payout.' USING ERRCODE = '23505'; END IF;

      WHEN 'transaction_id','palpluss_transaction_id','provider_transaction_id' THEN
        PERFORM pg_advisory_xact_lock(hashtextextended(proof_id,262121026));
        IF EXISTS (SELECT 1 FROM public.provider_payout_dispatches WHERE transaction_id = proof_id::uuid)
        THEN RAISE EXCEPTION 'Transaction is reserved for a provider payout.' USING ERRCODE = '23505'; END IF;

      WHEN 'wallet_entry_id','debit_id','credit_id' THEN
        -- Historic deposit evidence also accepts non-UUID wallet event IDs.
        IF proof_id COLLATE "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN CONTINUE; END IF;
        merchant := proof_row->>'merchant_id';
        PERFORM pg_advisory_xact_lock(hashtextextended(merchant || ':' || proof_id,262121061));
        IF EXISTS (SELECT 1 FROM public.provider_payout_dispatches WHERE merchant_id = merchant::uuid
          AND proof_id::uuid IN (debit_id,credit_id))
        THEN RAISE EXCEPTION 'Wallet movement is reserved for a provider payout.' USING ERRCODE = '23505'; END IF;

      ELSE
        IF field_name = 'reference_number' AND proof_row->>'payment_method' <> 'mpesa' THEN CONTINUE; END IF;
        proof_receipt := public.landlord_rent_receipt(proof_id);
        IF proof_receipt IS NULL THEN CONTINUE; END IF;
        PERFORM pg_advisory_xact_lock(84322,hashtext(proof_receipt));
        IF EXISTS (SELECT 1 FROM public.provider_payout_dispatches WHERE receipt = proof_receipt)
        THEN RAISE EXCEPTION 'M-Pesa receipt is reserved for a provider payout.' USING ERRCODE = '23505'; END IF;
    END CASE;
  END LOOP;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  target record;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('booking_payments',ARRAY['palpluss_transaction_id']),
    ('tenant_rent_payment_attempts',ARRAY['provider_transaction_id']),
    ('utility_payment_attempts',ARRAY['provider_transaction_id']),
    ('lease_deposit_payment_attempts',ARRAY['provider_transaction_id']),
    ('lease_deposit_refund_dispatches',ARRAY['transaction_id','approval_id']),
    ('lease_deposit_refund_evidence_events',ARRAY['transaction_id','wallet_entry_id','receipt']),
    ('lease_deposit_refund_returned_attempts',ARRAY['transaction_id','debit_id','credit_id']),
    ('lease_deposit_refund_settlements',ARRAY['transaction_id']),
    ('payments',ARRAY['mpesa_receipt','reference_number']),
    ('tenant_rent_receipts',ARRAY['receipt']),
    ('utility_payment_receipts',ARRAY['receipt']),
    ('lease_deposit_receipts',ARRAY['receipt'])
  ) AS configured(table_name,fields) LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS guard_foreign_provider_payout_proof ON public.%I',target.table_name);
    EXECUTE format('CREATE TRIGGER guard_foreign_provider_payout_proof BEFORE INSERT OR UPDATE ON public.%I
      FOR EACH ROW EXECUTE FUNCTION public.guard_foreign_provider_payout_proof(%s)',target.table_name,
      (SELECT string_agg(quote_literal(field),',') FROM unnest(target.fields) AS fields(field)));
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.provider_payout_canonical_phone(text),public.provider_payout_dispatch_recipient(uuid),
  public.provider_payout_dispatch_eligible(uuid),public.provider_payout_dispatch_log(uuid,uuid,text,text),
  public.provider_payout_reserve_proof(uuid,uuid,uuid,uuid,uuid,uuid,text),public.guard_provider_payout_dispatch(),
  public.guard_foreign_provider_payout_proof(),
  public.queue_provider_payout_dispatch(uuid,uuid,timestamptz,uuid,uuid,uuid,uuid),
  public.cancel_provider_payout_dispatch(uuid,uuid,timestamptz),public.request_provider_payout_recheck(uuid,uuid,timestamptz),
  public.get_provider_payout_dispatch(uuid,uuid,boolean),public.get_provider_payout_dispatches(uuid[],uuid),
  public.claim_provider_payout_dispatch(uuid,uuid,uuid,uuid,boolean,integer),
  public.begin_provider_payout_dispatch(uuid,uuid,uuid,uuid,uuid,uuid),
  public.finish_provider_payout_dispatch(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION
  public.queue_provider_payout_dispatch(uuid,uuid,timestamptz,uuid,uuid,uuid,uuid),
  public.cancel_provider_payout_dispatch(uuid,uuid,timestamptz),public.request_provider_payout_recheck(uuid,uuid,timestamptz),
  public.get_provider_payout_dispatch(uuid,uuid,boolean),public.get_provider_payout_dispatches(uuid[],uuid),
  public.claim_provider_payout_dispatch(uuid,uuid,uuid,uuid,boolean,integer),
  public.begin_provider_payout_dispatch(uuid,uuid,uuid,uuid,uuid,uuid),
  public.finish_provider_payout_dispatch(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
