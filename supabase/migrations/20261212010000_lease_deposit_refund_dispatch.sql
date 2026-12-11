-- Requests freeze a permit and an independently scoped provider key. Dispatch
-- receipts record transport acceptance only. Settlement still needs wallet proof.
CREATE TABLE IF NOT EXISTS public.lease_deposit_refund_dispatches (
  authorization_id uuid PRIMARY KEY REFERENCES public.lease_deposit_refund_authorizations(id) ON DELETE RESTRICT,
  merchant_id uuid NOT NULL,
  provider_key_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued','sending','pending_approval','submitted','review','blocked')),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(requested_at)),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(next_attempt_at)),
  claim_token uuid UNIQUE,
  claim_until timestamptz CHECK (isfinite(claim_until)),
  started_at timestamptz CHECK (isfinite(started_at)),
  finished_at timestamptz CHECK (isfinite(finished_at)),
  approval_id uuid UNIQUE,
  transaction_id uuid UNIQUE,
  last_finished_token uuid,
  last_finished_outcome text,
  last_finished_provider_id uuid,
  CHECK ((claim_token IS NULL) = (claim_until IS NULL)),
  CHECK ((last_finished_token IS NULL) = (last_finished_outcome IS NULL)),
  CHECK (state <> 'sending' OR (claim_token IS NOT NULL AND started_at IS NOT NULL)),
  CHECK (state <> 'pending_approval' OR (approval_id IS NOT NULL AND started_at IS NOT NULL)),
  CHECK (state <> 'submitted' OR (transaction_id IS NOT NULL AND started_at IS NOT NULL)),
  CHECK (state NOT IN ('review','blocked','submitted') OR finished_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS lease_deposit_refund_dispatch_due
  ON public.lease_deposit_refund_dispatches(merchant_id,provider_key_id,next_attempt_at,authorization_id)
  WHERE state IN ('queued','pending_approval');
ALTER TABLE public.lease_deposit_refund_dispatches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_deposit_refund_dispatches FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.guard_lease_deposit_refund_dispatch_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND ROW(OLD.authorization_id,OLD.merchant_id,OLD.provider_key_id,OLD.requested_at)
      IS NOT DISTINCT FROM ROW(NEW.authorization_id,NEW.merchant_id,NEW.provider_key_id,NEW.requested_at)
    AND (OLD.started_at IS NULL OR OLD.started_at IS NOT DISTINCT FROM NEW.started_at)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Refund dispatch identity is immutable.' USING ERRCODE = '23514';
END;
$$;
DROP TRIGGER IF EXISTS guard_lease_deposit_refund_dispatch_identity ON public.lease_deposit_refund_dispatches;
CREATE TRIGGER guard_lease_deposit_refund_dispatch_identity
  BEFORE UPDATE OR DELETE ON public.lease_deposit_refund_dispatches
  FOR EACH ROW EXECUTE FUNCTION public.guard_lease_deposit_refund_dispatch_identity();

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_dispatch_has_payment_activity(p_authorization_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lease_deposit_refund_checks AS monitoring
    WHERE monitoring.authorization_id = p_authorization_id AND monitoring.unresolved_observation IS NOT NULL
  ) OR EXISTS (
    SELECT 1 FROM public.lease_deposit_refund_authorizations AS permit
    WHERE permit.id = p_authorization_id AND (
      EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events AS event WHERE event.statement_id = permit.statement_id)
      OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements AS paid WHERE paid.statement_id = permit.statement_id)
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_dispatch_current(p_authorization_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lease_deposit_refund_authorizations AS permit
    CROSS JOIN LATERAL public.lease_deposit_refund_context(permit.statement_id) AS context
    WHERE permit.id = p_authorization_id
      AND permit.cancelled_at IS NULL AND permit.expired_at IS NULL
      AND permit.authorized_at > statement_timestamp() - interval '30 days'
      AND context.authorization_id = permit.id AND context.current_authorization AND context.held_ok
      AND context.source_id = permit.source_id AND context.source_status = 'verified'
      AND context.recipient_status = 'confirmed' AND context.consent_id = permit.consent_id
      AND ROW(context.lease_id,context.landlord_id,context.renter_id,context.amount,context.currency)
        = ROW(permit.lease_id,permit.landlord_id,permit.renter_id,permit.amount,permit.currency)
      AND permit.amount BETWEEN 10 AND 99999999.99 AND permit.currency = 'KES'
      AND context.authorization_token = permit.authorization_token
  );
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_check_blocks_cancellation(p_authorization_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lease_deposit_refund_checks WHERE authorization_id = p_authorization_id
      AND (unresolved_observation IS NOT NULL OR claim_until > statement_timestamp())
  ) OR EXISTS (
    SELECT 1 FROM public.lease_deposit_refund_dispatches
    WHERE authorization_id = p_authorization_id AND state NOT IN ('queued','blocked')
  );
$$;

-- Retirement before begin discards only the preflight lease. A provider
-- approval or an already started request remains observable independently.
CREATE OR REPLACE FUNCTION public.stop_unstarted_lease_deposit_refund_dispatch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE public.lease_deposit_refund_dispatches
  SET state = 'blocked',claim_token = NULL,claim_until = NULL,finished_at = clock_timestamp()
  WHERE authorization_id = NEW.id AND state = 'queued';
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS stop_unstarted_lease_deposit_refund_dispatch ON public.lease_deposit_refund_authorizations;
CREATE TRIGGER stop_unstarted_lease_deposit_refund_dispatch
  AFTER UPDATE OF cancelled_at,expired_at ON public.lease_deposit_refund_authorizations
  FOR EACH ROW WHEN ((OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NOT NULL)
    OR (OLD.expired_at IS NULL AND NEW.expired_at IS NOT NULL))
  EXECUTE FUNCTION public.stop_unstarted_lease_deposit_refund_dispatch();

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

CREATE OR REPLACE FUNCTION public.queue_lease_deposit_refund_dispatch(
  p_actor_id uuid,p_authorization_id uuid,p_authorization_token text,p_merchant_id uuid,p_provider_key_id uuid
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  permit public.lease_deposit_refund_authorizations%ROWTYPE;
  request public.lease_deposit_refund_dispatches%ROWTYPE;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF p_merchant_id IS NULL OR p_provider_key_id IS NULL OR p_provider_key_id = '00000000-0000-0000-0000-000000000000'::uuid
    OR p_authorization_token IS NULL
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT saved.* INTO permit FROM public.lease_deposit_refund_authorizations AS saved
  JOIN public.lease_deposit_refund_sources AS source ON source.id = saved.source_id AND source.merchant_id = p_merchant_id
  WHERE saved.id = p_authorization_id AND saved.landlord_id = p_actor_id AND saved.authorization_token = p_authorization_token;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_merchant_id::text,262121063));
  PERFORM public.lock_lease_deposit_refund(permit.statement_id);
  IF NOT EXISTS (SELECT 1 FROM public.leases WHERE id = permit.lease_id AND landlord_id = p_actor_id)
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO request FROM public.lease_deposit_refund_dispatches WHERE authorization_id = permit.id;
  IF FOUND THEN
    IF request.merchant_id = p_merchant_id AND request.provider_key_id = p_provider_key_id
    THEN RETURN jsonb_build_object('outcome','duplicate'); END IF;
    RETURN jsonb_build_object('outcome','unavailable');
  END IF;
  IF NOT public.lease_deposit_refund_dispatch_current(permit.id) OR public.lease_deposit_refund_dispatch_has_payment_activity(permit.id)
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;

  INSERT INTO public.lease_deposit_refund_dispatches(authorization_id,merchant_id,provider_key_id)
  VALUES (permit.id,p_merchant_id,p_provider_key_id);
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
        OR (request.state = 'queued' AND permit.cancelled_at IS NULL AND permit.expired_at IS NULL))
      AND request.next_attempt_at <= now_at AND (request.claim_until IS NULL OR request.claim_until <= now_at)
    ORDER BY request.next_attempt_at,request.authorization_id LIMIT p_limit FOR UPDATE OF request SKIP LOCKED
  ), claimed AS (
    UPDATE public.lease_deposit_refund_dispatches AS request
    SET claim_token = gen_random_uuid(),claim_until = now_at + interval '5 minutes'
    FROM candidates WHERE request.authorization_id = candidates.authorization_id RETURNING request.*
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('authorization_id',permit.id,
    'kind',CASE WHEN claimed.state = 'queued' THEN 'dispatch' ELSE 'approval' END,
    'claim_token',claimed.claim_token,'reference',public.lease_deposit_refund_reference(permit.id),
    'amount',permit.amount,'currency',permit.currency,'provider_id',claimed.approval_id)
    ORDER BY claimed.next_attempt_at,permit.id),'[]'::jsonb)
  INTO jobs FROM claimed JOIN public.lease_deposit_refund_authorizations AS permit ON permit.id = claimed.authorization_id;
  RETURN jsonb_build_object('jobs',jobs);
END;
$$;

CREATE OR REPLACE FUNCTION public.begin_lease_deposit_refund_dispatch(
  p_merchant_id uuid,p_provider_key_id uuid,p_authorization_id uuid,p_claim_token uuid
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  permit public.lease_deposit_refund_authorizations%ROWTYPE;
  request public.lease_deposit_refund_dispatches%ROWTYPE;
  phone text;
  now_at timestamptz;
  terminal_state text;
BEGIN
  IF p_merchant_id IS NULL OR p_provider_key_id IS NULL OR p_claim_token IS NULL
  THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  SELECT saved.* INTO permit FROM public.lease_deposit_refund_authorizations AS saved
  JOIN public.lease_deposit_refund_dispatches AS dispatch ON dispatch.authorization_id = saved.id
  WHERE saved.id = p_authorization_id AND dispatch.merchant_id = p_merchant_id
    AND dispatch.provider_key_id = p_provider_key_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','stale'); END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_merchant_id::text,262121063));
  PERFORM public.lock_lease_deposit_refund(permit.statement_id);
  SELECT * INTO STRICT request FROM public.lease_deposit_refund_dispatches WHERE authorization_id = permit.id FOR UPDATE;
  IF request.state = 'blocked' AND request.started_at IS NULL
  THEN RETURN jsonb_build_object('outcome','blocked'); END IF;
  now_at := clock_timestamp();
  IF request.state <> 'queued' OR request.claim_token IS DISTINCT FROM p_claim_token OR request.claim_until <= now_at
  THEN RETURN jsonb_build_object('outcome','stale'); END IF;

  IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_checks AS check_job
    WHERE check_job.authorization_id = permit.id AND check_job.claim_until > now_at)
  THEN RETURN jsonb_build_object('outcome','deferred'); END IF;

  IF public.lease_deposit_refund_dispatch_current(permit.id) AND NOT public.lease_deposit_refund_dispatch_has_payment_activity(permit.id) THEN
    SELECT verified.address INTO phone FROM public.rent_notice_contact(permit.renter_id,'sms') AS verified;
  END IF;
  IF phone IS NULL OR phone COLLATE "C" !~ '^\+254[17][0-9]{8}$' THEN
    terminal_state := CASE WHEN public.lease_deposit_refund_dispatch_has_payment_activity(permit.id)
      THEN 'review' ELSE 'blocked' END;
    UPDATE public.lease_deposit_refund_dispatches
    SET state = terminal_state,claim_token = NULL,claim_until = NULL,finished_at = now_at
    WHERE authorization_id = permit.id;
    RETURN jsonb_build_object('outcome',terminal_state);
  END IF;

  UPDATE public.lease_deposit_refund_dispatches
  SET state = 'sending',started_at = now_at,claim_until = now_at + interval '5 minutes'
  WHERE authorization_id = permit.id RETURNING * INTO request;
  RETURN jsonb_build_object('outcome','sending','phone',phone,'reference',public.lease_deposit_refund_reference(permit.id),
    'amount',permit.amount,'currency',permit.currency,'claim_until',request.claim_until);
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_lease_deposit_refund_dispatch(
  p_merchant_id uuid,p_provider_key_id uuid,p_authorization_id uuid,p_claim_token uuid,
  p_outcome text,p_provider_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  permit public.lease_deposit_refund_authorizations%ROWTYPE;
  request public.lease_deposit_refund_dispatches%ROWTYPE;
  next_state text;
  now_at timestamptz;
BEGIN
  IF p_merchant_id IS NULL OR p_provider_key_id IS NULL OR p_claim_token IS NULL
    OR p_outcome IS NULL OR p_outcome NOT IN ('deferred','pending_approval','submitted','review','blocked')
    OR ((p_outcome IN ('pending_approval','submitted')) <> (p_provider_id IS NOT NULL))
    OR p_provider_id = '00000000-0000-0000-0000-000000000000'::uuid
  THEN RETURN jsonb_build_object('outcome','invalid'); END IF;
  SELECT saved.* INTO permit FROM public.lease_deposit_refund_authorizations AS saved
  JOIN public.lease_deposit_refund_dispatches AS dispatch ON dispatch.authorization_id = saved.id
  WHERE saved.id = p_authorization_id AND dispatch.merchant_id = p_merchant_id
    AND dispatch.provider_key_id = p_provider_key_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','stale'); END IF;

  -- The reconciliation writers always lock a provider transaction before its lease.
  IF p_outcome = 'submitted' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_provider_id::text,262121026));
  END IF;
  PERFORM 1 FROM public.leases WHERE id = permit.lease_id FOR UPDATE;
  SELECT * INTO STRICT request FROM public.lease_deposit_refund_dispatches WHERE authorization_id = permit.id FOR UPDATE;
  now_at := clock_timestamp();
  IF request.last_finished_token = p_claim_token
    AND request.last_finished_outcome = p_outcome AND request.last_finished_provider_id IS NOT DISTINCT FROM p_provider_id
  THEN RETURN jsonb_build_object('outcome','duplicate','state',request.state); END IF;
  IF request.state NOT IN ('queued','sending','pending_approval')
    OR request.claim_token IS DISTINCT FROM p_claim_token OR request.claim_until <= now_at
  THEN RETURN jsonb_build_object('outcome','stale'); END IF;
  IF (request.state = 'queued' AND p_outcome NOT IN ('deferred','review'))
    OR (request.state = 'sending' AND p_outcome = 'deferred')
    OR (request.state = 'pending_approval' AND p_outcome = 'pending_approval' AND p_provider_id IS DISTINCT FROM request.approval_id)
  THEN RETURN jsonb_build_object('outcome','invalid'); END IF;

  next_state := CASE WHEN p_outcome = 'deferred' THEN request.state ELSE p_outcome END;
  IF p_provider_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_provider_id::text,262121117));
    IF EXISTS (
      SELECT 1 FROM public.lease_deposit_refund_dispatches AS other
      WHERE other.authorization_id <> permit.id
        AND (other.approval_id = p_provider_id OR other.transaction_id = p_provider_id)
    ) OR (p_outcome = 'submitted' AND (
      public.lease_deposit_transaction_used(p_provider_id,NULL) AND NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_settlements WHERE authorization_id = permit.id AND transaction_id = p_provider_id
      )
      OR EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_evidence_events
        WHERE transaction_id = p_provider_id AND authorization_id <> permit.id
      )
      OR EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_returned_attempts
        WHERE transaction_id = p_provider_id AND authorization_id <> permit.id
      )
    )) THEN next_state := 'review'; END IF;
  END IF;
  IF p_outcome = 'blocked' AND public.lease_deposit_refund_dispatch_has_payment_activity(permit.id)
  THEN next_state := 'review'; END IF;

  UPDATE public.lease_deposit_refund_dispatches
  SET state = next_state,claim_token = NULL,claim_until = NULL,finished_at = now_at,
    next_attempt_at = CASE WHEN p_outcome = 'deferred' THEN now_at + interval '5 minutes'
      WHEN next_state = 'pending_approval' THEN now_at + interval '1 minute' ELSE now_at END,
    approval_id = CASE WHEN next_state = 'pending_approval' AND p_outcome = 'pending_approval' THEN p_provider_id ELSE approval_id END,
    transaction_id = CASE WHEN next_state = 'submitted' THEN p_provider_id ELSE transaction_id END,
    last_finished_token = p_claim_token,last_finished_outcome = p_outcome,last_finished_provider_id = p_provider_id
  WHERE authorization_id = permit.id;
  RETURN jsonb_build_object('outcome','finished','state',next_state);
END;
$$;

REVOKE ALL ON FUNCTION public.guard_lease_deposit_refund_dispatch_identity(),public.lease_deposit_refund_dispatch_has_payment_activity(uuid),
  public.lease_deposit_refund_dispatch_current(uuid),public.lease_deposit_refund_check_blocks_cancellation(uuid),
  public.stop_unstarted_lease_deposit_refund_dispatch(),
  public.get_lease_deposit_refund_dispatch(uuid,text,uuid),public.queue_lease_deposit_refund_dispatch(uuid,uuid,text,uuid,uuid),
  public.claim_lease_deposit_refund_dispatch(uuid,uuid,integer),public.begin_lease_deposit_refund_dispatch(uuid,uuid,uuid,uuid),
  public.finish_lease_deposit_refund_dispatch(uuid,uuid,uuid,uuid,text,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_lease_deposit_refund_dispatch(uuid,text,uuid),
  public.queue_lease_deposit_refund_dispatch(uuid,uuid,text,uuid,uuid),public.claim_lease_deposit_refund_dispatch(uuid,uuid,integer),
  public.begin_lease_deposit_refund_dispatch(uuid,uuid,uuid,uuid),public.finish_lease_deposit_refund_dispatch(uuid,uuid,uuid,uuid,text,uuid)
  TO service_role;
NOTIFY pgrst,'reload schema';
