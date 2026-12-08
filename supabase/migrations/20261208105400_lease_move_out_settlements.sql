-- Agreement preserves one proposed disposition and its evidence. Its status
-- reflects review by the two parties and has no effect on collection or payout.
CREATE TABLE IF NOT EXISTS public.lease_move_out_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES public.leases(id) ON DELETE RESTRICT,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  renter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE RESTRICT,
  unit_label text NOT NULL CHECK (char_length(unit_label) BETWEEN 1 AND 200),
  ended_on date NOT NULL CHECK (isfinite(ended_on)),
  version integer NOT NULL CHECK (version BETWEEN 1 AND 25),
  previous_id uuid REFERENCES public.lease_move_out_statements(id) ON DELETE RESTRICT,
  draft_scope text NOT NULL CHECK (draft_scope COLLATE "C" ~ '^[a-f0-9]{64}$'),
  currency text NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
  held numeric(12,2) NOT NULL CHECK (held > 0 AND held < 'Infinity'::numeric),
  deductions numeric(12,2) NOT NULL CHECK (deductions BETWEEN 0 AND held),
  return_amount numeric(12,2) GENERATED ALWAYS AS (held-deductions) STORED,
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) <= 20),
  note text CHECK (char_length(note) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','changes_requested','agreed','superseded')),
  request_reason text CHECK (char_length(request_reason) BETWEEN 1 AND 500),
  published_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  decided_at timestamptz,
  UNIQUE (lease_id,version),
  UNIQUE (previous_id),
  CHECK ((version = 1) = (previous_id IS NULL)),
  CHECK ((status = 'proposed') = (decided_at IS NULL)),
  CHECK ((status IN ('changes_requested','superseded')) = (request_reason IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS lease_move_out_one_current
  ON public.lease_move_out_statements(lease_id) WHERE status <> 'superseded';
CREATE INDEX IF NOT EXISTS lease_move_out_renter
  ON public.lease_move_out_statements(renter_id,lease_id) WHERE status <> 'superseded';
CREATE INDEX IF NOT EXISTS lease_move_out_owner
  ON public.lease_move_out_statements(landlord_id,lease_id) WHERE status <> 'superseded';
ALTER TABLE public.lease_move_out_statements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_move_out_statements FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.guard_lease_move_out_statement()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND
    (to_jsonb(OLD) - ARRAY['status','request_reason','decided_at','return_amount'])
      = (to_jsonb(NEW) - ARRAY['status','request_reason','decided_at','return_amount'])
    AND ((OLD.status = 'proposed' AND NEW.status IN ('agreed','changes_requested'))
      OR (OLD.status = 'changes_requested' AND NEW.status = 'superseded'
        AND NEW.request_reason IS NOT DISTINCT FROM OLD.request_reason
        AND NEW.decided_at IS NOT DISTINCT FROM OLD.decided_at))
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'The shared move-out statement is immutable.' USING ERRCODE = '23514';
END;
$$;
DROP TRIGGER IF EXISTS guard_lease_move_out_statement ON public.lease_move_out_statements;
CREATE TRIGGER guard_lease_move_out_statement BEFORE UPDATE OR DELETE ON public.lease_move_out_statements
  FOR EACH ROW EXECUTE FUNCTION public.guard_lease_move_out_statement();

CREATE OR REPLACE FUNCTION public.lease_move_out_text(p_value text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path = ''
AS $$
  SELECT nullif(regexp_replace(replace(p_value,chr(13)||chr(10),chr(10)),'^[[:space:]]+|[[:space:]]+$','','g'),'');
$$;

CREATE OR REPLACE FUNCTION public.lease_move_out_items(p_items jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  item jsonb;
  normalized jsonb := '[]'::jsonb;
  category text;
  description text;
  amount numeric;
  evidence_reference text;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
  IF jsonb_array_length(p_items) > 20 THEN RETURN NULL; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR item - ARRAY['category','description','amount','evidence_reference'] <> '{}'::jsonb
      OR jsonb_typeof(item->'description') IS DISTINCT FROM 'string'
      OR jsonb_typeof(item->'amount') IS DISTINCT FROM 'number'
      OR (item ? 'evidence_reference' AND jsonb_typeof(item->'evidence_reference') NOT IN ('null','string'))
    THEN RETURN NULL; END IF;
    category := item->>'category';
    description := public.lease_move_out_text(item->>'description');
    amount := (item->>'amount')::numeric;
    evidence_reference := public.lease_move_out_text(item->>'evidence_reference');
    IF category IS NULL OR category NOT IN ('repairs','cleaning','keys','other')
      OR description IS NULL OR char_length(description) > 200 OR replace(description,chr(10),'') ~ '[[:cntrl:]]'
      OR amount <= 0 OR amount > 99999999.99 OR amount <> round(amount,2)
      OR (evidence_reference IS NOT NULL AND (evidence_reference COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9.#_/ -]{0,99}$'
        OR evidence_reference ~* '^www[.]' OR evidence_reference LIKE '%//%'))
    THEN RETURN NULL; END IF;
    normalized := normalized || jsonb_build_array(jsonb_build_object('category',category,'description',description,
      'amount',round(amount,2),'evidence_reference',evidence_reference));
  END LOOP;
  RETURN normalized;
END;
$$;

CREATE OR REPLACE FUNCTION public.lease_move_out_scope(p_lease_id uuid)
RETURNS TABLE (lease_id uuid,tenant_id uuid,renter_id uuid,landlord_id uuid,unit_id uuid,unit_label text,
  ended_on date,held numeric,currency text,blocked_reason text,draft_scope text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT tenancy.id,scope.tenant_id,scope.renter_id,scope.landlord_id,scope.unit_id,scope.unit_label,
    ending.ended_on,funds.held,funds.currency,
    CASE WHEN ending.ended_on IS NULL OR ending.ended_on > local_day.today THEN 'lease_open'
      WHEN scope.renter_id IS NULL OR scope.renter_id = scope.landlord_id OR NOT public.rent_notice_actor_active(scope.renter_id)
        THEN 'renter_unlinked'
      WHEN EXISTS (SELECT 1 FROM public.lease_deposit_payment_attempts AS attempt WHERE attempt.lease_id = tenancy.id
          AND (attempt.status IN ('initiating','pending','processing','review') OR attempt.review_reason IS NOT NULL))
        OR EXISTS (SELECT 1 FROM public.payments AS payment WHERE payment.lease_id = tenancy.id
          AND payment.payment_type IN ('deposit','deposit_refund') AND coalesce(payment.status,'pending') IN ('pending','disputed'))
        OR (proof.lease_id IS NOT NULL AND (payer.landlord_id,payer.renter_id,payer.tenant_id,payer.unit_id)
          IS DISTINCT FROM (scope.landlord_id,scope.renter_id,scope.tenant_id,scope.unit_id))
        THEN 'payment_review'
      WHEN funds.held <= 0 OR funds.currency IS NULL THEN 'no_held_balance' END,
    encode(sha256(convert_to(jsonb_build_array(tenancy.id,scope.landlord_id,scope.renter_id,scope.tenant_id,
      scope.unit_id,ending.ended_on,funds.held,funds.currency)::text,'UTF8')),'hex') AS draft_scope
  FROM public.leases AS tenancy
  JOIN LATERAL public.utility_lease_scope(tenancy.id) AS scope ON true
  LEFT JOIN public.lease_deposit_receipts AS proof ON proof.lease_id = tenancy.id
  LEFT JOIN public.lease_deposit_payment_attempts AS payer ON payer.id = proof.attempt_id
  CROSS JOIN LATERAL (SELECT (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date AS today) AS local_day
  CROSS JOIN LATERAL (SELECT CASE WHEN tenancy.status IN ('terminated','expired','renewed')
    AND (tenancy.terminated_at IS NULL OR (isfinite(tenancy.terminated_at) AND tenancy.terminated_at <= statement_timestamp()))
    THEN CASE WHEN tenancy.terminated_at IS NOT NULL THEN (tenancy.terminated_at AT TIME ZONE 'Africa/Nairobi')::date
      WHEN isfinite(tenancy.end_date) THEN tenancy.end_date END END AS ended_on) AS ending
  CROSS JOIN LATERAL (
    SELECT CASE WHEN tenancy.deposit_status IN ('held','partially_refunded') AND tenancy.deposit_amount > 0
        AND tenancy.deposit_amount < 'Infinity'::numeric AND coalesce(tenancy.deposit_refunded,0)
          BETWEEN 0 AND tenancy.deposit_amount
      THEN tenancy.deposit_amount-coalesce(tenancy.deposit_refunded,0) ELSE 0 END AS held,
      coalesce(proof.currency,CASE WHEN scope.unit_currency COLLATE "C" ~ '^[A-Z]{3}$' THEN scope.unit_currency END) AS currency
  ) AS funds
  WHERE tenancy.id = p_lease_id;
$$;

CREATE OR REPLACE FUNCTION public.lease_move_out_payload(statement public.lease_move_out_statements)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path = ''
AS $$
  SELECT jsonb_build_object('id',statement.id,'lease_id',statement.lease_id,'version',statement.version,
    'unit_label',statement.unit_label,'ended_on',statement.ended_on,
    'status',statement.status,'held',statement.held,'currency',statement.currency,'deductions',statement.deductions,
    'return_amount',statement.return_amount,'items',statement.items,'note',statement.note,
    'request_reason',statement.request_reason,'published_at',statement.published_at,'decided_at',statement.decided_at);
$$;

CREATE OR REPLACE FUNCTION public.get_lease_move_out_settlements(
  p_actor_id uuid,p_side text,p_lease_id uuid DEFAULT NULL,p_offset integer DEFAULT 0
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  IF p_side = 'landlord' THEN PERFORM public.require_landlord_rent_actor(p_actor_id);
  ELSIF p_side IS DISTINCT FROM 'tenant' OR NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN NULL; END IF;
  IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000
  THEN RAISE EXCEPTION 'Choose a valid move-out statement page.' USING ERRCODE = '22023'; END IF;
  IF p_lease_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.utility_lease_scope(p_lease_id) AS scope
    WHERE (p_side = 'landlord' AND scope.landlord_id = p_actor_id)
      OR (p_side = 'tenant' AND scope.renter_id = p_actor_id)) THEN RETURN NULL; END IF;

  WITH scoped AS MATERIALIZED (
    SELECT scope.*,latest.id AS latest_id,
      p_side = 'landlord' AND scope.blocked_reason IS NULL
        AND (latest.id IS NULL OR (latest.status = 'changes_requested' AND latest.version < 25)) AS can_publish
    FROM public.leases AS lease JOIN LATERAL public.lease_move_out_scope(lease.id) AS scope ON true
    LEFT JOIN public.lease_move_out_statements AS latest ON latest.lease_id = lease.id AND latest.status <> 'superseded'
    WHERE (p_lease_id IS NULL OR lease.id = p_lease_id)
      AND (latest.id IS NULL OR ROW(latest.landlord_id,latest.renter_id,latest.tenant_id,latest.unit_id)
        IS NOT DISTINCT FROM ROW(scope.landlord_id,scope.renter_id,scope.tenant_id,scope.unit_id))
      AND ((p_side = 'tenant' AND scope.renter_id = p_actor_id AND latest.id IS NOT NULL)
        OR (p_side = 'landlord' AND scope.landlord_id = p_actor_id
          AND (p_lease_id IS NOT NULL OR latest.id IS NOT NULL OR scope.ended_on IS NOT NULL)))
  ), page AS (
    SELECT scoped.lease_id,coalesce(latest.unit_label,scoped.unit_label) AS unit_label,
      coalesce(CASE WHEN NOT scoped.can_publish THEN latest.ended_on END,scoped.ended_on) AS ended_on,
      scoped.held,scoped.currency,scoped.blocked_reason,scoped.can_publish,
      CASE WHEN p_side = 'landlord' AND scoped.blocked_reason IS NULL THEN scoped.draft_scope END AS draft_scope,
      coalesce(latest.status = 'agreed' AND latest.return_amount > 0 AND (scoped.blocked_reason IS NOT NULL
        OR ROW(latest.held,latest.currency,latest.ended_on) IS DISTINCT FROM
          ROW(scoped.held,scoped.currency,scoped.ended_on)),false) AS refund_needs_review,
      public.lease_move_out_payload(latest) AS latest
    FROM scoped LEFT JOIN public.lease_move_out_statements AS latest ON latest.id = scoped.latest_id
    ORDER BY ended_on DESC NULLS LAST,lease_id DESC LIMIT 25 OFFSET p_offset
  ), history AS (
    SELECT statement.* FROM scoped
    JOIN public.lease_move_out_statements AS statement ON statement.lease_id = scoped.lease_id
      AND ROW(statement.landlord_id,statement.renter_id,statement.tenant_id,statement.unit_id)
        IS NOT DISTINCT FROM ROW(scoped.landlord_id,scoped.renter_id,scoped.tenant_id,scoped.unit_id)
    WHERE p_lease_id IS NOT NULL
    ORDER BY statement.version DESC LIMIT 25
  )
  SELECT jsonb_build_object('count',(SELECT count(*) FROM scoped),
    'rows',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY ended_on DESC NULLS LAST,lease_id DESC) FROM page),'[]'::jsonb),
    'history',coalesce((SELECT jsonb_agg(public.lease_move_out_payload(history) ORDER BY version DESC) FROM history),'[]'::jsonb))
    INTO result;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.publish_lease_move_out_settlement(
  p_actor_id uuid,p_lease_id uuid,p_expected_held numeric,p_items jsonb,p_draft_scope text,
  p_note text DEFAULT NULL,p_previous_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  scope record;
  previous public.lease_move_out_statements%ROWTYPE;
  items jsonb;
  note text := public.lease_move_out_text(p_note);
  total numeric;
  statement_id uuid;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  items := public.lease_move_out_items(p_items);
  IF p_draft_scope IS NULL OR p_draft_scope COLLATE "C" !~ '^[a-f0-9]{64}$'
    OR p_expected_held IS NULL OR p_expected_held <= 0 OR p_expected_held > 99999999.99
    OR p_expected_held <> round(p_expected_held,2) OR items IS NULL OR char_length(note) > 500
    OR replace(note,chr(10),'') ~ '[[:cntrl:]]'
  THEN RETURN jsonb_build_object('outcome','invalid'); END IF;
  SELECT coalesce(sum((item->>'amount')::numeric),0) INTO total FROM jsonb_array_elements(items) AS item;
  IF total > p_expected_held THEN RETURN jsonb_build_object('outcome','invalid'); END IF;

  PERFORM 1 FROM public.leases WHERE id = p_lease_id AND landlord_id = p_actor_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM 1 FROM public.leases AS lease JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
    JOIN public.units AS unit ON unit.id = lease.unit_id WHERE lease.id = p_lease_id FOR SHARE OF tenant,unit;
  SELECT * INTO scope FROM public.lease_move_out_scope(p_lease_id) WHERE landlord_id = p_actor_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO previous FROM public.lease_move_out_statements WHERE lease_id = p_lease_id AND status <> 'superseded';
  IF previous.id IS NOT NULL AND ROW(previous.landlord_id,previous.renter_id,previous.tenant_id,previous.unit_id)
    IS DISTINCT FROM ROW(scope.landlord_id,scope.renter_id,scope.tenant_id,scope.unit_id)
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF previous.id IS NOT NULL AND previous.previous_id IS NOT DISTINCT FROM p_previous_id
    AND ROW(previous.held,previous.items,previous.note,previous.draft_scope)
      IS NOT DISTINCT FROM ROW(p_expected_held,items,note,p_draft_scope)
  THEN RETURN jsonb_build_object('outcome','duplicate','id',previous.id); END IF;
  IF (previous.id IS NOT NULL AND (previous.status <> 'changes_requested' OR previous.version >= 25
      OR previous.id IS DISTINCT FROM p_previous_id))
    OR (previous.id IS NULL AND p_previous_id IS NOT NULL) THEN RETURN jsonb_build_object('outcome','conflict'); END IF;
  IF scope.blocked_reason IS NOT NULL THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF scope.held IS DISTINCT FROM p_expected_held OR scope.draft_scope IS DISTINCT FROM p_draft_scope
  THEN RETURN jsonb_build_object('outcome','changed'); END IF;
  IF previous.id IS NOT NULL THEN
    UPDATE public.lease_move_out_statements SET status = 'superseded' WHERE id = previous.id;
  END IF;
  INSERT INTO public.lease_move_out_statements(lease_id,tenant_id,renter_id,landlord_id,unit_id,unit_label,ended_on,
    version,previous_id,draft_scope,currency,held,deductions,items,note)
  VALUES (scope.lease_id,scope.tenant_id,scope.renter_id,scope.landlord_id,scope.unit_id,scope.unit_label,scope.ended_on,
    coalesce(previous.version,0)+1,previous.id,p_draft_scope,scope.currency,scope.held,total,items,note) RETURNING id INTO statement_id;
  RETURN jsonb_build_object('outcome','proposed','id',statement_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.decide_lease_move_out_settlement(
  p_actor_id uuid,p_statement_id uuid,p_action text,p_reason text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  statement public.lease_move_out_statements%ROWTYPE;
  scope record;
  reason text := public.lease_move_out_text(p_reason);
  new_status text;
BEGIN
  IF NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF p_action IS NULL OR p_action NOT IN ('accept','request_changes')
    OR (p_action = 'accept' AND reason IS NOT NULL)
    OR (p_action = 'request_changes' AND (reason IS NULL OR char_length(reason) > 500 OR replace(reason,chr(10),'') ~ '[[:cntrl:]]'))
  THEN RETURN jsonb_build_object('outcome','invalid'); END IF;

  SELECT * INTO statement FROM public.lease_move_out_statements WHERE id = p_statement_id AND renter_id = p_actor_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM 1 FROM public.leases WHERE id = statement.lease_id FOR UPDATE;
  PERFORM 1 FROM public.leases AS lease JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
    JOIN public.units AS unit ON unit.id = lease.unit_id WHERE lease.id = statement.lease_id FOR SHARE OF tenant,unit;
  SELECT * INTO scope FROM public.lease_move_out_scope(statement.lease_id) WHERE landlord_id = statement.landlord_id
    AND renter_id = p_actor_id AND tenant_id = statement.tenant_id AND unit_id = statement.unit_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO STRICT statement FROM public.lease_move_out_statements WHERE id = p_statement_id;
  new_status := CASE p_action WHEN 'accept' THEN 'agreed' ELSE 'changes_requested' END;
  IF statement.status = new_status AND statement.request_reason IS NOT DISTINCT FROM reason
  THEN RETURN jsonb_build_object('outcome',new_status,'id',statement.id); END IF;
  IF statement.status <> 'proposed' THEN RETURN jsonb_build_object('outcome','conflict'); END IF;
  IF p_action = 'accept' AND (scope.blocked_reason IS NOT NULL OR
    ROW(statement.held,statement.currency,statement.ended_on) IS DISTINCT FROM ROW(scope.held,scope.currency,scope.ended_on))
  THEN RETURN jsonb_build_object('outcome','changed'); END IF;
  UPDATE public.lease_move_out_statements SET status = new_status,request_reason = reason,decided_at = clock_timestamp()
  WHERE id = statement.id;
  RETURN jsonb_build_object('outcome',new_status,'id',statement.id);
END;
$$;

REVOKE ALL ON FUNCTION public.guard_lease_move_out_statement(),public.lease_move_out_text(text),
  public.lease_move_out_items(jsonb),public.lease_move_out_scope(uuid),
  public.lease_move_out_payload(public.lease_move_out_statements),
  public.get_lease_move_out_settlements(uuid,text,uuid,integer),
  public.publish_lease_move_out_settlement(uuid,uuid,numeric,jsonb,text,text,uuid),
  public.decide_lease_move_out_settlement(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_lease_move_out_settlements(uuid,text,uuid,integer),
  public.publish_lease_move_out_settlement(uuid,uuid,numeric,jsonb,text,text,uuid),
  public.decide_lease_move_out_settlement(uuid,uuid,text,text) TO service_role;
NOTIFY pgrst, 'reload schema';
