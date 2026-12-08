-- A plan schedules the existing balance on one issued bill. Payments and
-- credits stay in the same ledger and are never duplicated into installments.
CREATE TABLE IF NOT EXISTS public.rent_payment_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id uuid NOT NULL REFERENCES public.rent_bills(id) ON DELETE RESTRICT,
  lease_id uuid NOT NULL REFERENCES public.leases(id) ON DELETE RESTRICT,
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  renter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  balance_at_proposal numeric(12,2) NOT NULL CHECK (balance_at_proposal >= 2 AND balance_at_proposal <= 60000000),
  cash_at_proposal numeric NOT NULL CHECK (cash_at_proposal >= 0 AND cash_at_proposal < 'Infinity'::numeric),
  credit_at_proposal numeric NOT NULL CHECK (credit_at_proposal >= 0 AND credit_at_proposal < 'Infinity'::numeric),
  first_due_on date NOT NULL CHECK (isfinite(first_due_on)),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','accepted','declined','withdrawn','stale')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_at timestamptz,
  CHECK ((status = 'proposed') = (decided_at IS NULL)),
  CHECK (landlord_id <> renter_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS rent_payment_plan_one_live ON public.rent_payment_plans (bill_id)
  WHERE status IN ('proposed','accepted');
CREATE INDEX IF NOT EXISTS rent_payment_plan_owner_recent ON public.rent_payment_plans (landlord_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS rent_payment_plan_renter_recent ON public.rent_payment_plans (renter_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS rent_payment_plan_bill ON public.rent_payment_plans (bill_id);
CREATE INDEX IF NOT EXISTS rent_payment_plan_lease ON public.rent_payment_plans (lease_id);

CREATE TABLE IF NOT EXISTS public.rent_payment_plan_installments (
  plan_id uuid NOT NULL REFERENCES public.rent_payment_plans(id) ON DELETE RESTRICT,
  sequence_no integer NOT NULL CHECK (sequence_no BETWEEN 1 AND 6),
  due_on date NOT NULL CHECK (isfinite(due_on)),
  amount numeric(12,2) NOT NULL CHECK (amount BETWEEN 1 AND 10000000),
  PRIMARY KEY (plan_id,sequence_no), UNIQUE (plan_id,due_on)
);
CREATE INDEX IF NOT EXISTS rent_payment_plan_installments_due ON public.rent_payment_plan_installments (due_on,plan_id);

ALTER TABLE public.rent_payment_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_payment_plan_installments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rent_payment_plans, public.rent_payment_plan_installments FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.rent_bill_plan_funding(p_bill_id uuid,p_as_of date)
RETURNS TABLE (cash numeric,credit numeric,balance numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT totals.cash, totals.credit, greatest(0,bill.amount-totals.cash-totals.credit)
  FROM public.rent_bills AS bill CROSS JOIN LATERAL (
    SELECT public.rent_bill_paid_total(bill.lease_id,bill.period_start,p_as_of) AS cash,
      public.rent_bill_credit_total(bill.id,p_as_of) AS credit
  ) AS totals WHERE bill.id = p_bill_id;
$$;

CREATE OR REPLACE FUNCTION public.rent_bill_plan_balance(p_bill_id uuid,p_as_of date)
RETURNS numeric LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT funding.balance FROM public.rent_bill_plan_funding(p_bill_id,p_as_of) AS funding;
$$;

CREATE OR REPLACE FUNCTION public.rent_payment_plan_bill_scope(p_bill_id uuid,p_today date)
RETURNS TABLE (renter_id uuid,can_propose boolean,can_continue boolean,unit_label text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT tenant.user_id,
    lease.status = 'active' AND active.seen AND (lease.end_date IS NULL OR lease.end_date >= p_today)
      AND (lease.terminated_at IS NULL OR (lease.terminated_at AT TIME ZONE 'Africa/Nairobi')::date >= p_today)
      AND EXISTS (SELECT 1 FROM public.landlord_palpluss_channels AS channel
        WHERE channel.landlord_id = bill.landlord_id AND channel.enabled AND channel.verified_at <= clock_timestamp()),
    active.seen, unit.unit_number
  FROM public.rent_bills AS bill
  JOIN public.leases AS lease ON lease.id = bill.lease_id AND lease.landlord_id = bill.landlord_id
    AND lease.tenant_id = bill.tenant_id AND lease.unit_id = bill.unit_id
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = bill.landlord_id
  JOIN public.units AS unit ON unit.id = bill.unit_id AND unit.landlord_id = bill.landlord_id
  CROSS JOIN LATERAL (SELECT tenant.status = 'active'
    AND public.rent_notice_actor_active(tenant.user_id) AND tenant.user_id <> bill.landlord_id
    AND public.rent_notice_actor_active(bill.landlord_id)
    AND public.rent_bill_matches_lease_dates(lease,bill.period_start,p_today) AS seen) AS active
  WHERE bill.id = p_bill_id AND bill.currency = 'KES' AND bill.period_start <= date_trunc('month',p_today::timestamp)::date
    AND bill.issued_at <= clock_timestamp()
    AND EXISTS (SELECT 1 FROM public.user_roles AS role
      WHERE role.user_id = bill.landlord_id AND role.role = 'landlord' AND role.is_active)
    AND (unit.building_id IS NULL OR EXISTS (SELECT 1 FROM public.buildings AS building
      WHERE building.id = unit.building_id AND building.landlord_id = bill.landlord_id));
$$;

CREATE OR REPLACE FUNCTION public.rent_payment_plan_bill_pending(p_lease_id uuid,p_period_start date)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts AS attempt WHERE attempt.lease_id = p_lease_id
    AND attempt.period_year = extract(year FROM p_period_start)::integer AND attempt.period_month = extract(month FROM p_period_start)::integer
    AND attempt.status IN ('initiating','pending','processing','review'));
$$;

CREATE OR REPLACE FUNCTION public.rent_payment_plan_proposal_current(
  p_plan public.rent_payment_plans,p_today date,p_renter_id uuid,p_can_propose boolean,p_cash numeric,p_credit numeric
)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT coalesce(p_can_propose,false) AND p_plan.renter_id IS NOT DISTINCT FROM p_renter_id
    AND p_plan.first_due_on >= p_today AND p_plan.cash_at_proposal IS NOT DISTINCT FROM p_cash
    AND p_plan.credit_at_proposal IS NOT DISTINCT FROM p_credit;
$$;

CREATE OR REPLACE FUNCTION public.rent_payment_plan_progress(p_plan public.rent_payment_plans,p_balance numeric)
RETURNS TABLE (installments jsonb,next_due_on date,next_amount numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('due_on',progress.due_on,'amount',progress.amount,
    'remaining',progress.remaining) ORDER BY progress.sequence_no),'[]'::jsonb),
    (array_agg(progress.due_on ORDER BY progress.sequence_no) FILTER (WHERE progress.remaining > 0))[1],
    (array_agg(progress.remaining ORDER BY progress.sequence_no) FILTER (WHERE progress.remaining > 0))[1]
  FROM (
    SELECT installment.sequence_no,installment.due_on,installment.amount,
      CASE WHEN p_plan.status <> 'accepted' THEN installment.amount ELSE greatest(0,least(installment.amount,
        sum(installment.amount) OVER (ORDER BY installment.sequence_no) - greatest(0,p_plan.balance_at_proposal-p_balance))) END AS remaining
    FROM public.rent_payment_plan_installments AS installment WHERE installment.plan_id = p_plan.id
  ) AS progress;
$$;

CREATE OR REPLACE FUNCTION public.rent_active_payment_plan(p_bill_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH dates AS (SELECT (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date AS today)
  SELECT jsonb_build_object('id',plan.id,'bill_id',plan.bill_id,'lease_id',plan.lease_id,
    'renter_id',plan.renter_id,'landlord_id',plan.landlord_id,'balance',funding.balance,'currency','KES',
    'accepted_at',plan.decided_at,'next_due_on',progress.next_due_on,'next_amount',progress.next_amount,
    'installments',progress.installments)
  FROM public.rent_payment_plans AS plan CROSS JOIN dates
  CROSS JOIN LATERAL public.rent_payment_plan_bill_scope(plan.bill_id,dates.today) AS scope
  CROSS JOIN LATERAL public.rent_bill_plan_funding(plan.bill_id,dates.today) AS funding
  CROSS JOIN LATERAL public.rent_payment_plan_progress(plan,funding.balance) AS progress
  WHERE plan.bill_id = p_bill_id AND plan.status = 'accepted' AND scope.can_continue
    AND scope.renter_id = plan.renter_id AND funding.balance > 0;
$$;

CREATE OR REPLACE FUNCTION public.rent_payment_plan_installment_input(p_value jsonb,p_today date)
RETURNS TABLE (sequence_no integer,due_on date,amount numeric)
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  item record;
  previous date;
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Choose two to six rent installments.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_value) NOT BETWEEN 2 AND 6 THEN
    RAISE EXCEPTION 'Choose two to six rent installments.' USING ERRCODE = '22023';
  END IF;
  FOR item IN SELECT entry.value,entry.ordinality FROM jsonb_array_elements(p_value) WITH ORDINALITY AS entry LOOP
    IF coalesce(item.value->>'due_on','') COLLATE "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      OR coalesce(item.value->>'amount','') COLLATE "C" !~ '^[0-9]{1,8}(\.[0-9]{1,2})?$' THEN
      RAISE EXCEPTION 'Enter a valid Nairobi date and exact KES amount for each installment.' USING ERRCODE = '22023';
    END IF;
    BEGIN
      due_on := (item.value->>'due_on')::date;
    EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
      RAISE EXCEPTION 'Enter a valid Nairobi date for each installment.' USING ERRCODE = '22023';
    END;
    amount := (item.value->>'amount')::numeric;
    sequence_no := item.ordinality;
    IF due_on < p_today OR due_on > p_today + 365 OR (previous IS NOT NULL AND due_on <= previous)
      OR amount NOT BETWEEN 1 AND 10000000 THEN
      RAISE EXCEPTION 'Use increasing installment dates within a year and amounts from KES 1 through KES 10,000,000.' USING ERRCODE = '22023';
    END IF;
    previous := due_on;
    RETURN NEXT;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.propose_rent_payment_plan(p_actor_id uuid,p_bill_id uuid,p_installments jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today date;
  bill public.rent_bills%ROWTYPE;
  plan public.rent_payment_plans%ROWTYPE;
  scope record;
  funding record;
  terms jsonb;
  amount numeric;
  first_due date;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  SELECT issued.* INTO bill FROM public.rent_bills AS issued JOIN public.leases AS lease ON lease.id = issued.lease_id
    AND lease.landlord_id = p_actor_id WHERE issued.id = p_bill_id AND issued.landlord_id = p_actor_id FOR UPDATE OF lease;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  -- Settlement, recording, credit application and checkout all use this lease lock.
  PERFORM 1 FROM public.tenants AS tenant WHERE tenant.id = bill.tenant_id FOR SHARE;
  today := (clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  SELECT * INTO scope FROM public.rent_payment_plan_bill_scope(p_bill_id,today);
  IF NOT FOUND OR NOT coalesce(scope.can_propose,false) THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO funding FROM public.rent_bill_plan_funding(p_bill_id,today);
  IF funding.balance NOT BETWEEN 2 AND 60000000 THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;

  SELECT * INTO plan FROM public.rent_payment_plans WHERE bill_id = p_bill_id AND status IN ('proposed','accepted');
  IF FOUND THEN
    IF plan.status = 'accepted' OR public.rent_payment_plan_proposal_current(plan,today,scope.renter_id,scope.can_propose,
      funding.cash,funding.credit) THEN RETURN jsonb_build_object('outcome','conflict','plan_id',plan.id); END IF;
    UPDATE public.rent_payment_plans SET status = 'stale',decided_at = clock_timestamp() WHERE id = plan.id;
  END IF;
  IF public.rent_payment_plan_bill_pending(bill.lease_id,bill.period_start) THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT jsonb_agg(to_jsonb(installment) ORDER BY installment.sequence_no),sum(installment.amount),min(installment.due_on)
  INTO terms,amount,first_due FROM public.rent_payment_plan_installment_input(p_installments,today) AS installment;
  IF amount IS DISTINCT FROM funding.balance THEN RETURN jsonb_build_object('outcome','stale'); END IF;

  INSERT INTO public.rent_payment_plans (bill_id,lease_id,landlord_id,renter_id,balance_at_proposal,cash_at_proposal,
    credit_at_proposal,first_due_on) VALUES (bill.id,bill.lease_id,bill.landlord_id,scope.renter_id,amount,funding.cash,funding.credit,first_due)
  RETURNING * INTO plan;
  INSERT INTO public.rent_payment_plan_installments (plan_id,sequence_no,due_on,amount)
  SELECT plan.id,installment.sequence_no,installment.due_on,installment.amount
  FROM jsonb_to_recordset(terms) AS installment(sequence_no integer,due_on date,amount numeric);
  RETURN jsonb_build_object('outcome','proposed','plan_id',plan.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.decide_rent_payment_plan(p_actor_id uuid,p_plan_id uuid,p_action text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today date;
  bill public.rent_bills%ROWTYPE;
  plan public.rent_payment_plans%ROWTYPE;
  scope record;
  funding record;
  decision text;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('accept','decline','withdraw')
    OR NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF p_action = 'withdraw' THEN PERFORM public.require_landlord_rent_actor(p_actor_id); END IF;
  SELECT issued.* INTO bill FROM public.rent_payment_plans AS request
  JOIN public.rent_bills AS issued ON issued.id = request.bill_id AND issued.landlord_id = request.landlord_id
  JOIN public.leases AS lease ON lease.id = issued.lease_id AND lease.landlord_id = issued.landlord_id
    AND lease.tenant_id = issued.tenant_id AND lease.unit_id = issued.unit_id
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = lease.landlord_id
  WHERE request.id = p_plan_id AND ((p_action = 'withdraw' AND request.landlord_id = p_actor_id)
    OR (p_action IN ('accept','decline') AND request.renter_id = p_actor_id AND tenant.user_id = p_actor_id))
  FOR UPDATE OF lease;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM 1 FROM public.tenants AS tenant WHERE tenant.id = bill.tenant_id AND tenant.created_by = bill.landlord_id
    AND (p_action = 'withdraw' OR tenant.user_id = p_actor_id) FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;

  today := (clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  SELECT * INTO STRICT plan FROM public.rent_payment_plans WHERE id = p_plan_id FOR UPDATE;
  decision := CASE p_action WHEN 'accept' THEN 'accepted' WHEN 'decline' THEN 'declined' ELSE 'withdrawn' END;
  IF plan.status <> 'proposed' THEN
    RETURN jsonb_build_object('outcome',CASE WHEN plan.status IN ('stale',decision) THEN plan.status ELSE 'conflict' END,
      'plan_id',plan.id);
  END IF;

  IF p_action = 'accept' THEN
    SELECT * INTO scope FROM public.rent_payment_plan_bill_scope(bill.id,today);
    SELECT * INTO funding FROM public.rent_bill_plan_funding(bill.id,today);
    IF NOT public.rent_payment_plan_proposal_current(plan,today,scope.renter_id,scope.can_propose,funding.cash,funding.credit) THEN
      decision := 'stale';
    ELSIF public.rent_payment_plan_bill_pending(bill.lease_id,bill.period_start) THEN
      RETURN jsonb_build_object('outcome','conflict','plan_id',plan.id);
    END IF;
  END IF;
  UPDATE public.rent_payment_plans SET status = decision,decided_at = clock_timestamp() WHERE id = plan.id;
  RETURN jsonb_build_object('outcome',decision,'plan_id',plan.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_rent_payment_plans(p_actor_id uuid,p_side text,p_bill_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today constant date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  plans jsonb;
  eligible_bills jsonb := '[]'::jsonb;
BEGIN
  IF p_side IS NULL OR p_side NOT IN ('landlord','tenant') OR NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN NULL; END IF;
  IF p_side = 'landlord' THEN PERFORM public.require_landlord_rent_actor(p_actor_id); END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id',item.id,'bill_id',item.bill_id,'lease_id',item.lease_id,
    'period',item.period,'unit_label',item.unit_label,'status',item.effective_status,'created_at',item.created_at,
    'balance',item.balance,'installments',item.installments,'next_due_on',item.next_due_on,'next_amount',item.next_amount)
    ORDER BY (item.effective_status IN ('proposed','accepted')) DESC,item.created_at DESC,item.id DESC),'[]'::jsonb) INTO plans
  FROM (
    SELECT plan.id,plan.bill_id,plan.lease_id,to_char(bill.period_start,'YYYY-MM') AS period,unit.unit_number AS unit_label,
      state.effective_status,
      plan.created_at,funding.balance,progress.installments,progress.next_due_on,progress.next_amount
    FROM public.rent_payment_plans AS plan
    JOIN public.rent_bills AS bill ON bill.id = plan.bill_id AND bill.landlord_id = plan.landlord_id
    JOIN public.leases AS lease ON lease.id = plan.lease_id AND lease.landlord_id = plan.landlord_id
      AND lease.tenant_id = bill.tenant_id AND lease.unit_id = bill.unit_id
    JOIN public.tenants AS tenant ON tenant.id = bill.tenant_id AND tenant.created_by = bill.landlord_id
    JOIN public.units AS unit ON unit.id = bill.unit_id AND unit.landlord_id = bill.landlord_id
    LEFT JOIN LATERAL public.rent_payment_plan_bill_scope(plan.bill_id,today) AS scope ON true
    CROSS JOIN LATERAL public.rent_bill_plan_funding(plan.bill_id,today) AS funding
    CROSS JOIN LATERAL public.rent_payment_plan_progress(plan,funding.balance) AS progress
    CROSS JOIN LATERAL (SELECT CASE WHEN plan.status = 'accepted' AND funding.balance = 0 THEN 'complete'
      WHEN plan.status = 'proposed' AND NOT public.rent_payment_plan_proposal_current(plan,today,scope.renter_id,
        scope.can_propose,funding.cash,funding.credit) THEN 'stale' ELSE plan.status END AS effective_status) AS state
    WHERE (p_bill_id IS NULL OR plan.bill_id = p_bill_id)
      AND ((p_side = 'landlord' AND plan.landlord_id = p_actor_id)
        OR (p_side = 'tenant' AND plan.renter_id = p_actor_id AND tenant.user_id = p_actor_id))
    ORDER BY (state.effective_status IN ('proposed','accepted')) DESC,plan.created_at DESC,plan.id DESC LIMIT 60
  ) AS item;

  IF p_side = 'landlord' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',item.id,'period',to_char(item.period_start,'YYYY-MM'),
      'unit_label',item.unit_label,'balance',item.balance) ORDER BY item.period_start DESC,item.id),'[]'::jsonb)
    INTO eligible_bills FROM (
      SELECT bill.id,bill.period_start,scope.unit_label,funding.balance
      FROM public.rent_bills AS bill
      CROSS JOIN LATERAL public.rent_payment_plan_bill_scope(bill.id,today) AS scope
      CROSS JOIN LATERAL public.rent_bill_plan_funding(bill.id,today) AS funding
      WHERE bill.landlord_id = p_actor_id AND (p_bill_id IS NULL OR bill.id = p_bill_id) AND scope.can_propose
        AND funding.balance BETWEEN 2 AND 60000000 AND NOT public.rent_payment_plan_bill_pending(bill.lease_id,bill.period_start)
        AND NOT EXISTS (SELECT 1 FROM public.rent_payment_plans AS plan WHERE plan.bill_id = bill.id AND (
          plan.status = 'accepted' OR (plan.status = 'proposed' AND public.rent_payment_plan_proposal_current(plan,today,
            scope.renter_id,scope.can_propose,funding.cash,funding.credit))))
      ORDER BY bill.period_start DESC,bill.id LIMIT 60
    ) AS item;
  END IF;
  RETURN jsonb_build_object('plans',plans,'eligible_bills',eligible_bills,'today',today);
END;
$$;

REVOKE ALL ON FUNCTION public.rent_bill_plan_funding(uuid,date),public.rent_bill_plan_balance(uuid,date),
  public.rent_payment_plan_bill_scope(uuid,date),public.rent_payment_plan_bill_pending(uuid,date),
  public.rent_payment_plan_proposal_current(public.rent_payment_plans,date,uuid,boolean,numeric,numeric),
  public.rent_payment_plan_progress(public.rent_payment_plans,numeric),public.rent_active_payment_plan(uuid),
  public.rent_payment_plan_installment_input(jsonb,date),public.get_rent_payment_plans(uuid,text,uuid),
  public.propose_rent_payment_plan(uuid,uuid,jsonb),public.decide_rent_payment_plan(uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_rent_payment_plans(uuid,text,uuid),public.propose_rent_payment_plan(uuid,uuid,jsonb),
  public.decide_rent_payment_plan(uuid,uuid,text) TO service_role;

NOTIFY pgrst, 'reload schema';
