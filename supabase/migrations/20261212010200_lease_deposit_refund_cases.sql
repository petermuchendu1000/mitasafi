-- Administrative case decisions are append-only and separate from payment evidence.
CREATE TABLE IF NOT EXISTS public.lease_deposit_refund_case_actions (
  id uuid PRIMARY KEY,
  action_order bigint GENERATED ALWAYS AS IDENTITY,
  authorization_id uuid NOT NULL REFERENCES public.lease_deposit_refund_authorizations(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  previous_id uuid REFERENCES public.lease_deposit_refund_case_actions(id) ON DELETE RESTRICT,
  decision text NOT NULL CHECK (decision IN ('follow_up','close_provider_handoff','close_internal_review')),
  note text NOT NULL CHECK (char_length(note) BETWEEN 8 AND 500 AND note = btrim(note)
    AND note !~* '(pp_(live|test)_(?=[A-Za-z0-9])|whsec_(?=[A-Za-z0-9])|bearer[[:space:]]+[A-Za-z0-9])'),
  basis_revision text NOT NULL CHECK (basis_revision COLLATE "C" ~ '^[a-f0-9]{32}$'),
  evidence_count bigint NOT NULL CHECK (evidence_count >= 0),
  monitoring_review boolean NOT NULL,
  dispatch_review_at timestamptz CHECK (isfinite(dispatch_review_at)),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(recorded_at))
);
CREATE INDEX IF NOT EXISTS lease_deposit_refund_case_action_order
  ON public.lease_deposit_refund_case_actions(authorization_id,action_order DESC);
CREATE INDEX IF NOT EXISTS lease_deposit_refund_case_evidence
  ON public.lease_deposit_refund_evidence_events(authorization_id,observed_at DESC,id DESC)
  WHERE decision = 'review';
ALTER TABLE public.lease_deposit_refund_case_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_deposit_refund_case_actions FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS guard_lease_deposit_refund_case_action ON public.lease_deposit_refund_case_actions;
CREATE TRIGGER guard_lease_deposit_refund_case_action BEFORE UPDATE OR DELETE
  ON public.lease_deposit_refund_case_actions FOR EACH ROW EXECUTE FUNCTION public.guard_lease_deposit_receipt();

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
    md5(jsonb_build_array(permit.id,evidence.total,monitor.review_at IS NOT NULL,extract(epoch FROM dispatch.review_at))::text),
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
    SELECT CASE job.state WHEN 'review' THEN job.finished_at
      WHEN 'pending_approval' THEN job.started_at ELSE job.claim_until END AS review_at
    FROM public.lease_deposit_refund_dispatches AS job
    WHERE job.authorization_id = permit.id AND (
      job.state = 'review' OR (job.state = 'sending' AND job.claim_until <= statement_timestamp())
      OR (job.state = 'pending_approval' AND NOT public.lease_deposit_refund_dispatch_current(job.authorization_id))
    )
      AND NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_returned_attempts AS proof WHERE proof.authorization_id = permit.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_settlements AS paid WHERE paid.authorization_id = permit.id
      )
  ) AS dispatch ON true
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
    WHERE job.state IN ('review','pending_approval') OR (job.state = 'sending' AND job.claim_until <= statement_timestamp())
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
    ),'[]'::jsonb))
  INTO result FROM public.lease_deposit_refund_case_snapshot(p_authorization_id) AS item;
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
  note_text text := btrim(p_note);
BEGIN
  PERFORM public.require_lease_deposit_refund_admin(p_actor_id);
  IF p_authorization_id IS NULL OR p_statement_id IS NULL OR p_request_id IS NULL
    OR p_request_id = '00000000-0000-0000-0000-000000000000'::uuid
    OR p_expected_revision IS NULL OR p_expected_revision COLLATE "C" !~ '^[a-f0-9]{32}$'
    OR p_action IS NULL OR p_action NOT IN ('follow_up','close_provider_handoff','close_internal_review')
    OR note_text IS NULL OR char_length(note_text) NOT BETWEEN 8 AND 500
    OR note_text ~* '(pp_(live|test)_(?=[A-Za-z0-9])|whsec_(?=[A-Za-z0-9])|bearer[[:space:]]+[A-Za-z0-9])'
  THEN RETURN jsonb_build_object('outcome','invalid'); END IF;
  -- Use the financial workflow's lease lock when reading a case decision basis.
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
    OR item.state = 'closed'
  THEN RETURN jsonb_build_object('outcome','conflict'); END IF;

  INSERT INTO public.lease_deposit_refund_case_actions(
    id,authorization_id,actor_id,previous_id,decision,note,basis_revision,evidence_count,monitoring_review,dispatch_review_at
  ) VALUES (
    p_request_id,p_authorization_id,p_actor_id,item.last_action_id,p_action,note_text,item.revision,
    item.evidence_count,item.monitoring_review,item.dispatch_review_at
  ) ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','conflict'); END IF;
  RETURN jsonb_build_object('outcome','recorded','id',p_request_id);
END;
$$;

REVOKE ALL ON FUNCTION public.lease_deposit_refund_case_snapshot(uuid),
  public.get_admin_lease_deposit_refund_cases(uuid,uuid,text,integer),
  public.get_admin_lease_deposit_refund_case(uuid,uuid,integer),
  public.record_admin_lease_deposit_refund_case_action(uuid,uuid,uuid,text,uuid,text,text,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_lease_deposit_refund_cases(uuid,uuid,text,integer),
  public.get_admin_lease_deposit_refund_case(uuid,uuid,integer),
  public.record_admin_lease_deposit_refund_case_action(uuid,uuid,uuid,text,uuid,text,text,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
