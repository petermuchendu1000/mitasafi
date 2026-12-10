-- Scheduling records only when an existing merchant payout was checked.
-- They contain neither credentials nor the payee's phone or wallet data.
CREATE TABLE IF NOT EXISTS public.lease_deposit_refund_checks (
  authorization_id uuid PRIMARY KEY REFERENCES public.lease_deposit_refund_authorizations(id) ON DELETE RESTRICT,
  next_check_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(next_check_at)),
  claim_token uuid UNIQUE,
  claim_until timestamptz CHECK (isfinite(claim_until)),
  last_checked_at timestamptz CHECK (isfinite(last_checked_at)),
  last_outcome text CHECK (last_outcome IN ('not_found','pending','reconciled','review','unavailable')),
  unresolved_observation text CHECK (unresolved_observation IN ('pending','review')),
  consecutive_unavailable integer NOT NULL DEFAULT 0 CHECK (consecutive_unavailable BETWEEN 0 AND 3),
  CHECK ((claim_token IS NULL) = (claim_until IS NULL)),
  CHECK ((last_checked_at IS NULL) = (last_outcome IS NULL))
);
CREATE INDEX IF NOT EXISTS lease_deposit_refund_checks_due ON public.lease_deposit_refund_checks(next_check_at,authorization_id);
CREATE INDEX IF NOT EXISTS lease_deposit_refund_authorization_sender_recent
  ON public.lease_deposit_refund_authorizations(source_id,authorized_at DESC,id);
CREATE INDEX IF NOT EXISTS lease_deposit_refund_settlements_recent
  ON public.lease_deposit_refund_settlements(occurred_at DESC,authorization_id);
ALTER TABLE public.lease_deposit_refund_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_deposit_refund_checks FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_check_scope(p_source_id uuid,p_now timestamptz)
RETURNS TABLE (authorization_id uuid,statement_id uuid,authorized_at timestamptz,amount numeric,
  original_receipt text,transaction_id uuid,observed_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH eligible AS (
    SELECT permit.id AS authorization_id,permit.statement_id,permit.authorized_at,permit.amount,
      NULL::text AS original_receipt,NULL::uuid AS transaction_id,NULL::timestamptz AS observed_at
    FROM public.lease_deposit_refund_authorizations AS permit
    WHERE permit.source_id = p_source_id AND permit.cancelled_at IS NULL AND permit.authorized_at <= p_now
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

CREATE OR REPLACE FUNCTION public.claim_lease_deposit_refund_checks(p_merchant_id uuid,p_limit integer DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  now_at timestamptz;
  sender uuid;
  capacity integer;
  result jsonb;
BEGIN
  IF p_merchant_id IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 25
  THEN RAISE EXCEPTION 'Choose a merchant and 1 to 25 refund checks.' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_merchant_id::text,262121063));
  now_at := clock_timestamp();
  SELECT source.id INTO sender FROM public.lease_deposit_refund_sources AS source
  WHERE source.merchant_id = p_merchant_id AND source.status = 'active' AND source.verified_at <= now_at
    AND public.lease_deposit_refund_landlord_eligible(source.landlord_id) FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('checks','[]'::jsonb); END IF;

  SELECT greatest(0,25-count(*))::int INTO capacity FROM public.lease_deposit_refund_checks AS job
  JOIN public.lease_deposit_refund_authorizations AS permit ON permit.id = job.authorization_id
  WHERE permit.source_id = sender AND job.claim_until > now_at;
  capacity := least(p_limit,capacity);
  IF capacity = 0 THEN RETURN jsonb_build_object('checks','[]'::jsonb); END IF;

  INSERT INTO public.lease_deposit_refund_checks(authorization_id,next_check_at)
  SELECT scope.authorization_id,now_at FROM public.lease_deposit_refund_check_scope(sender,now_at) AS scope
  WHERE NOT EXISTS (SELECT 1 FROM public.lease_deposit_refund_checks AS job WHERE job.authorization_id = scope.authorization_id)
  ORDER BY coalesce(scope.observed_at,scope.authorized_at),scope.authorization_id LIMIT capacity
  ON CONFLICT (authorization_id) DO NOTHING;

  WITH eligible AS MATERIALIZED (
    SELECT scope.* FROM public.lease_deposit_refund_check_scope(sender,now_at) AS scope
  ), candidate AS MATERIALIZED (
    SELECT job.authorization_id FROM public.lease_deposit_refund_checks AS job
    JOIN eligible ON eligible.authorization_id = job.authorization_id
    WHERE job.next_check_at <= now_at AND (job.claim_until IS NULL OR job.claim_until <= now_at)
    ORDER BY job.next_check_at,job.authorization_id LIMIT capacity FOR UPDATE OF job SKIP LOCKED
  ), claimed AS (
    UPDATE public.lease_deposit_refund_checks AS job
    SET claim_token = gen_random_uuid(),claim_until = now_at + interval '5 minutes'
    FROM candidate WHERE job.authorization_id = candidate.authorization_id RETURNING job.*
  )
  SELECT jsonb_build_object('checks',coalesce(jsonb_agg(jsonb_build_object('authorization_id',eligible.authorization_id,
    'statement_id',eligible.statement_id,'claim_token',claimed.claim_token,'authorized_at',eligible.authorized_at,
    'amount',eligible.amount,'reference',public.lease_deposit_refund_reference(eligible.authorization_id),
    'original_receipt',eligible.original_receipt,'transaction_id',eligible.transaction_id)
    ORDER BY claimed.next_check_at,eligible.authorization_id),'[]'::jsonb))
  INTO result FROM claimed JOIN eligible USING (authorization_id);
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_lease_deposit_refund_check(
  p_merchant_id uuid,p_authorization_id uuid,p_claim_token uuid,p_outcome text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  permit public.lease_deposit_refund_authorizations%ROWTYPE;
  job public.lease_deposit_refund_checks%ROWTYPE;
  observation text := p_outcome;
  now_at timestamptz;
  failures integer;
  delay interval;
  has_payment boolean;
  has_review boolean;
BEGIN
  IF p_merchant_id IS NULL OR p_authorization_id IS NULL OR p_claim_token IS NULL
    OR p_outcome IS NULL OR p_outcome NOT IN ('not_found','pending','reconciled','review','unavailable')
  THEN RETURN jsonb_build_object('outcome','invalid'); END IF;
  SELECT saved.* INTO permit FROM public.lease_deposit_refund_authorizations AS saved
  JOIN public.lease_deposit_refund_sources AS source ON source.id = saved.source_id AND source.merchant_id = p_merchant_id
  WHERE saved.id = p_authorization_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  -- Serialize the terminal status from this worker with an owner's cancellation.
  PERFORM 1 FROM public.leases WHERE id = permit.lease_id FOR UPDATE;
  now_at := clock_timestamp();
  SELECT * INTO job FROM public.lease_deposit_refund_checks
  WHERE authorization_id = permit.id AND claim_token = p_claim_token AND claim_until > now_at FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  SELECT EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements WHERE authorization_id = permit.id),
    EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events
      WHERE statement_id = permit.statement_id AND decision = 'review')
  INTO has_payment,has_review;
  IF observation = 'reconciled' THEN
    IF has_review THEN observation := 'review';
    ELSIF NOT has_payment THEN RETURN jsonb_build_object('outcome','invalid'); END IF;
  END IF;

  failures := CASE WHEN observation = 'unavailable' THEN least(job.consecutive_unavailable + 1,3) ELSE 0 END;
  delay := CASE
    WHEN observation = 'unavailable' THEN CASE failures WHEN 1 THEN interval '15 minutes'
      WHEN 2 THEN interval '1 hour' ELSE interval '6 hours' END
    WHEN has_payment THEN interval '1 day'
    WHEN observation = 'pending' THEN interval '5 minutes'
    WHEN observation = 'review' THEN interval '1 hour'
    WHEN permit.authorized_at > now_at - interval '1 day' THEN interval '15 minutes'
    WHEN permit.authorized_at > now_at - interval '7 days' THEN interval '2 hours'
    ELSE interval '12 hours' END;
  UPDATE public.lease_deposit_refund_checks SET claim_token = NULL,claim_until = NULL,last_checked_at = now_at,
    last_outcome = observation,next_check_at = now_at + delay,consecutive_unavailable = failures,
    unresolved_observation = CASE WHEN has_payment THEN NULL
      WHEN observation = 'review' OR job.unresolved_observation = 'review' THEN 'review'
      WHEN observation = 'pending' THEN 'pending' ELSE job.unresolved_observation END
  WHERE authorization_id = permit.id RETURNING * INTO job;
  RETURN jsonb_build_object('outcome','finished','provider_observation',coalesce(job.unresolved_observation,job.last_outcome));
END;
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_check_blocks_cancellation(p_authorization_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.lease_deposit_refund_checks WHERE authorization_id = p_authorization_id
    AND (unresolved_observation IS NOT NULL OR claim_until > statement_timestamp()));
$$;

CREATE OR REPLACE FUNCTION public.get_lease_deposit_refund_monitoring(p_actor_id uuid,p_side text,p_statement_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  readiness jsonb;
BEGIN
  readiness := public.get_lease_deposit_refund_readiness(p_actor_id,p_side,p_statement_id);
  IF readiness IS NULL THEN RETURN NULL; END IF;
  RETURN (SELECT jsonb_build_object('last_checked_at',job.last_checked_at,
    'provider_observation',coalesce(job.unresolved_observation,job.last_outcome))
    FROM public.lease_deposit_refund_checks AS job
    WHERE job.authorization_id = (readiness->>'authorization_id')::uuid AND job.last_checked_at IS NOT NULL);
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
  IF public.lease_deposit_refund_check_blocks_cancellation(saved.id)
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  UPDATE public.lease_deposit_refund_authorizations SET cancelled_at = clock_timestamp()
  WHERE id = saved.id AND cancelled_at IS NULL;
  RETURN jsonb_build_object('outcome','cancelled','id',saved.id);
END;
$$;

REVOKE ALL ON FUNCTION public.lease_deposit_refund_check_scope(uuid,timestamptz),
  public.lease_deposit_refund_check_blocks_cancellation(uuid),
  public.claim_lease_deposit_refund_checks(uuid,integer),public.finish_lease_deposit_refund_check(uuid,uuid,uuid,text),
  public.get_lease_deposit_refund_monitoring(uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_lease_deposit_refund_checks(uuid,integer),
  public.finish_lease_deposit_refund_check(uuid,uuid,uuid,text),
  public.get_lease_deposit_refund_monitoring(uuid,text,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
