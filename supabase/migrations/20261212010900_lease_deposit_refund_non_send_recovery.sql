-- Save confirmed non-send separately from payment evidence and release approval.
ALTER TABLE public.lease_deposit_refund_dispatches
  ADD COLUMN IF NOT EXISTS recheck_requested_at timestamptz CHECK (isfinite(recheck_requested_at));

CREATE INDEX IF NOT EXISTS lease_deposit_refund_dispatch_recheck_due
  ON public.lease_deposit_refund_dispatches(merchant_id,provider_key_id,next_attempt_at,authorization_id)
  WHERE recheck_requested_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.lease_deposit_refund_non_send_proofs (
  authorization_id uuid PRIMARY KEY REFERENCES public.lease_deposit_refund_dispatches(authorization_id) ON DELETE RESTRICT,
  merchant_id uuid NOT NULL,
  provider_key_id uuid NOT NULL,
  claim_token uuid NOT NULL UNIQUE,
  proof jsonb NOT NULL CHECK (jsonb_typeof(proof) = 'object' AND octet_length(proof::text) <= 1200),
  outcome text NOT NULL CHECK (outcome IN ('REJECTED','EXPIRED','GATEWAY_REJECTION')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(recorded_at))
);
ALTER TABLE public.lease_deposit_refund_non_send_proofs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_deposit_refund_non_send_proofs FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS guard_lease_deposit_refund_non_send_proof ON public.lease_deposit_refund_non_send_proofs;
CREATE TRIGGER guard_lease_deposit_refund_non_send_proof BEFORE UPDATE OR DELETE
  ON public.lease_deposit_refund_non_send_proofs FOR EACH ROW EXECUTE FUNCTION public.guard_lease_deposit_receipt();

ALTER TABLE public.lease_deposit_refund_case_actions
  DROP CONSTRAINT IF EXISTS lease_deposit_refund_case_actions_decision_check;
ALTER TABLE public.lease_deposit_refund_case_actions
  ADD CONSTRAINT lease_deposit_refund_case_actions_decision_check
    CHECK (decision IN ('follow_up','close_provider_handoff','close_internal_review','close_confirmed_non_send'));

-- A transfer started under older code remains unresolved after an ordinary cancellation.
CREATE OR REPLACE FUNCTION public.lease_deposit_refund_has_cancelled_start(p_statement_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lease_deposit_refund_authorizations AS permit
    JOIN public.lease_deposit_refund_dispatches AS job ON job.authorization_id = permit.id
    WHERE permit.statement_id = p_statement_id AND permit.cancelled_at IS NOT NULL AND job.started_at IS NOT NULL
  );
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_dispatch_has_payment_activity(p_authorization_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lease_deposit_refund_checks AS monitoring
    WHERE monitoring.authorization_id = p_authorization_id AND monitoring.unresolved_observation IS NOT NULL
  ) OR EXISTS (
    SELECT 1 FROM public.lease_deposit_refund_authorizations AS permit
    WHERE permit.id = p_authorization_id AND (
      public.lease_deposit_refund_has_cancelled_start(permit.statement_id)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events AS event WHERE event.statement_id = permit.statement_id)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements AS paid WHERE paid.statement_id = permit.statement_id)
    )
  );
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
  IF public.lease_deposit_refund_has_cancelled_start(p_statement_id)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events WHERE statement_id = p_statement_id)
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

-- Legacy blocked dispatches can have contacted PalPluss. The durable start
-- marker preserves the hold even if the source or renter contact changes.
CREATE OR REPLACE FUNCTION public.lease_deposit_refund_check_blocks_cancellation(p_authorization_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lease_deposit_refund_checks WHERE authorization_id = p_authorization_id
      AND (unresolved_observation IS NOT NULL OR claim_until > statement_timestamp())
  ) OR EXISTS (
    SELECT 1 FROM public.lease_deposit_refund_dispatches WHERE authorization_id = p_authorization_id
      AND (started_at IS NOT NULL OR state NOT IN ('queued','blocked'))
  );
$$;

CREATE OR REPLACE FUNCTION public.guard_lease_deposit_refund_record()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_TABLE_NAME = 'lease_deposit_refund_authorizations' AND TG_OP = 'UPDATE'
    AND OLD.cancelled_at IS NULL AND OLD.expired_at IS NULL
    AND (to_jsonb(OLD)-ARRAY['cancelled_at','expired_at']) = (to_jsonb(NEW)-ARRAY['cancelled_at','expired_at'])
    AND ((NEW.cancelled_at IS NOT NULL AND NEW.expired_at IS NULL
        AND NOT public.lease_deposit_refund_check_blocks_cancellation(OLD.id))
      OR (NEW.cancelled_at IS NULL AND NEW.expired_at IS NOT NULL AND (
        EXISTS (SELECT 1 FROM public.lease_deposit_refund_returned_attempts AS proof
          WHERE proof.authorization_id = OLD.id AND proof.statement_id = OLD.statement_id)
        OR EXISTS (
          SELECT 1 FROM public.lease_deposit_refund_non_send_proofs AS proof
          JOIN public.lease_deposit_refund_case_actions AS close_action ON close_action.authorization_id = proof.authorization_id
          WHERE proof.authorization_id = OLD.id AND close_action.decision = 'close_confirmed_non_send'
        ))))
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Refund consent and authorization evidence is immutable.' USING ERRCODE = '23514';
END;
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_recheck_available(p_authorization_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lease_deposit_refund_dispatches AS job
    JOIN public.lease_deposit_refund_authorizations AS permit ON permit.id = job.authorization_id
    WHERE job.authorization_id = p_authorization_id AND job.state IN ('blocked','review')
      AND job.started_at IS NOT NULL AND job.approval_id IS NOT NULL AND job.transaction_id IS NULL
      AND permit.expired_at IS NULL AND permit.cancelled_at IS NULL
      AND (job.claim_until IS NULL OR job.claim_until <= statement_timestamp())
      AND NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_non_send_proofs WHERE authorization_id = permit.id)
  );
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_non_send_releasable(p_authorization_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lease_deposit_refund_authorizations AS permit
    JOIN public.lease_deposit_refund_dispatches AS job ON job.authorization_id = permit.id
    JOIN public.lease_deposit_refund_non_send_proofs AS proof ON proof.authorization_id = permit.id
    JOIN public.lease_deposit_refund_sources AS source ON source.id = permit.source_id
    CROSS JOIN LATERAL public.lease_deposit_refund_context(permit.statement_id) AS context
    WHERE permit.id = p_authorization_id AND permit.cancelled_at IS NULL AND permit.expired_at IS NULL
      AND context.authorization_id = permit.id AND context.held_ok
      AND ROW(context.lease_id,context.landlord_id,context.renter_id,context.amount,context.currency)
        IS NOT DISTINCT FROM ROW(permit.lease_id,permit.landlord_id,permit.renter_id,permit.amount,permit.currency)
      AND (proof.merchant_id,proof.provider_key_id) = (job.merchant_id,job.provider_key_id)
      AND job.merchant_id = source.merchant_id
      AND job.started_at IS NOT NULL AND job.state = 'review' AND job.transaction_id IS NULL AND job.claim_token IS NULL
      AND (proof.proof->>'approval_id') IS NOT DISTINCT FROM job.approval_id::text
      AND NOT public.lease_deposit_refund_dispatch_has_payment_activity(permit.id)
      AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_refund_checks
        WHERE authorization_id = permit.id AND claim_until > statement_timestamp())
      AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_refund_returned_attempts WHERE authorization_id = permit.id)
  );
$$;

CREATE OR REPLACE FUNCTION public.record_lease_deposit_refund_non_send(
  p_merchant_id uuid,p_provider_key_id uuid,p_authorization_id uuid,p_claim_token uuid,p_evidence jsonb
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  permit public.lease_deposit_refund_authorizations%ROWTYPE;
  job public.lease_deposit_refund_dispatches%ROWTYPE;
  prior public.lease_deposit_refund_non_send_proofs%ROWTYPE;
  verified_outcome text;
  now_at timestamptz;
BEGIN
  IF p_merchant_id IS NULL OR p_provider_key_id IS NULL OR p_authorization_id IS NULL OR p_claim_token IS NULL
    OR p_evidence IS NULL OR jsonb_typeof(p_evidence) <> 'object' OR octet_length(p_evidence::text) > 1200
    OR p_evidence->>'merchant_id' IS DISTINCT FROM p_merchant_id::text
    OR p_evidence->>'reference' IS DISTINCT FROM public.lease_deposit_refund_reference(p_authorization_id)
  THEN RETURN jsonb_build_object('outcome','invalid'); END IF;

  IF p_evidence->>'source' = 'gateway_rejection' THEN
    IF (p_evidence-ARRAY['source','merchant_id','channel_id','reference','amount','status','code']) <> '{}'::jsonb
      OR coalesce(p_evidence->>'channel_id','') COLLATE "C"
        !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR p_evidence->>'channel_id' = '00000000-0000-0000-0000-000000000000'
      OR NOT coalesce(
        (p_evidence->'status' = '400'::jsonb AND p_evidence->>'code' = 'INVALID_PHONE')
        OR (p_evidence->'status' = '402'::jsonb AND p_evidence->>'code' = 'INSUFFICIENT_SERVICE_BALANCE')
        OR (p_evidence->'status' = '403'::jsonb AND p_evidence->>'code' = 'KYC_NOT_VERIFIED'),false)
    THEN RETURN jsonb_build_object('outcome','invalid'); END IF;
    verified_outcome := 'GATEWAY_REJECTION';
  ELSE
    IF (p_evidence-ARRAY['merchant_id','approval_id','action','status','amount','reference','executed_at','result']) <> '{}'::jsonb
      OR p_evidence->>'action' IS DISTINCT FROM 'PAYOUT'
      OR coalesce(p_evidence->>'status','') NOT IN ('REJECTED','EXPIRED')
      OR p_evidence->'executed_at' IS DISTINCT FROM 'null'::jsonb
      OR p_evidence->'result' IS DISTINCT FROM 'null'::jsonb
    THEN RETURN jsonb_build_object('outcome','invalid'); END IF;
    verified_outcome := p_evidence->>'status';
  END IF;

  SELECT saved.* INTO permit FROM public.lease_deposit_refund_authorizations AS saved
  JOIN public.lease_deposit_refund_sources AS source ON source.id = saved.source_id AND source.merchant_id = p_merchant_id
  WHERE saved.id = p_authorization_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM 1 FROM public.leases WHERE id = permit.lease_id FOR UPDATE;
  SELECT * INTO job FROM public.lease_deposit_refund_dispatches WHERE authorization_id = permit.id
    AND merchant_id = p_merchant_id AND provider_key_id = p_provider_key_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO prior FROM public.lease_deposit_refund_non_send_proofs WHERE authorization_id = permit.id;
  IF FOUND THEN
    RETURN jsonb_build_object('outcome',CASE WHEN prior.claim_token = p_claim_token AND prior.proof = p_evidence
      THEN 'duplicate' ELSE 'conflict' END);
  END IF;

  now_at := clock_timestamp();
  IF job.claim_token IS DISTINCT FROM p_claim_token OR job.claim_until <= now_at OR job.started_at IS NULL
    OR job.transaction_id IS NOT NULL OR p_evidence->'amount' IS DISTINCT FROM to_jsonb(permit.amount)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_authorizations
      WHERE id = permit.id AND (cancelled_at IS NOT NULL OR expired_at IS NOT NULL))
  THEN RETURN jsonb_build_object('outcome','conflict'); END IF;
  IF verified_outcome = 'GATEWAY_REJECTION' THEN
    IF job.state <> 'sending' OR job.approval_id IS NOT NULL THEN RETURN jsonb_build_object('outcome','conflict'); END IF;
  ELSIF job.approval_id IS NULL OR p_evidence->>'approval_id' IS DISTINCT FROM job.approval_id::text
    OR NOT (job.state = 'pending_approval' OR (
      job.state IN ('blocked','review') AND job.recheck_requested_at > now_at - interval '1 hour'))
  THEN RETURN jsonb_build_object('outcome','conflict'); END IF;

  INSERT INTO public.lease_deposit_refund_non_send_proofs(
    authorization_id,merchant_id,provider_key_id,claim_token,proof,outcome,recorded_at
  ) VALUES (permit.id,p_merchant_id,p_provider_key_id,p_claim_token,p_evidence,verified_outcome,now_at);
  UPDATE public.lease_deposit_refund_dispatches SET state = 'review',claim_token = NULL,claim_until = NULL,
    recheck_requested_at = NULL,finished_at = now_at,last_finished_token = p_claim_token,
    last_finished_outcome = 'non_send',last_finished_provider_id = job.approval_id
  WHERE authorization_id = permit.id;
  RETURN jsonb_build_object('outcome','recorded');
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_lease_deposit_refund_recheck(
  p_merchant_id uuid,p_provider_key_id uuid,p_authorization_id uuid,p_claim_token uuid
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  job public.lease_deposit_refund_dispatches%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.lease_deposit_refund_authorizations AS permit
  JOIN public.leases AS lease ON lease.id = permit.lease_id
  WHERE permit.id = p_authorization_id FOR UPDATE OF lease;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO job FROM public.lease_deposit_refund_dispatches WHERE authorization_id = p_authorization_id
    AND merchant_id = p_merchant_id AND provider_key_id = p_provider_key_id FOR UPDATE;
  IF NOT FOUND OR p_claim_token IS NULL THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF job.last_finished_token = p_claim_token AND job.last_finished_outcome = 'recheck'
  THEN RETURN jsonb_build_object('outcome','duplicate'); END IF;
  IF job.state NOT IN ('review','blocked') OR job.recheck_requested_at IS NULL
    OR job.claim_token IS DISTINCT FROM p_claim_token OR job.claim_until <= clock_timestamp()
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;

  UPDATE public.lease_deposit_refund_dispatches SET state = 'review',claim_token = NULL,claim_until = NULL,
    recheck_requested_at = NULL,finished_at = clock_timestamp(),last_finished_token = p_claim_token,
    last_finished_outcome = 'recheck',last_finished_provider_id = NULL
  WHERE authorization_id = p_authorization_id;
  RETURN jsonb_build_object('outcome','finished');
END;
$$;

CREATE OR REPLACE FUNCTION public.request_admin_lease_deposit_refund_recheck(
  p_actor_id uuid,p_authorization_id uuid,p_statement_id uuid,p_expected_revision text,
  p_expected_action_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  job public.lease_deposit_refund_dispatches%ROWTYPE;
  item record;
  now_at timestamptz;
BEGIN
  PERFORM public.require_lease_deposit_refund_admin(p_actor_id);
  PERFORM 1 FROM public.lease_deposit_refund_authorizations AS permit
  JOIN public.leases AS lease ON lease.id = permit.lease_id
  WHERE permit.id = p_authorization_id AND permit.statement_id = p_statement_id FOR UPDATE OF lease;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO job FROM public.lease_deposit_refund_dispatches
  WHERE authorization_id = p_authorization_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;

  now_at := clock_timestamp();
  IF job.recheck_requested_at > now_at - interval '1 hour'
  THEN RETURN jsonb_build_object('outcome','duplicate'); END IF;
  IF NOT public.lease_deposit_refund_recheck_available(p_authorization_id)
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO item FROM public.lease_deposit_refund_case_snapshot(p_authorization_id);
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF item.revision IS DISTINCT FROM p_expected_revision OR item.last_action_id IS DISTINCT FROM p_expected_action_id
  THEN RETURN jsonb_build_object('outcome','conflict'); END IF;

  UPDATE public.lease_deposit_refund_dispatches SET recheck_requested_at = now_at,next_attempt_at = now_at
  WHERE authorization_id = p_authorization_id;
  INSERT INTO public.audit_log(user_id,user_role,action,entity_type,entity_id,details)
  VALUES (p_actor_id,'admin','deposit_refund_recheck_requested','deposit_refund_case',p_authorization_id,'{}'::jsonb);
  RETURN jsonb_build_object('outcome','queued');
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_lease_deposit_refund_dispatch(
  p_merchant_id uuid,p_provider_key_id uuid,p_limit integer DEFAULT 2
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  now_at timestamptz := clock_timestamp();
  jobs jsonb;
BEGIN
  IF p_merchant_id IS NULL OR p_provider_key_id IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10
  THEN RAISE EXCEPTION 'Choose a merchant, credential and 1 to 10 requests.' USING ERRCODE = '22023'; END IF;
  WITH candidates AS (
    SELECT request.authorization_id FROM public.lease_deposit_refund_dispatches AS request
    JOIN public.lease_deposit_refund_authorizations AS permit ON permit.id = request.authorization_id
    WHERE request.merchant_id = p_merchant_id AND request.provider_key_id = p_provider_key_id
      AND (request.state = 'pending_approval'
        OR (request.state = 'queued' AND permit.cancelled_at IS NULL AND permit.expired_at IS NULL)
        OR (request.state IN ('blocked','review') AND request.approval_id IS NOT NULL
          AND request.transaction_id IS NULL AND request.started_at IS NOT NULL
          AND request.recheck_requested_at > now_at - interval '1 hour'
          AND permit.cancelled_at IS NULL AND permit.expired_at IS NULL))
      AND request.next_attempt_at <= now_at AND (request.claim_until IS NULL OR request.claim_until <= now_at)
    ORDER BY request.next_attempt_at,request.authorization_id LIMIT p_limit FOR UPDATE OF request SKIP LOCKED
  ), claimed AS (
    UPDATE public.lease_deposit_refund_dispatches AS request
    SET claim_token = gen_random_uuid(),claim_until = now_at + interval '5 minutes'
    FROM candidates WHERE request.authorization_id = candidates.authorization_id RETURNING request.*
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('authorization_id',permit.id,
    'kind',CASE claimed.state WHEN 'queued' THEN 'dispatch' WHEN 'pending_approval' THEN 'approval' ELSE 'recheck' END,
    'claim_token',claimed.claim_token,'reference',public.lease_deposit_refund_reference(permit.id),
    'amount',permit.amount,'currency',permit.currency,'provider_id',claimed.approval_id)
    ORDER BY claimed.next_attempt_at,permit.id),'[]'::jsonb)
  INTO jobs FROM claimed JOIN public.lease_deposit_refund_authorizations AS permit ON permit.id = claimed.authorization_id;
  RETURN jsonb_build_object('jobs',jobs);
END;
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_case_snapshot(p_authorization_id uuid)
RETURNS TABLE (
  authorization_id uuid, statement_id uuid, reference text, amount numeric, currency text,
  state text, revision text, evidence_count bigint, monitoring_review boolean,
  dispatch_review_at timestamptz, observed_at timestamptz, last_action_id uuid
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT permit.id,permit.statement_id,public.lease_deposit_refund_reference(permit.id),permit.amount,permit.currency,
    CASE WHEN recent.id IS NULL THEN 'open'
      WHEN recent.decision = 'follow_up' THEN 'follow_up'
      WHEN evidence.total > recent.evidence_count
        OR (monitor.review_at IS NOT NULL AND NOT recent.monitoring_review)
        OR (dispatch.review_at IS NOT NULL AND dispatch.review_at IS DISTINCT FROM recent.dispatch_review_at)
        THEN 'reopened'
      ELSE 'closed' END,
    md5(jsonb_build_array(permit.id,evidence.total,monitor.review_at IS NOT NULL,extract(epoch FROM dispatch.review_at),
      extract(epoch FROM proof.recorded_at),extract(epoch FROM dispatch.recheck_requested_at))::text),
    evidence.total,monitor.review_at IS NOT NULL,dispatch.review_at,
    greatest(evidence.latest,monitor.review_at,dispatch.review_at,recent.recorded_at),recent.id
  FROM public.lease_deposit_refund_authorizations AS permit
  CROSS JOIN LATERAL (
    SELECT count(*) AS total,max(event.observed_at) AS latest
    FROM public.lease_deposit_refund_evidence_events AS event
    WHERE event.authorization_id = permit.id AND event.decision = 'review'
  ) AS evidence
  LEFT JOIN LATERAL (
    SELECT check_row.last_checked_at AS review_at
    FROM public.lease_deposit_refund_checks AS check_row
    WHERE check_row.authorization_id = permit.id AND check_row.unresolved_observation = 'review'
      AND NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_returned_attempts AS proof WHERE proof.authorization_id = permit.id
      )
  ) AS monitor ON true
  LEFT JOIN LATERAL (
    SELECT CASE WHEN job.state IN ('review','blocked') THEN job.finished_at
      WHEN job.state = 'pending_approval' THEN job.started_at ELSE job.claim_until END AS review_at,
      job.recheck_requested_at
    FROM public.lease_deposit_refund_dispatches AS job
    WHERE job.authorization_id = permit.id AND permit.expired_at IS NULL AND (
      job.state = 'review' OR (job.state = 'blocked' AND job.started_at IS NOT NULL)
      OR (job.state = 'sending' AND job.claim_until <= statement_timestamp())
      OR (job.state = 'pending_approval' AND NOT public.lease_deposit_refund_dispatch_current(job.authorization_id))
    )
      AND NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_returned_attempts AS proof WHERE proof.authorization_id = permit.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_settlements AS paid WHERE paid.authorization_id = permit.id
      )
  ) AS dispatch ON true
  LEFT JOIN public.lease_deposit_refund_non_send_proofs AS proof ON proof.authorization_id = permit.id
  LEFT JOIN LATERAL (
    SELECT event.* FROM public.lease_deposit_refund_case_actions AS event
    WHERE event.authorization_id = permit.id ORDER BY event.action_order DESC LIMIT 1
  ) AS recent ON true
  WHERE permit.id = p_authorization_id
    AND (evidence.total > 0 OR monitor.review_at IS NOT NULL OR dispatch.review_at IS NOT NULL OR recent.id IS NOT NULL);
$$;

CREATE OR REPLACE FUNCTION public.get_admin_lease_deposit_refund_cases(
  p_actor_id uuid,p_statement_id uuid DEFAULT NULL,p_state text DEFAULT 'open',p_offset integer DEFAULT 0
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.require_lease_deposit_refund_admin(p_actor_id);
  IF p_state IS NULL OR p_state NOT IN ('open','closed','all')
    OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000
  THEN RAISE EXCEPTION 'Choose a valid refund case list.' USING ERRCODE = '22023'; END IF;

  WITH candidates AS (
    SELECT event.authorization_id
    FROM public.lease_deposit_refund_evidence_events AS event
    WHERE event.decision = 'review' AND (p_statement_id IS NULL OR event.statement_id = p_statement_id)
    UNION
    SELECT check_row.authorization_id
    FROM public.lease_deposit_refund_checks AS check_row
    WHERE check_row.unresolved_observation = 'review' AND check_row.last_checked_at IS NOT NULL
    UNION
    SELECT job.authorization_id FROM public.lease_deposit_refund_dispatches AS job
    WHERE job.state IN ('review','pending_approval') OR (job.state = 'blocked' AND job.started_at IS NOT NULL)
      OR (job.state = 'sending' AND job.claim_until <= statement_timestamp())
    UNION
    SELECT event.authorization_id FROM public.lease_deposit_refund_case_actions AS event
  ), scoped AS MATERIALIZED (
    SELECT candidates.authorization_id FROM candidates
    JOIN public.lease_deposit_refund_authorizations AS permit ON permit.id = candidates.authorization_id
    WHERE p_statement_id IS NULL OR permit.statement_id = p_statement_id
  ), matches AS MATERIALIZED (
    SELECT item.authorization_id,item.statement_id,item.reference,item.amount,item.currency,item.state,item.observed_at
    FROM scoped
    CROSS JOIN LATERAL public.lease_deposit_refund_case_snapshot(scoped.authorization_id) AS item
    WHERE p_state = 'all' OR (p_state = 'open' AND item.state <> 'closed') OR item.state = p_state
  ), page AS (
    SELECT * FROM matches ORDER BY observed_at DESC,authorization_id DESC LIMIT 25 OFFSET p_offset
  )
  SELECT jsonb_build_object('count',(SELECT count(*) FROM matches),
    'rows',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY observed_at DESC,authorization_id DESC) FROM page),'[]'::jsonb))
  INTO result;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_admin_lease_deposit_refund_case(
  p_actor_id uuid,p_authorization_id uuid,p_offset integer DEFAULT 0
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.require_lease_deposit_refund_admin(p_actor_id);
  IF p_authorization_id IS NULL OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000
  THEN RAISE EXCEPTION 'Choose a valid refund case.' USING ERRCODE = '22023'; END IF;

  SELECT jsonb_build_object('case',to_jsonb(item),'count',(
      SELECT count(*) FROM public.lease_deposit_refund_case_actions WHERE authorization_id = p_authorization_id
    ),'rows',coalesce((
      SELECT jsonb_agg(to_jsonb(history)-'action_order' ORDER BY history.action_order DESC) FROM (
        SELECT id,actor_id,decision,note,recorded_at,action_order FROM public.lease_deposit_refund_case_actions
        WHERE authorization_id = p_authorization_id ORDER BY action_order DESC LIMIT 25 OFFSET p_offset
      ) AS history
    ),'[]'::jsonb)) || jsonb_build_object(
    'dispatch_recheck_available',NOT coalesce(job.recheck_requested_at > statement_timestamp() - interval '1 hour',false)
      AND public.lease_deposit_refund_recheck_available(item.authorization_id),
    'dispatch_recheck_pending',coalesce(job.recheck_requested_at > statement_timestamp() - interval '1 hour',false),
    'dispatch_rechecked_at',CASE WHEN job.last_finished_outcome = 'recheck' THEN job.finished_at END,
    'dispatch_recheck_account',CASE WHEN job.authorization_id IS NOT NULL
      THEN jsonb_build_object('merchant_id',job.merchant_id,'provider_key_id',job.provider_key_id) END,
    'dispatch_recovery',proof.outcome,
    'dispatch_release_available',public.lease_deposit_refund_non_send_releasable(item.authorization_id),
    'dispatch_closed',proof.authorization_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.lease_deposit_refund_case_actions AS action
      WHERE action.authorization_id = item.authorization_id AND action.decision = 'close_confirmed_non_send'
    )
  )
  INTO result FROM public.lease_deposit_refund_case_snapshot(p_authorization_id) AS item
  LEFT JOIN public.lease_deposit_refund_dispatches AS job ON job.authorization_id = item.authorization_id
  LEFT JOIN public.lease_deposit_refund_non_send_proofs AS proof ON proof.authorization_id = item.authorization_id;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_admin_lease_deposit_refund_case_action(
  p_actor_id uuid,p_authorization_id uuid,p_statement_id uuid,p_expected_revision text,
  p_request_id uuid,p_action text,p_note text,p_expected_action_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  previous public.lease_deposit_refund_case_actions%ROWTYPE;
  item record;
  merchant uuid;
  note_text text := btrim(p_note);
BEGIN
  PERFORM public.require_lease_deposit_refund_admin(p_actor_id);
  IF p_authorization_id IS NULL OR p_statement_id IS NULL OR p_request_id IS NULL
    OR p_request_id = '00000000-0000-0000-0000-000000000000'::uuid
    OR p_expected_revision IS NULL OR p_expected_revision COLLATE "C" !~ '^[a-f0-9]{32}$'
    OR p_action IS NULL OR p_action NOT IN ('follow_up','close_provider_handoff','close_internal_review','close_confirmed_non_send')
    OR note_text IS NULL OR char_length(note_text) NOT BETWEEN 8 AND 500
    OR note_text ~* '(pp_(live|test)_(?=[A-Za-z0-9])|whsec_(?=[A-Za-z0-9])|bearer[[:space:]]+[A-Za-z0-9])'
  THEN RETURN jsonb_build_object('outcome','invalid'); END IF;
  IF p_action = 'close_confirmed_non_send' THEN
    SELECT source.merchant_id INTO merchant FROM public.lease_deposit_refund_authorizations AS permit
    JOIN public.lease_deposit_refund_sources AS source ON source.id = permit.source_id
    WHERE permit.id = p_authorization_id AND permit.statement_id = p_statement_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
    -- Shared with refund monitoring claims, dispatch begin, and landlord cancellation.
    PERFORM pg_advisory_xact_lock(hashtextextended(merchant::text,262121063));
  END IF;
  -- Serialize review decisions with financial evidence for the lease.
  PERFORM 1 FROM public.lease_deposit_refund_authorizations AS permit
  JOIN public.leases AS lease ON lease.id = permit.lease_id
  WHERE permit.id = p_authorization_id AND permit.statement_id = p_statement_id FOR UPDATE OF lease;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;

  SELECT * INTO previous FROM public.lease_deposit_refund_case_actions WHERE id = p_request_id;
  IF FOUND THEN
    IF ROW(previous.authorization_id,previous.actor_id,previous.previous_id,previous.basis_revision,previous.decision,previous.note)
      IS NOT DISTINCT FROM ROW(p_authorization_id,p_actor_id,p_expected_action_id,p_expected_revision,p_action,note_text)
    THEN RETURN jsonb_build_object('outcome','duplicate','id',previous.id); END IF;
    RETURN jsonb_build_object('outcome','conflict');
  END IF;

  SELECT * INTO item FROM public.lease_deposit_refund_case_snapshot(p_authorization_id);
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF item.revision IS DISTINCT FROM p_expected_revision OR item.last_action_id IS DISTINCT FROM p_expected_action_id
    OR (item.state = 'closed' AND p_action <> 'close_confirmed_non_send')
  THEN RETURN jsonb_build_object('outcome','conflict'); END IF;

  IF p_action = 'close_confirmed_non_send' THEN
    PERFORM 1 FROM public.lease_deposit_refund_dispatches WHERE authorization_id = p_authorization_id FOR UPDATE;
    PERFORM 1 FROM public.lease_deposit_refund_checks WHERE authorization_id = p_authorization_id FOR UPDATE;
    IF NOT public.lease_deposit_refund_non_send_releasable(p_authorization_id)
    THEN RETURN jsonb_build_object('outcome','conflict'); END IF;
  END IF;

  INSERT INTO public.lease_deposit_refund_case_actions(
    id,authorization_id,actor_id,previous_id,decision,note,basis_revision,evidence_count,monitoring_review,dispatch_review_at
  ) VALUES (
    p_request_id,p_authorization_id,p_actor_id,item.last_action_id,p_action,note_text,item.revision,
    item.evidence_count,item.monitoring_review,item.dispatch_review_at
  ) ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','conflict'); END IF;
  IF p_action = 'close_confirmed_non_send' THEN
    UPDATE public.lease_deposit_refund_authorizations SET expired_at = clock_timestamp()
    WHERE id = p_authorization_id AND expired_at IS NULL AND cancelled_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Refund authorization changed.' USING ERRCODE = '40001'; END IF;
  END IF;
  RETURN jsonb_build_object('outcome','recorded','id',p_request_id);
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
    WHEN public.lease_deposit_refund_has_cancelled_start(p_statement_id) THEN 'review'
    WHEN context.amount = 0 THEN 'no_refund' WHEN NOT supported THEN 'unsupported'
    WHEN NOT context.held_ok OR (context.authorization_id IS NOT NULL AND NOT context.current_authorization) THEN 'review'
    WHEN context.authorization_id IS NOT NULL THEN 'authorized' WHEN ready THEN 'ready' ELSE 'waiting_for_setup' END;
  can_confirm := evidence IS NULL AND p_side = 'tenant' AND supported AND context.held_ok AND context.contact_digest IS NOT NULL
    AND context.authorization_id IS NULL AND context.recipient_status IN ('not_confirmed','changed');
  RETURN jsonb_build_object('statement_id',context.statement_id,'lease_id',context.lease_id,'unit_label',context.unit_label,
    'returned_at',(SELECT proof.credit_at FROM public.lease_deposit_refund_returned_attempts AS proof
      WHERE proof.statement_id = p_statement_id ORDER BY proof.recorded_at DESC,proof.authorization_id DESC LIMIT 1),
    'closed_non_send',CASE WHEN context.authorization_id IS NULL AND evidence IS NULL THEN (
      SELECT proof.outcome FROM (
        SELECT id,expired_at FROM public.lease_deposit_refund_authorizations WHERE statement_id = p_statement_id
        ORDER BY authorized_at DESC,id DESC LIMIT 1
      ) AS latest
      JOIN public.lease_deposit_refund_non_send_proofs AS proof ON proof.authorization_id = latest.id
      WHERE latest.expired_at IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_case_actions AS action
        WHERE action.authorization_id = latest.id AND action.decision = 'close_confirmed_non_send')
    ) END,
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

CREATE OR REPLACE FUNCTION public.get_lease_deposit_refund_dispatch(p_actor_id uuid,p_side text,p_statement_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  readiness jsonb;
  permit_id uuid;
  request public.lease_deposit_refund_dispatches%ROWTYPE;
  merchant uuid;
  visible_state text;
BEGIN
  readiness := public.get_lease_deposit_refund_readiness(p_actor_id,p_side,p_statement_id);
  permit_id := (readiness->>'authorization_id')::uuid;
  IF permit_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO request FROM public.lease_deposit_refund_dispatches WHERE authorization_id = permit_id;
  IF FOUND THEN
    visible_state := CASE
      WHEN request.state = 'blocked' AND request.started_at IS NOT NULL THEN 'review'
      WHEN request.state = 'sending' AND request.claim_until <= statement_timestamp() THEN 'review'
      WHEN request.state = 'pending_approval' AND (
        readiness->>'status' IS DISTINCT FROM 'authorized'
        OR NOT public.lease_deposit_refund_dispatch_current(permit_id)
      ) THEN 'review'
      ELSE request.state END;
    RETURN jsonb_build_object('state',visible_state,'requested_at',request.requested_at,
      'merchant_id',CASE WHEN p_side = 'landlord' THEN request.merchant_id END)
      || CASE WHEN p_side = 'landlord' AND visible_state = 'pending_approval'
        THEN jsonb_build_object('approval_id',request.approval_id) ELSE '{}'::jsonb END;
  END IF;
  IF p_side IS DISTINCT FROM 'landlord' OR NOT public.lease_deposit_refund_dispatch_current(permit_id)
    OR public.lease_deposit_refund_dispatch_has_payment_activity(permit_id)
  THEN RETURN NULL; END IF;
  SELECT source.merchant_id INTO STRICT merchant FROM public.lease_deposit_refund_authorizations AS permit
  JOIN public.lease_deposit_refund_sources AS source ON source.id = permit.source_id
  WHERE permit.id = permit_id;
  RETURN jsonb_build_object('state',NULL,'requested_at',NULL,'merchant_id',merchant);
END;
$$;

REVOKE ALL ON FUNCTION public.lease_deposit_refund_has_cancelled_start(uuid),
  public.lease_deposit_refund_recheck_available(uuid),
  public.lease_deposit_refund_non_send_releasable(uuid),
  public.record_lease_deposit_refund_non_send(uuid,uuid,uuid,uuid,jsonb),
  public.finish_lease_deposit_refund_recheck(uuid,uuid,uuid,uuid),
  public.request_admin_lease_deposit_refund_recheck(uuid,uuid,uuid,text,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.record_lease_deposit_refund_non_send(uuid,uuid,uuid,uuid,jsonb),
  public.finish_lease_deposit_refund_recheck(uuid,uuid,uuid,uuid),
  public.request_admin_lease_deposit_refund_recheck(uuid,uuid,uuid,text,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
