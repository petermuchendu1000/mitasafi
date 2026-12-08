-- Fixed amounts can repeat for the original approved occupancy. Meter
-- readings are entered separately for the month in which they were taken.
CREATE TABLE IF NOT EXISTS public.utility_fixed_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES public.leases(id) ON DELETE RESTRICT,
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  renter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE RESTRICT,
  category text NOT NULL CHECK (category IN ('water','electricity','garbage','internet')),
  amount numeric(12,2) NOT NULL CHECK (amount BETWEEN 1 AND 10000000),
  due_day int NOT NULL CHECK (due_day BETWEEN 1 AND 28),
  starts_on date NOT NULL CHECK (starts_on BETWEEN DATE '2000-01-01' AND DATE '2099-12-01' AND extract(day FROM starts_on) = 1),
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (lease_id,category)
);
CREATE INDEX IF NOT EXISTS utility_schedules_ownership ON public.utility_fixed_schedules (landlord_id,lease_id);
CREATE INDEX IF NOT EXISTS utility_schedules_active ON public.utility_fixed_schedules (starts_on,lease_id,category) WHERE enabled;
CREATE INDEX IF NOT EXISTS utility_scheduled_period_lookup ON public.utility_invoices (lease_id,category,period_start);
ALTER TABLE public.utility_fixed_schedules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.utility_fixed_schedules FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.save_utility_fixed_schedule(p_actor_id uuid,p_lease_id uuid,p_category text,p_amount numeric,p_due_day integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  first_month constant date := (date_trunc('month',statement_timestamp() AT TIME ZONE 'Africa/Nairobi') + interval '1 month')::date;
  scope record;
  saved uuid;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF p_category IS NULL OR p_category NOT IN ('water','electricity','garbage','internet')
    OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 10000000 OR p_amount <> round(p_amount,2)
    OR p_due_day IS NULL OR p_due_day NOT BETWEEN 1 AND 28 OR first_month > DATE '2099-12-01' THEN
    RETURN jsonb_build_object('outcome','invalid');
  END IF;

  PERFORM 1 FROM public.leases WHERE id = p_lease_id AND landlord_id = p_actor_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO scope FROM public.utility_lease_scope(p_lease_id) AS lease
  WHERE lease.landlord_id = p_actor_id AND lease.is_current AND lease.unit_currency = 'KES'
    AND lease.renter_id IS DISTINCT FROM p_actor_id AND public.rent_notice_actor_active(lease.renter_id)
    AND (lease.end_date IS NULL OR lease.end_date >= first_month)
    AND (lease.terminated_at IS NULL OR (lease.terminated_at AT TIME ZONE 'Africa/Nairobi')::date >= first_month);
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;

  INSERT INTO public.utility_fixed_schedules (lease_id,landlord_id,tenant_id,renter_id,unit_id,category,amount,due_day,starts_on)
  VALUES (scope.lease_id,p_actor_id,scope.tenant_id,scope.renter_id,scope.unit_id,p_category,p_amount,p_due_day,first_month)
  ON CONFLICT (lease_id,category) DO UPDATE SET landlord_id = excluded.landlord_id, tenant_id = excluded.tenant_id,
    renter_id = excluded.renter_id,unit_id = excluded.unit_id,amount = excluded.amount,due_day = excluded.due_day,
    starts_on = CASE WHEN utility_fixed_schedules.enabled
      AND ROW(utility_fixed_schedules.landlord_id,utility_fixed_schedules.tenant_id,utility_fixed_schedules.renter_id,
        utility_fixed_schedules.unit_id,utility_fixed_schedules.amount,utility_fixed_schedules.due_day)
      IS NOT DISTINCT FROM ROW(excluded.landlord_id,excluded.tenant_id,excluded.renter_id,excluded.unit_id,excluded.amount,excluded.due_day)
      THEN utility_fixed_schedules.starts_on ELSE excluded.starts_on END,
    enabled = true,updated_at = clock_timestamp()
  RETURNING id INTO saved;
  RETURN jsonb_build_object('outcome','saved','id',saved);
END;
$$;

CREATE OR REPLACE FUNCTION public.stop_utility_fixed_schedule(p_actor_id uuid,p_schedule_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  saved uuid;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  PERFORM 1 FROM public.utility_fixed_schedules AS schedule
  JOIN public.leases AS lease ON lease.id = schedule.lease_id AND lease.landlord_id = p_actor_id
  WHERE schedule.id = p_schedule_id AND schedule.landlord_id = p_actor_id FOR UPDATE OF lease;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  UPDATE public.utility_fixed_schedules SET enabled = false, updated_at = clock_timestamp()
  WHERE id = p_schedule_id AND landlord_id = p_actor_id RETURNING id INTO saved;
  IF saved IS NULL THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  RETURN jsonb_build_object('outcome','stopped','id',saved);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_utility_fixed_schedules(
  p_actor_id uuid,p_lease_id uuid DEFAULT NULL,p_offset integer DEFAULT 0
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  schedules jsonb;
  total bigint;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000 THEN
    RAISE EXCEPTION 'Choose a valid schedule offset.' USING ERRCODE = '22023';
  END IF;
  WITH visible AS MATERIALIZED (SELECT schedule.*,lease.unit_label,coalesce(lease.is_current AND lease.unit_currency = 'KES'
      AND lease.renter_id = schedule.renter_id AND lease.tenant_id = schedule.tenant_id
      AND lease.unit_id = schedule.unit_id AND public.rent_notice_actor_active(lease.renter_id),false) AS current_occupancy
    FROM public.utility_fixed_schedules AS schedule
    CROSS JOIN LATERAL public.utility_lease_scope(schedule.lease_id) AS lease
    WHERE schedule.landlord_id = p_actor_id AND lease.landlord_id = p_actor_id
      AND (p_lease_id IS NULL OR schedule.lease_id = p_lease_id))
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',record.id,'lease_id',record.lease_id,'category',record.category,
    'unit_label',record.unit_label,'amount',record.amount,'due_day',record.due_day,'starts_on',record.starts_on,
    'enabled',record.enabled,'current_occupancy',record.current_occupancy)
    ORDER BY record.enabled DESC,record.updated_at DESC,record.id),'[]'::jsonb),
    (SELECT count(*) FROM visible) INTO schedules,total
  FROM (SELECT * FROM visible ORDER BY enabled DESC,updated_at DESC,id LIMIT 25 OFFSET p_offset) AS record;
  RETURN jsonb_build_object('count',total,'schedules',schedules,'eligible_leases',
    coalesce(public.get_utility_invoices(p_actor_id,'landlord',1,0,p_lease_id)->'eligible_leases','[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.issue_due_utility_invoices(p_limit integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  invoice_month constant date := date_trunc('month',statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  candidate record;
  schedule public.utility_fixed_schedules%ROWTYPE;
  result jsonb;
  processed integer := 0;
  issued integer := 0;
  remaining boolean := false;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Choose a batch size between 1 and 100.' USING ERRCODE = '22023';
  END IF;
  IF NOT pg_try_advisory_xact_lock(262121050,1) THEN
    RETURN jsonb_build_object('processed',0,'issued',0,'remaining',true);
  END IF;

  FOR candidate IN SELECT plan.id FROM public.utility_fixed_schedules AS plan
    JOIN public.leases AS lease ON lease.id = plan.lease_id AND lease.landlord_id = plan.landlord_id
    CROSS JOIN LATERAL public.utility_lease_scope(plan.lease_id) AS scope
    WHERE plan.enabled AND plan.starts_on <= invoice_month AND scope.is_current AND scope.unit_currency = 'KES'
      AND scope.tenant_id = plan.tenant_id AND scope.renter_id = plan.renter_id AND scope.unit_id = plan.unit_id
      AND public.rent_notice_actor_active(plan.renter_id) AND public.admin_audit_live_profile(plan.landlord_id)
      AND EXISTS (SELECT 1 FROM public.user_roles AS role WHERE role.user_id = plan.landlord_id AND role.role = 'landlord' AND role.is_active)
      AND NOT EXISTS (SELECT 1 FROM public.utility_invoices AS bill
        WHERE bill.lease_id = plan.lease_id AND bill.category = plan.category AND bill.period_start = invoice_month)
    ORDER BY plan.lease_id,plan.category LIMIT (p_limit+1) FOR UPDATE OF lease SKIP LOCKED
  LOOP
    IF processed >= p_limit THEN remaining := true; EXIT; END IF;
    processed := processed + 1;
    SELECT * INTO schedule FROM public.utility_fixed_schedules WHERE id = candidate.id AND enabled
      AND starts_on <= invoice_month FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;
    PERFORM 1 FROM public.tenants WHERE id = schedule.tenant_id AND user_id = schedule.renter_id FOR SHARE;
    IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.utility_lease_scope(schedule.lease_id) AS scope
      WHERE scope.is_current AND scope.landlord_id = schedule.landlord_id AND scope.unit_id = schedule.unit_id
        AND scope.tenant_id = schedule.tenant_id AND scope.renter_id = schedule.renter_id)
      OR EXISTS (SELECT 1 FROM public.utility_invoices AS bill WHERE bill.lease_id = schedule.lease_id
        AND bill.category = schedule.category AND bill.period_start = invoice_month)
    THEN CONTINUE; END IF;

    result := public.issue_utility_invoice(schedule.landlord_id,schedule.lease_id,schedule.category,
      invoice_month,invoice_month + schedule.due_day - 1,jsonb_build_object('amount',schedule.amount));
    IF result->>'outcome' = 'issued' THEN issued := issued + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('processed',processed,'issued',issued,'remaining',remaining);
END;
$$;

REVOKE ALL ON FUNCTION public.save_utility_fixed_schedule(uuid,uuid,text,numeric,integer),
  public.stop_utility_fixed_schedule(uuid,uuid),public.get_utility_fixed_schedules(uuid,uuid,integer),public.issue_due_utility_invoices(integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.save_utility_fixed_schedule(uuid,uuid,text,numeric,integer),
  public.stop_utility_fixed_schedule(uuid,uuid),public.get_utility_fixed_schedules(uuid,uuid,integer),public.issue_due_utility_invoices(integer)
  TO service_role;
NOTIFY pgrst, 'reload schema';
