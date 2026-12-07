-- These cases track provider-assisted reversals. The original receipt and
-- payment ledger are never mutated by a request or case transition.
CREATE TABLE IF NOT EXISTS public.tenant_rent_reversal_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL UNIQUE REFERENCES public.tenant_rent_receipts(attempt_id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (reason IN ('duplicate', 'wrong_amount', 'unrecognized', 'other'))
);

CREATE TABLE IF NOT EXISTS public.tenant_rent_reversal_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.tenant_rent_reversal_requests(id) ON DELETE RESTRICT,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('requested', 'submitted', 'closed')),
  case_reference text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(created_at)),
  UNIQUE (request_id, action),
  CHECK (
    (action = 'submitted' AND case_reference IS NOT NULL
      AND case_reference COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$')
    OR (action <> 'submitted' AND case_reference IS NULL)
  )
);

ALTER TABLE public.tenant_rent_reversal_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_rent_reversal_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tenant_rent_reversal_requests, public.tenant_rent_reversal_events
  FROM PUBLIC, anon, authenticated, service_role;

-- A submitted provider case puts remaining credit on hold. An internal closure
-- does not establish that money stayed or returned. The case update's lease
-- lock serializes this evidence with new credit applications.
CREATE OR REPLACE FUNCTION public.rent_credit_reversal_submitted(p_attempt_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tenant_rent_reversal_requests AS request
    JOIN public.tenant_rent_reversal_events AS event ON event.request_id = request.id AND event.action = 'submitted'
    WHERE request.attempt_id = p_attempt_id
  );
$$;
REVOKE ALL ON FUNCTION public.rent_credit_reversal_submitted(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_tenant_rent_reversal(p_actor_id uuid, p_attempt_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH scope AS MATERIALIZED (
    SELECT public.get_tenant_rent_payment_receipt(p_actor_id, p_attempt_id) AS receipt
  )
  SELECT jsonb_build_object(
    'attempt_id', attempt.id,
    'can_request', attempt.actor_id IS NOT DISTINCT FROM p_actor_id,
    'can_manage', attempt.landlord_id IS NOT DISTINCT FROM p_actor_id AND ownership.current_landlord,
    'attempt_started_at', attempt.created_at,
    'amount', scope.receipt->'amount', 'currency', scope.receipt->'currency', 'paid_on', scope.receipt->'paid_on',
    'provider_transaction_id', CASE WHEN request.id IS NOT NULL
      AND attempt.landlord_id = p_actor_id AND ownership.current_landlord THEN attempt.provider_transaction_id END,
    'merchant_reference', CASE WHEN request.id IS NOT NULL
      AND attempt.landlord_id = p_actor_id AND ownership.current_landlord THEN attempt.merchant_reference END,
    'request', CASE WHEN request.id IS NOT NULL THEN jsonb_build_object(
      'id', request.id, 'reason', request.reason,
      'status', CASE WHEN events.closed_at IS NOT NULL THEN 'closed'
        WHEN events.submitted_at IS NOT NULL THEN 'submitted' ELSE 'requested' END,
      'requested_at', events.requested_at, 'submitted_at', events.submitted_at, 'closed_at', events.closed_at,
      'case_reference', CASE WHEN attempt.landlord_id = p_actor_id AND ownership.current_landlord
        THEN events.case_reference END,
      'history', events.history
    ) END
  )
  FROM scope
  JOIN public.tenant_rent_payment_attempts AS attempt ON attempt.id = p_attempt_id
  CROSS JOIN LATERAL (
    SELECT EXISTS (SELECT 1 FROM public.leases AS lease
      WHERE lease.id = attempt.lease_id AND lease.landlord_id = p_actor_id)
      AND EXISTS (SELECT 1 FROM public.user_roles AS role
        WHERE role.user_id = p_actor_id AND role.role = 'landlord' AND role.is_active) AS current_landlord
  ) AS ownership
  LEFT JOIN public.tenant_rent_reversal_requests AS request ON request.attempt_id = attempt.id
  LEFT JOIN LATERAL (
    SELECT max(event.created_at) FILTER (WHERE event.action = 'requested') AS requested_at,
      max(event.created_at) FILTER (WHERE event.action = 'submitted') AS submitted_at,
      max(event.created_at) FILTER (WHERE event.action = 'closed') AS closed_at,
      max(event.case_reference) AS case_reference,
      jsonb_agg(jsonb_build_object('id', event.id, 'action', event.action, 'created_at', event.created_at)
        ORDER BY CASE event.action WHEN 'requested' THEN 1 WHEN 'submitted' THEN 2 ELSE 3 END) AS history
    FROM public.tenant_rent_reversal_events AS event WHERE event.request_id = request.id
  ) AS events ON request.id IS NOT NULL
  WHERE scope.receipt IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.request_tenant_rent_reversal(p_actor_id uuid, p_attempt_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  access jsonb;
  new_request_id uuid;
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('duplicate', 'wrong_amount', 'unrecognized', 'other') THEN
    RETURN NULL;
  END IF;
  access := public.get_tenant_rent_reversal(p_actor_id, p_attempt_id);
  IF access->>'can_request' IS DISTINCT FROM 'true' THEN RETURN NULL; END IF;

  INSERT INTO public.tenant_rent_reversal_requests (attempt_id, reason)
  VALUES (p_attempt_id, p_reason) ON CONFLICT (attempt_id) DO NOTHING RETURNING id INTO new_request_id;
  IF new_request_id IS NOT NULL THEN
    INSERT INTO public.tenant_rent_reversal_events (request_id, actor_id, action)
    VALUES (new_request_id, p_actor_id, 'requested');
  END IF;
  RETURN public.get_tenant_rent_reversal(p_actor_id, p_attempt_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.update_tenant_rent_reversal(
  p_actor_id uuid, p_attempt_id uuid, p_action text, p_case_reference text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  access jsonb;
  locked_request_id uuid;
  saved_case_reference text;
  case_code text := btrim(p_case_reference);
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('submitted', 'closed')
    OR (p_action = 'submitted' AND (case_code IS NULL OR case_code COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$'))
    OR (p_action = 'closed' AND p_case_reference IS NOT NULL) THEN
    RETURN NULL;
  END IF;
  access := public.get_tenant_rent_reversal(p_actor_id, p_attempt_id);
  IF access->>'can_manage' IS DISTINCT FROM 'true' OR access->'request' IS NOT DISTINCT FROM 'null'::jsonb THEN
    RETURN NULL;
  END IF;

  -- A transfer serializes against owner transitions. Check ownership again
  -- once the lease and case are locked before appending an event.
  PERFORM 1 FROM public.leases AS lease
  JOIN public.tenant_rent_payment_attempts AS attempt ON attempt.lease_id = lease.id
  WHERE attempt.id = p_attempt_id AND lease.landlord_id = p_actor_id FOR SHARE OF lease;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT request.id INTO locked_request_id FROM public.tenant_rent_reversal_requests AS request
  WHERE request.attempt_id = p_attempt_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  access := public.get_tenant_rent_reversal(p_actor_id, p_attempt_id);
  IF access->>'can_manage' IS DISTINCT FROM 'true' THEN RETURN NULL; END IF;

  IF p_action = 'submitted' THEN
    SELECT event.case_reference INTO saved_case_reference FROM public.tenant_rent_reversal_events AS event
    WHERE event.request_id = locked_request_id AND event.action = 'submitted';
    IF FOUND THEN
      RETURN CASE WHEN saved_case_reference = case_code THEN access END;
    END IF;
    IF access->'request'->>'status' = 'closed' THEN RETURN NULL; END IF;
  ELSIF access->'request'->>'status' = 'closed' THEN
    RETURN access;
  END IF;

  INSERT INTO public.tenant_rent_reversal_events (request_id, actor_id, action, case_reference)
  VALUES (locked_request_id, p_actor_id, p_action, case_code);
  RETURN public.get_tenant_rent_reversal(p_actor_id, p_attempt_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.list_landlord_rent_reversals(
  p_actor_id uuid, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0, p_status text DEFAULT NULL
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH matching AS MATERIALIZED (
    SELECT request.id, request.attempt_id,
      CASE WHEN closed.id IS NOT NULL THEN 2 WHEN submitted.id IS NOT NULL THEN 1 ELSE 0 END AS priority,
      CASE WHEN closed.id IS NOT NULL THEN closed.created_at END AS closed_at,
      attempt.created_at AS attempt_started_at
    FROM public.tenant_rent_payment_attempts AS attempt
    JOIN public.leases AS lease ON lease.id = attempt.lease_id AND lease.landlord_id = p_actor_id
    JOIN public.tenant_rent_reversal_requests AS request ON request.attempt_id = attempt.id
    LEFT JOIN public.tenant_rent_reversal_events AS submitted ON submitted.request_id = request.id AND submitted.action = 'submitted'
    LEFT JOIN public.tenant_rent_reversal_events AS closed ON closed.request_id = request.id AND closed.action = 'closed'
    WHERE attempt.landlord_id = p_actor_id AND public.admin_audit_live_profile(p_actor_id)
      AND EXISTS (SELECT 1 FROM public.user_roles AS role
        WHERE role.user_id = p_actor_id AND role.role = 'landlord' AND role.is_active)
      AND (p_status IS NULL OR p_status = 'all' OR (p_status = 'open' AND closed.id IS NULL)
        OR (p_status = 'closed' AND closed.id IS NOT NULL))
  ), page AS (
    SELECT * FROM matching ORDER BY priority, closed_at DESC NULLS LAST, attempt_started_at, id
    LIMIT greatest(1, least(coalesce(p_limit, 30), 100)) OFFSET greatest(0, coalesce(p_offset, 0))
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM matching),
    'items', coalesce(jsonb_agg(public.get_tenant_rent_reversal(p_actor_id, page.attempt_id)
      ORDER BY page.priority, page.closed_at DESC NULLS LAST, page.attempt_started_at, page.id), '[]'::jsonb))
  FROM page;
$$;

REVOKE ALL ON FUNCTION public.get_tenant_rent_reversal(uuid, uuid),
  public.request_tenant_rent_reversal(uuid, uuid, text), public.update_tenant_rent_reversal(uuid, uuid, text, text),
  public.list_landlord_rent_reversals(uuid, integer, integer, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_tenant_rent_reversal(uuid, uuid),
  public.request_tenant_rent_reversal(uuid, uuid, text), public.update_tenant_rent_reversal(uuid, uuid, text, text),
  public.list_landlord_rent_reversals(uuid, integer, integer, text) TO service_role;

NOTIFY pgrst, 'reload schema';
