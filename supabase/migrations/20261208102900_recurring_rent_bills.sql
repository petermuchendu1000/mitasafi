-- Monthly rent bills freeze the lease terms that apply when the bill is issued.
-- Existing payments remain the receipt ledger. For a bill, allocations are
-- confirmed rent receipts on the exact same lease and calendar month.

CREATE TABLE IF NOT EXISTS public.landlord_rent_billing (
  landlord_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  starts_on date NOT NULL CHECK (isfinite(starts_on) AND EXTRACT(DAY FROM starts_on) = 1),
  activated_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE IF NOT EXISTS public.rent_bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  lease_id uuid NOT NULL REFERENCES public.leases(id) ON DELETE RESTRICT,
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE RESTRICT,
  period_start date NOT NULL CHECK (isfinite(period_start) AND EXTRACT(DAY FROM period_start) = 1),
  due_on date NOT NULL CHECK (due_on >= period_start AND due_on < period_start + interval '1 month'),
  grace_ends_on date NOT NULL CHECK (grace_ends_on >= due_on),
  amount numeric(12,2) NOT NULL CHECK (amount > 0 AND amount < 'Infinity'::numeric),
  currency text NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
  issued_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (lease_id, period_start)
);

CREATE INDEX IF NOT EXISTS rent_bills_landlord_period
  ON public.rent_bills (landlord_id, period_start, id);
CREATE INDEX IF NOT EXISTS rent_bills_tenant_period
  ON public.rent_bills (tenant_id, period_start, id);
CREATE UNIQUE INDEX IF NOT EXISTS rent_bills_same_tenancy_period
  ON public.rent_bills (unit_id, landlord_id, tenant_id, period_start);
CREATE INDEX IF NOT EXISTS rent_bill_confirmed_allocations
  ON public.payments (lease_id, period_year, period_month, payment_date)
  INCLUDE (amount)
  WHERE status = 'confirmed' AND payment_type = 'rent';
CREATE INDEX IF NOT EXISTS rent_bill_active_leases
  ON public.leases (landlord_id, id)
  WHERE status = 'active';

ALTER TABLE public.landlord_rent_billing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_bills ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.landlord_rent_billing, public.rent_bills
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.landlord_rent_billing, public.rent_bills
  TO authenticated, service_role;

DROP POLICY IF EXISTS landlord_rent_billing_own ON public.landlord_rent_billing;
CREATE POLICY landlord_rent_billing_own ON public.landlord_rent_billing
  FOR SELECT TO authenticated USING (landlord_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS rent_bills_lease_parties ON public.rent_bills;
CREATE POLICY rent_bills_lease_parties ON public.rent_bills
  FOR SELECT TO authenticated
  USING ((EXISTS (SELECT 1 FROM public.profiles AS profile WHERE profile.id = (SELECT auth.uid())
    AND profile.metadata->>'erased_at' IS NULL AND coalesce(profile.email NOT LIKE '%@erased.invalid', true)))
    AND (landlord_id = (SELECT auth.uid()) OR EXISTS (
      SELECT 1 FROM public.leases AS lease
      JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
      WHERE lease.id = rent_bills.lease_id AND lease.landlord_id = rent_bills.landlord_id
        AND lease.tenant_id = rent_bills.tenant_id AND lease.unit_id = rent_bills.unit_id
        AND tenant.created_by = rent_bills.landlord_id AND tenant.user_id = (SELECT auth.uid())
    )));

-- A lease that is activated after enrollment starts billing from the month
-- activation actually took place. An imported start date cannot create arrears.
ALTER TABLE public.leases ADD COLUMN IF NOT EXISTS rent_billing_active_from date;

CREATE OR REPLACE FUNCTION public.eligible_missing_rent_bill_periods(
  p_lease public.leases, p_through date
)
RETURNS TABLE (period_start date, due_on date, grace_ends_on date, currency text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT month.start_on, due.date, due.date + greatest(0,
      least(coalesce(p_lease.grace_period_days, 0), DATE '9999-12-31' - due.date)),
    upper(btrim(unit.currency))
  FROM public.landlord_rent_billing AS billing
  JOIN public.units AS unit ON unit.id = p_lease.unit_id AND unit.landlord_id = billing.landlord_id
  JOIN public.tenants AS tenant ON tenant.id = p_lease.tenant_id AND tenant.created_by = billing.landlord_id
  CROSS JOIN LATERAL pg_catalog.generate_series(
    CASE WHEN isfinite(p_lease.start_date) THEN
      greatest(billing.starts_on, date_trunc('month', p_lease.start_date::timestamp)::date,
        coalesce(date_trunc('month', p_lease.rent_billing_active_from::timestamp)::date, billing.starts_on))::timestamp
    END,
    CASE WHEN p_lease.end_date IS NULL OR isfinite(p_lease.end_date) THEN
      date_trunc('month', least(p_through, coalesce(p_lease.end_date, p_through))::timestamp)
    END,
    interval '1 month'
  ) AS series(value)
  CROSS JOIN LATERAL (SELECT series.value::date AS start_on) AS month
  CROSS JOIN LATERAL (
    SELECT greatest(month.start_on + (coalesce(p_lease.rent_due_day, 5) - 1), p_lease.start_date) AS date
  ) AS due
  WHERE billing.landlord_id = p_lease.landlord_id AND p_lease.status = 'active'
    AND least(p_through, coalesce(p_lease.end_date, p_through)) >= greatest(
      p_lease.start_date, p_lease.rent_billing_active_from, billing.starts_on,
      (billing.activated_at AT TIME ZONE 'Africa/Nairobi')::date)
    AND p_lease.monthly_rent > 0 AND p_lease.monthly_rent < 'Infinity'::numeric
    AND public.admin_audit_live_profile(billing.landlord_id)
    AND EXISTS (SELECT 1 FROM public.user_roles AS role
      WHERE role.user_id = billing.landlord_id AND role.role = 'landlord' AND role.is_active)
    AND upper(btrim(unit.currency)) COLLATE "C" ~ '^[A-Z]{3}$'
    AND (unit.building_id IS NULL OR EXISTS (
      SELECT 1 FROM public.buildings AS building
      WHERE building.id = unit.building_id AND building.landlord_id = billing.landlord_id
    ))
    AND NOT EXISTS (SELECT 1 FROM public.rent_bills AS bill
      WHERE bill.period_start = month.start_on AND (bill.lease_id = p_lease.id OR
        (bill.landlord_id = p_lease.landlord_id AND bill.unit_id = p_lease.unit_id AND bill.tenant_id = p_lease.tenant_id)));
$$;

CREATE OR REPLACE FUNCTION public.issue_rent_bills_for_lease(
  p_lease public.leases, p_through date, p_limit integer
)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  inserted integer;
BEGIN
  INSERT INTO public.rent_bills
    (landlord_id, tenant_id, lease_id, unit_id, period_start, due_on, grace_ends_on, amount, currency)
  SELECT p_lease.landlord_id, p_lease.tenant_id, p_lease.id, p_lease.unit_id,
    month.period_start, month.due_on, month.grace_ends_on, p_lease.monthly_rent, month.currency
  FROM public.eligible_missing_rent_bill_periods(p_lease, p_through) AS month
  ORDER BY month.period_start DESC
  LIMIT p_limit
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  RETURN inserted;
END;
$$;

CREATE OR REPLACE FUNCTION public.issue_rent_bill_batch(
  p_landlord_id uuid, p_limit integer
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  lease_row public.leases%ROWTYPE;
  issued integer := 0;
  scanned integer := 0;
  remaining boolean;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Choose a batch size from 1 through 200.' USING ERRCODE = '22023';
  END IF;

  FOR lease_row IN
    SELECT lease.* FROM public.leases AS lease
    JOIN public.landlord_rent_billing AS billing ON billing.landlord_id = lease.landlord_id
    WHERE (p_landlord_id IS NULL OR lease.landlord_id = p_landlord_id)
      AND lease.status = 'active' AND billing.starts_on <= today
      AND EXISTS (SELECT 1 FROM public.eligible_missing_rent_bill_periods(lease, today))
    ORDER BY lease.id
    LIMIT p_limit
    FOR UPDATE OF lease SKIP LOCKED
  LOOP
    EXIT WHEN issued >= p_limit;
    scanned := scanned + 1;
    issued := issued + public.issue_rent_bills_for_lease(lease_row, today, LEAST(12, p_limit - issued));
  END LOOP;

  SELECT EXISTS (
    SELECT 1 FROM public.leases AS lease
    JOIN public.landlord_rent_billing AS billing ON billing.landlord_id = lease.landlord_id
    WHERE (p_landlord_id IS NULL OR lease.landlord_id = p_landlord_id)
      AND lease.status = 'active' AND billing.starts_on <= today
      AND EXISTS (SELECT 1 FROM public.eligible_missing_rent_bill_periods(lease, today))
  ) INTO remaining;
  RETURN jsonb_build_object('issued', issued, 'scanned', scanned, 'remaining', remaining);
END;
$$;

CREATE OR REPLACE FUNCTION public.activate_landlord_rent_billing(p_actor_id uuid, p_first_period date)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := p_actor_id;
  current_period date := date_trunc('month', statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  billing public.landlord_rent_billing%ROWTYPE;
BEGIN
  IF actor IS NULL OR NOT public.admin_audit_live_profile(actor)
    OR NOT EXISTS (SELECT 1 FROM public.user_roles
      WHERE user_id = actor AND role = 'landlord' AND is_active) THEN
    RAISE EXCEPTION 'A landlord account is required.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO billing FROM public.landlord_rent_billing WHERE landlord_id = actor;
  IF NOT FOUND THEN
    IF p_first_period IS NULL OR p_first_period NOT IN (current_period, (current_period + interval '1 month')::date) THEN
      RAISE EXCEPTION 'Start automatic billing this month or next month.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.landlord_rent_billing (landlord_id, starts_on)
    VALUES (actor, p_first_period) ON CONFLICT (landlord_id) DO NOTHING;
    SELECT * INTO STRICT billing FROM public.landlord_rent_billing WHERE landlord_id = actor;
  END IF;
  IF billing.starts_on IS DISTINCT FROM p_first_period THEN
    RAISE EXCEPTION 'Automatic billing already has a start month.' USING ERRCODE = '23505';
  END IF;
  IF billing.starts_on = current_period THEN
    PERFORM public.issue_rent_bill_batch(actor, 100);
  END IF;
  RETURN to_jsonb(billing);
END;
$$;

CREATE OR REPLACE FUNCTION public.issue_my_rent_bills(p_actor_id uuid, p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := p_actor_id;
BEGIN
  IF actor IS NULL OR NOT public.admin_audit_live_profile(actor)
    OR NOT EXISTS (SELECT 1 FROM public.user_roles
      WHERE user_id = actor AND role = 'landlord' AND is_active) THEN
    RAISE EXCEPTION 'A landlord account is required.' USING ERRCODE = '42501';
  END IF;
  RETURN public.issue_rent_bill_batch(actor, p_limit);
END;
$$;

CREATE OR REPLACE FUNCTION public.issue_due_rent_bills(p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.issue_rent_bill_batch(NULL, p_limit);
$$;

CREATE OR REPLACE FUNCTION public.ensure_tenant_rent_bill(p_actor_id uuid, p_lease_id uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  lease_row public.leases%ROWTYPE;
  issued integer := 0;
BEGIN
  -- Avoid a write lock for ordinary reads, already-issued bills or legacy leases.
  SELECT lease.* INTO lease_row FROM public.leases AS lease
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = lease.landlord_id
  JOIN public.landlord_rent_billing AS billing ON billing.landlord_id = lease.landlord_id
  WHERE lease.id = p_lease_id AND tenant.user_id = p_actor_id AND lease.status = 'active'
    AND tenant.status IS DISTINCT FROM 'blacklisted' AND billing.starts_on <= today
    AND public.admin_audit_live_profile(p_actor_id) AND public.admin_audit_live_profile(lease.landlord_id)
    AND EXISTS (SELECT 1 FROM public.user_roles AS role
      WHERE role.user_id = lease.landlord_id AND role.role = 'landlord' AND role.is_active)
    AND EXISTS (SELECT 1 FROM public.eligible_missing_rent_bill_periods(lease, today))
  FOR UPDATE OF lease;
  IF FOUND THEN
    issued := public.issue_rent_bills_for_lease(lease_row, today, 12);
  END IF;
  RETURN jsonb_build_object('issued', issued, 'scanned', CASE WHEN lease_row.id IS NULL THEN 0 ELSE 1 END);
END;
$$;

CREATE OR REPLACE FUNCTION public.preserve_issued_rent_bills_on_lease_change()
RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  through_day date := today;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.rent_billing_active_from := CASE WHEN NEW.status = 'active' THEN today END;
    RETURN NEW;
  END IF;

  IF (OLD.landlord_id, OLD.tenant_id, OLD.unit_id) IS DISTINCT FROM (NEW.landlord_id, NEW.tenant_id, NEW.unit_id)
    AND EXISTS (SELECT 1 FROM public.rent_bills WHERE lease_id = OLD.id) THEN
    RAISE EXCEPTION 'A lease with issued bills keeps its original owner, tenant and unit. Create a new lease for changes.' USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'active' AND
    (OLD.landlord_id, OLD.tenant_id, OLD.unit_id, OLD.start_date, OLD.end_date, OLD.rent_due_day,
      OLD.grace_period_days, OLD.monthly_rent, OLD.status, OLD.terminated_at)
    IS DISTINCT FROM
    (NEW.landlord_id, NEW.tenant_id, NEW.unit_id, NEW.start_date, NEW.end_date, NEW.rent_due_day,
      NEW.grace_period_days, NEW.monthly_rent, NEW.status, NEW.terminated_at) THEN
    -- A backdated move-out cannot manufacture missed charges after its end.
    through_day := least(today, coalesce(NEW.end_date, today),
      coalesce((NEW.terminated_at AT TIME ZONE 'Africa/Nairobi')::date, today));
    PERFORM public.issue_rent_bills_for_lease(OLD, through_day, 600);
    IF EXISTS (SELECT 1 FROM public.eligible_missing_rent_bill_periods(OLD, through_day)) THEN
      RAISE EXCEPTION 'Finish the pending rent-bill run before changing this lease.' USING ERRCODE = '23514';
    END IF;
    IF (OLD.landlord_id, OLD.tenant_id, OLD.unit_id) IS DISTINCT FROM (NEW.landlord_id, NEW.tenant_id, NEW.unit_id)
      AND EXISTS (SELECT 1 FROM public.rent_bills WHERE lease_id = OLD.id) THEN
      RAISE EXCEPTION 'A lease with issued bills keeps its original owner, tenant and unit. Create a new lease for changes.' USING ERRCODE = '23514';
    END IF;
  END IF;

  NEW.rent_billing_active_from := CASE
    WHEN NEW.status = 'active' AND OLD.status IS DISTINCT FROM 'active' THEN today
    ELSE OLD.rent_billing_active_from
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS leases_preserve_issued_rent_bills ON public.leases;
CREATE TRIGGER leases_preserve_issued_rent_bills
  BEFORE INSERT OR UPDATE ON public.leases
  FOR EACH ROW EXECUTE FUNCTION public.preserve_issued_rent_bills_on_lease_change();

CREATE OR REPLACE FUNCTION public.preserve_rent_bills_on_unit_currency_change()
RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  lease_row public.leases%ROWTYPE;
BEGIN
  IF upper(btrim(OLD.currency)) IS DISTINCT FROM upper(btrim(NEW.currency)) THEN
    FOR lease_row IN SELECT lease.* FROM public.leases AS lease
      JOIN public.landlord_rent_billing AS billing ON billing.landlord_id = lease.landlord_id
      WHERE lease.unit_id = OLD.id AND lease.landlord_id = OLD.landlord_id
        AND lease.status = 'active' AND billing.starts_on <= today
      ORDER BY lease.id FOR UPDATE OF lease
    LOOP
      PERFORM public.issue_rent_bills_for_lease(lease_row, today, 600);
      IF EXISTS (SELECT 1 FROM public.eligible_missing_rent_bill_periods(lease_row, today)) THEN
        RAISE EXCEPTION 'Finish the pending rent-bill run before changing the currency.' USING ERRCODE = '23514';
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS units_preserve_rent_bills_currency ON public.units;
CREATE TRIGGER units_preserve_rent_bills_currency
  BEFORE UPDATE OF currency ON public.units
  FOR EACH ROW EXECUTE FUNCTION public.preserve_rent_bills_on_unit_currency_change();

CREATE OR REPLACE FUNCTION public.legacy_tenant_rent_checkout_quote(
  p_actor_id uuid, p_lease_id uuid, p_period_start date
)
RETURNS TABLE (landlord_id uuid, channel_id uuid, amount numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH dates AS (
    SELECT (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date AS today,
      EXTRACT(YEAR FROM p_period_start)::integer * 12 + EXTRACT(MONTH FROM p_period_start)::integer AS requested_period
  )
  SELECT lease.landlord_id, channel.channel_id,
    -- Like rentStatusForPeriod, move-in shifts the first due date without
    -- prorating the contracted amount. Only confirmed rent for this month counts.
    greatest(0, greatest(0, lease.monthly_rent) - COALESCE(ledger.paid, 0))
  FROM public.leases AS lease
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = lease.landlord_id
  JOIN public.units AS unit ON unit.id = lease.unit_id AND unit.landlord_id = lease.landlord_id
  CROSS JOIN dates
  CROSS JOIN LATERAL (
    SELECT min(payment.period_year::bigint * 12 + payment.period_month) AS first_period,
      sum(greatest(0, NULLIF(payment.amount, 'NaN'::numeric))) FILTER (
        WHERE payment.period_year::bigint * 12 + payment.period_month = dates.requested_period
      ) AS paid
    FROM public.payments AS payment
    WHERE payment.lease_id = lease.id AND payment.payment_type = 'rent' AND payment.status = 'confirmed'
      AND payment.period_year BETWEEN 1000 AND 9999 AND payment.period_month BETWEEN 1 AND 12
      -- Only allocations in months covered by the lease through the current
      -- Nairobi month establish recorded history. Checkout requires a live lease.
      AND (payment.period_year, payment.period_month) >=
        (EXTRACT(YEAR FROM lease.start_date), EXTRACT(MONTH FROM lease.start_date))
      AND (payment.period_year, payment.period_month) <=
        (EXTRACT(YEAR FROM dates.today), EXTRACT(MONTH FROM dates.today))
  ) AS ledger
  LEFT JOIN public.landlord_palpluss_channels AS channel ON channel.landlord_id = lease.landlord_id
    AND channel.enabled AND channel.verified_at <= statement_timestamp()
  WHERE lease.id = p_lease_id AND tenant.user_id = p_actor_id
    AND tenant.status IS DISTINCT FROM 'blacklisted'
    AND public.admin_audit_live_profile(p_actor_id) AND public.admin_audit_live_profile(lease.landlord_id)
    AND EXISTS (SELECT 1 FROM public.user_roles AS role WHERE role.user_id = lease.landlord_id
      AND role.role = 'landlord' AND role.is_active IS TRUE)
    AND unit.currency IS NOT NULL AND upper(btrim(unit.currency)) = 'KES'
    AND lease.status = 'active' AND lease.monthly_rent <> 'NaN'::numeric
    AND p_period_start <= dates.today
    AND lease.start_date <= dates.today
    AND lease.start_date < p_period_start + interval '1 month'
    AND (lease.end_date IS NULL OR lease.end_date >= dates.today)
    -- The statement begins at the first month with confirmed allocated rent.
    -- With no such ledger history, only today's rent month can be started.
    AND dates.requested_period >= COALESCE(
      ledger.first_period, EXTRACT(YEAR FROM dates.today)::integer * 12 + EXTRACT(MONTH FROM dates.today)::integer)
    AND (unit.building_id IS NULL OR EXISTS (SELECT 1 FROM public.buildings AS building
      WHERE building.id = unit.building_id AND building.landlord_id = lease.landlord_id));
$$;


CREATE OR REPLACE FUNCTION public.rent_bill_paid_total(
  p_lease_id uuid, p_period date, p_as_of date
)
RETURNS numeric
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT coalesce(sum(greatest(0, nullif(payment.amount, 'NaN'::numeric))), 0)
  FROM public.payments AS payment
  WHERE payment.lease_id = p_lease_id AND payment.status = 'confirmed' AND payment.payment_type = 'rent'
    AND payment.period_year = EXTRACT(YEAR FROM p_period)::integer
    AND payment.period_month = EXTRACT(MONTH FROM p_period)::integer
    AND payment.payment_date <= p_as_of;
$$;

CREATE OR REPLACE FUNCTION public.rent_bill_matches_lease_dates(
  p_lease public.leases, p_period date, p_today date
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT p_lease.start_date <= p_today AND p_lease.start_date < p_period + interval '1 month'
    AND p_lease.status IN ('active', 'terminated', 'expired', 'renewed')
    AND (p_lease.status = 'active' OR p_lease.end_date IS NOT NULL OR p_lease.terminated_at IS NOT NULL)
    AND (p_lease.end_date IS NULL OR p_lease.end_date >= p_period)
    AND (p_lease.terminated_at IS NULL OR (p_lease.terminated_at AT TIME ZONE 'Africa/Nairobi')::date >= p_period);
$$;

CREATE OR REPLACE FUNCTION public.tenant_rent_checkout_quote(
  p_actor_id uuid, p_lease_id uuid, p_period_start date
)
RETURNS TABLE (landlord_id uuid, channel_id uuid, amount numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH dates AS (
    SELECT (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date AS today,
      date_trunc('month', statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date AS current_period
  )
  SELECT bill.landlord_id, channel.channel_id,
    greatest(0, bill.amount - public.rent_bill_paid_total(bill.lease_id, bill.period_start, dates.today))
  FROM public.rent_bills AS bill
  JOIN public.leases AS lease ON lease.id = bill.lease_id AND lease.landlord_id = bill.landlord_id
    AND lease.tenant_id = bill.tenant_id AND lease.unit_id = bill.unit_id
  JOIN public.tenants AS tenant ON tenant.id = bill.tenant_id AND tenant.created_by = bill.landlord_id
  JOIN public.units AS unit ON unit.id = bill.unit_id AND unit.landlord_id = bill.landlord_id
  LEFT JOIN public.landlord_palpluss_channels AS channel ON channel.landlord_id = bill.landlord_id
    AND channel.enabled AND channel.verified_at <= statement_timestamp()
  CROSS JOIN dates
  WHERE bill.lease_id = p_lease_id AND bill.period_start = p_period_start
    AND bill.period_start <= dates.current_period AND bill.currency = 'KES'
    AND tenant.user_id = p_actor_id AND tenant.status IS DISTINCT FROM 'blacklisted'
    AND public.admin_audit_live_profile(p_actor_id) AND public.admin_audit_live_profile(bill.landlord_id)
    AND EXISTS (SELECT 1 FROM public.user_roles AS role
      WHERE role.user_id = bill.landlord_id AND role.role = 'landlord' AND role.is_active)
    AND public.rent_bill_matches_lease_dates(lease, bill.period_start, dates.today)
    AND (unit.building_id IS NULL OR EXISTS (SELECT 1 FROM public.buildings AS building
      WHERE building.id = unit.building_id AND building.landlord_id = bill.landlord_id))

  UNION ALL

  SELECT legacy.* FROM public.legacy_tenant_rent_checkout_quote(p_actor_id, p_lease_id, p_period_start) AS legacy
  CROSS JOIN dates
  WHERE NOT EXISTS (SELECT 1 FROM public.landlord_rent_billing AS billing
    WHERE billing.landlord_id = legacy.landlord_id
      AND (billing.starts_on <= dates.current_period OR p_period_start <> dates.current_period));
$$;

CREATE OR REPLACE FUNCTION public.read_tenant_rent_bill_checkout(
  p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  current_period date := date_trunc('month', today::timestamp)::date;
  month_start date;
  selected_year integer;
  selected_month integer;
  quote record;
  attempt public.tenant_rent_payment_attempts%ROWTYPE;
  bill_id uuid;
  landlord uuid;
  starts_on date;
  calculated_balance numeric;
  bill_currency text;
  bill_dates_match boolean;
  bills jsonb;
  outcome text;
  response jsonb;
BEGIN
  IF (p_period_year IS NULL) <> (p_period_month IS NULL)
    OR (p_period_year IS NOT NULL AND (p_period_year NOT BETWEEN 2000 AND 9999 OR p_period_month NOT BETWEEN 1 AND 12)) THEN
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;
  SELECT lease.landlord_id, billing.starts_on INTO landlord, starts_on
  FROM public.leases AS lease
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = lease.landlord_id
  LEFT JOIN public.landlord_rent_billing AS billing ON billing.landlord_id = lease.landlord_id
  WHERE lease.id = p_lease_id AND tenant.user_id = p_actor_id
    AND public.admin_audit_live_profile(p_actor_id);
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unavailable'); END IF;

  IF p_period_year IS NULL THEN
    SELECT bill.period_start INTO month_start
    FROM public.rent_bills AS bill
    WHERE bill.lease_id = p_lease_id AND bill.landlord_id = landlord AND bill.period_start <= current_period
    ORDER BY bill.period_start DESC LIMIT 1;
    month_start := coalesce(month_start, current_period);
  ELSE
    month_start := make_date(p_period_year, p_period_month, 1);
  END IF;
  selected_year := EXTRACT(YEAR FROM month_start);
  selected_month := EXTRACT(MONTH FROM month_start);
  SELECT bill.id, bill.currency,
    greatest(0, bill.amount - public.rent_bill_paid_total(bill.lease_id, bill.period_start, today)),
    public.rent_bill_matches_lease_dates(lease, bill.period_start, today)
  INTO bill_id, bill_currency, calculated_balance, bill_dates_match
  FROM public.rent_bills AS bill
  JOIN public.leases AS lease ON lease.id = bill.lease_id
  WHERE bill.lease_id = p_lease_id AND bill.landlord_id = landlord AND bill.period_start = month_start;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', bill.id, 'period_year', EXTRACT(YEAR FROM bill.period_start),
    'period_month', EXTRACT(MONTH FROM bill.period_start),
    'amount', bill.amount, 'paid', payment.paid, 'balance', greatest(0, bill.amount - payment.paid),
    'due_on', bill.due_on, 'grace_ends_on', bill.grace_ends_on, 'currency', bill.currency
  ) ORDER BY bill.period_start DESC), '[]'::jsonb) INTO bills
  FROM public.rent_bills AS bill
  CROSS JOIN LATERAL (SELECT public.rent_bill_paid_total(bill.lease_id, bill.period_start, today) AS paid) AS payment
  WHERE bill.lease_id = p_lease_id AND bill.landlord_id = landlord;

  SELECT payment.* INTO attempt FROM public.tenant_rent_payment_attempts AS payment
  WHERE payment.lease_id = p_lease_id AND payment.landlord_id = landlord AND payment.actor_id = p_actor_id
    AND ((payment.period_year = selected_year AND payment.period_month = selected_month)
      OR payment.status IN ('initiating', 'pending', 'processing', 'review'))
  ORDER BY (payment.status IN ('initiating', 'pending', 'processing')) DESC,
    (payment.status = 'review') DESC, payment.created_at DESC, payment.id
  LIMIT 1;

  response := public.tenant_rent_attempt_payload(attempt) || jsonb_build_object(
    'bill_id', bill_id, 'period_year', selected_year, 'period_month', selected_month,
    'bills', bills, 'billing_starts_on', starts_on, 'billing_enabled', coalesce(starts_on <= current_period, false)
  );
  SELECT * INTO quote FROM public.tenant_rent_checkout_quote(p_actor_id, p_lease_id, month_start);
  IF NOT FOUND THEN
    IF starts_on IS NULL AND attempt.id IS NULL THEN
      RETURN jsonb_build_object('outcome', 'unavailable');
    END IF;
    RETURN response || jsonb_build_object('outcome', CASE
      WHEN calculated_balance = 0 THEN 'already_paid' ELSE 'unavailable' END,
      'amount', calculated_balance, 'currency', bill_currency,
      'unavailable_reason', CASE WHEN calculated_balance > 0 AND bill_dates_match IS FALSE
        THEN 'lease_dates_changed' END);
  END IF;
  outcome := CASE
    WHEN quote.amount = 0 THEN 'already_paid'
    WHEN quote.channel_id IS NULL THEN 'unavailable'
    WHEN quote.amount NOT BETWEEN 1 AND 10000000 THEN 'unsupported_amount'
    ELSE 'available'
  END;
  RETURN response || jsonb_build_object('outcome', outcome, 'amount', quote.amount, 'currency', 'KES',
    'channel_id', coalesce(attempt.channel_id, quote.channel_id));
END;
$$;

CREATE OR REPLACE FUNCTION public.get_tenant_rent_checkout(p_actor_id uuid, p_lease_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.read_tenant_rent_bill_checkout(p_actor_id, p_lease_id, NULL, NULL);
$$;

CREATE OR REPLACE FUNCTION public.get_tenant_rent_bill_checkout(
  p_actor_id uuid, p_lease_id uuid, p_period_year integer DEFAULT NULL, p_period_month integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM public.ensure_tenant_rent_bill(p_actor_id, p_lease_id);
  RETURN public.read_tenant_rent_bill_checkout(p_actor_id, p_lease_id, p_period_year, p_period_month);
END;
$$;

CREATE OR REPLACE FUNCTION public.prepare_tenant_rent_payment(
  p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer,
  p_expected_amount numeric, p_phone text
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  month_start date;
  normalized_phone text;
  quote record;
  attempt public.tenant_rent_payment_attempts%ROWTYPE;
  response jsonb;
BEGIN
  IF p_lease_id IS NULL OR p_period_year IS NULL OR p_period_month IS NULL
    OR p_period_year NOT BETWEEN 2000 AND 9999
    OR p_period_month NOT BETWEEN 1 AND 12 OR p_expected_amount IS NULL
    OR p_expected_amount::text IN ('NaN', 'Infinity', '-Infinity')
    OR p_expected_amount NOT BETWEEN 1 AND 10000000 OR p_expected_amount <> round(p_expected_amount, 2)
    OR p_phone IS NULL OR btrim(p_phone) COLLATE "C" !~ '^(0|[+]?254)[17][0-9]{8}$' THEN
    RAISE EXCEPTION 'Enter a valid rent amount, month and M-Pesa number.' USING ERRCODE = '22023';
  END IF;
  month_start := make_date(p_period_year, p_period_month, 1);
  IF month_start > today THEN RETURN jsonb_build_object('outcome', 'unavailable'); END IF;
  normalized_phone := '254' || right(btrim(p_phone), 9);

  -- A PostgreSQL lease lock also serializes other confirmed rent writes.
  PERFORM 1 FROM public.leases AS lease JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
  WHERE lease.id = p_lease_id AND tenant.user_id = p_actor_id FOR UPDATE OF lease;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unavailable'); END IF;
  PERFORM public.ensure_tenant_rent_bill(p_actor_id, p_lease_id);
  SELECT * INTO quote FROM public.tenant_rent_checkout_quote(p_actor_id, p_lease_id, month_start);
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unavailable'); END IF;
  response := jsonb_build_object('amount', quote.amount, 'currency', 'KES', 'period_year', p_period_year,
    'period_month', p_period_month);

  IF quote.amount = 0 THEN RETURN response || jsonb_build_object('outcome', 'already_paid'); END IF;
  IF quote.channel_id IS NULL THEN RETURN response || jsonb_build_object('outcome', 'unavailable'); END IF;
  IF quote.amount NOT BETWEEN 1 AND 10000000 THEN RETURN response || jsonb_build_object('outcome', 'unsupported_amount'); END IF;
  IF quote.amount <> p_expected_amount THEN RETURN response || jsonb_build_object('outcome', 'price_changed'); END IF;

  SELECT * INTO attempt FROM public.tenant_rent_payment_attempts AS active
  WHERE active.lease_id = p_lease_id AND active.status IN ('initiating', 'pending', 'processing', 'review')
  ORDER BY (active.status <> 'review') DESC, active.created_at DESC, active.id LIMIT 1;
  IF FOUND THEN
    IF attempt.actor_id IS DISTINCT FROM p_actor_id THEN RETURN response || jsonb_build_object('outcome', 'unavailable'); END IF;
    RETURN response || public.tenant_rent_attempt_payload(attempt) || jsonb_build_object('outcome', 'existing');
  END IF;

  LOOP
    INSERT INTO public.tenant_rent_payment_attempts
      (merchant_reference, lease_id, actor_id, landlord_id, channel_id, period_year, period_month, amount, phone)
    VALUES ('R' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 11)), p_lease_id, p_actor_id,
      quote.landlord_id, quote.channel_id, p_period_year, p_period_month, quote.amount, normalized_phone)
    ON CONFLICT (merchant_reference) DO NOTHING
    RETURNING * INTO attempt;
    EXIT WHEN FOUND;
  END LOOP;

  RETURN response || public.tenant_rent_attempt_payload(attempt) || jsonb_build_object('outcome', 'created', 'phone', normalized_phone);
END;
$$;


-- Existing provider checks remain intact. A receipt may settle against its issued KES bill even if the unit later changes currency.
CREATE OR REPLACE FUNCTION public.apply_tenant_rent_payment(
  p_provider_transaction_id uuid, p_merchant_reference text, p_status text, p_amount numeric, p_currency text,
  p_receipt text DEFAULT NULL, p_occurred_at timestamptz DEFAULT NULL, p_channel_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  attempt public.tenant_rent_payment_attempts%ROWTYPE;
  code text := public.landlord_rent_receipt(p_receipt);
  paid_on date;
  effective_status text;
  existing public.payments%ROWTYPE;
  candidates uuid[];
  ledger_id uuid;
  reason text;
  outcome text;
BEGIN
  IF p_provider_transaction_id IS NULL OR p_merchant_reference IS NULL
    OR p_status IS NULL OR p_status NOT IN ('PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'CANCELLED', 'EXPIRED', 'REVERSED') THEN
    RETURN jsonb_build_object('outcome', 'mismatch');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_provider_transaction_id::text, 262121026));
  SELECT * INTO attempt FROM public.tenant_rent_payment_attempts
  WHERE merchant_reference = p_merchant_reference FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unavailable'); END IF;
  IF attempt.amount IS DISTINCT FROM p_amount OR attempt.currency IS DISTINCT FROM p_currency
    OR (p_channel_id IS NOT NULL AND attempt.channel_id IS DISTINCT FROM p_channel_id)
    OR (attempt.provider_transaction_id IS NOT NULL AND attempt.provider_transaction_id <> p_provider_transaction_id)
    OR EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts
      WHERE provider_transaction_id = p_provider_transaction_id AND id <> attempt.id) THEN
    RETURN jsonb_build_object('outcome', 'mismatch');
  END IF;
  IF attempt.provider_transaction_id IS NULL AND p_channel_id IS NULL THEN
    RETURN jsonb_build_object('outcome', 'not_bound');
  END IF;
  IF attempt.status = 'paid' THEN
    IF p_status = 'SUCCESS' AND code IS DISTINCT FROM attempt.receipt THEN
      RETURN jsonb_build_object('outcome', 'mismatch');
    END IF;
    RETURN public.tenant_rent_attempt_payload(attempt) || jsonb_build_object('outcome', 'already_paid');
  END IF;

  IF p_status <> 'SUCCESS' THEN
    effective_status := CASE
      WHEN attempt.status NOT IN ('initiating', 'pending', 'processing') THEN attempt.status
      WHEN p_status = 'REVERSED' THEN 'review'
      WHEN p_status = 'PENDING' AND attempt.status = 'processing' THEN 'processing'
      ELSE lower(p_status)
    END;
    UPDATE public.tenant_rent_payment_attempts SET status = effective_status,
      provider_transaction_id = p_provider_transaction_id, phone = NULL,
      review_reason = CASE WHEN p_status = 'REVERSED' AND effective_status = 'review'
        THEN COALESCE(review_reason, 'unexpected_reversal') ELSE review_reason END,
      updated_at = statement_timestamp() WHERE id = attempt.id RETURNING * INTO attempt;
    RETURN public.tenant_rent_attempt_payload(attempt) || jsonb_build_object('outcome', 'updated');
  END IF;

  IF code IS NULL OR p_occurred_at IS NULL OR NOT isfinite(p_occurred_at)
    OR p_occurred_at < attempt.created_at - interval '5 minutes'
    OR p_occurred_at > statement_timestamp() + interval '1 minute' THEN
    UPDATE public.tenant_rent_payment_attempts SET provider_transaction_id = p_provider_transaction_id,
      phone = NULL, status = 'review', review_reason = COALESCE(review_reason, 'missing_evidence'),
      updated_at = statement_timestamp() WHERE id = attempt.id RETURNING * INTO attempt;
    RETURN public.tenant_rent_attempt_payload(attempt) || jsonb_build_object('outcome', 'missing_evidence');
  END IF;
  paid_on := (p_occurred_at AT TIME ZONE 'Africa/Nairobi')::date;

  -- Receipt is globally unique for a real M-Pesa transfer. Respect the
  -- earlier per-landlord lock as well so manual recording cannot race settlement.
  PERFORM pg_advisory_xact_lock(hashtextextended(code, 262121027));
  IF attempt.landlord_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(attempt.landlord_id::text || ':' || code, 9042701));
  END IF;

  PERFORM 1 FROM public.leases AS lease
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = attempt.landlord_id
  JOIN public.units AS unit ON unit.id = lease.unit_id AND unit.landlord_id = attempt.landlord_id
  WHERE lease.id = attempt.lease_id AND lease.landlord_id = attempt.landlord_id
    AND (upper(btrim(unit.currency)) = 'KES' OR EXISTS (
      SELECT 1 FROM public.rent_bills AS bill
      WHERE bill.lease_id = attempt.lease_id AND bill.landlord_id = attempt.landlord_id
        AND bill.tenant_id = tenant.id AND bill.unit_id = unit.id AND bill.currency = attempt.currency
        AND bill.period_start = make_date(attempt.period_year, attempt.period_month, 1)
    ))
    AND (unit.building_id IS NULL OR EXISTS (SELECT 1 FROM public.buildings AS building
      WHERE building.id = unit.building_id AND building.landlord_id = attempt.landlord_id))
  FOR UPDATE OF lease;
  IF NOT FOUND THEN
    reason := 'ownership_changed';
  ELSIF EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts WHERE receipt = code AND id <> attempt.id)
    OR EXISTS (SELECT 1 FROM public.payments AS payment JOIN public.leases AS lease ON lease.id = payment.lease_id
      WHERE lease.landlord_id IS DISTINCT FROM attempt.landlord_id AND payment.payment_method = 'mpesa'
        AND (upper(btrim(payment.mpesa_receipt)) = code
          OR (payment.mpesa_receipt IS NULL AND upper(btrim(payment.reference_number)) = code))) THEN
    reason := 'receipt_conflict';
  ELSE
    SELECT array_agg(candidate.id) INTO candidates
    FROM public.landlord_rent_receipt_candidates(attempt.landlord_id, code) AS candidate;
    IF cardinality(candidates) = 1 THEN
      SELECT * INTO existing FROM public.payments WHERE id = candidates[1] FOR UPDATE;
      IF existing.lease_id = attempt.lease_id AND existing.payment_type = 'rent' AND existing.status = 'confirmed'
        AND existing.amount = attempt.amount AND existing.payment_date = paid_on
        AND existing.period_year = attempt.period_year AND existing.period_month = attempt.period_month THEN
        ledger_id := existing.id;
      ELSE
        reason := 'receipt_conflict';
      END IF;
    ELSIF candidates IS NOT NULL THEN
      reason := 'receipt_conflict';
    END IF;
  END IF;

  IF reason IS NOT NULL THEN
    UPDATE public.tenant_rent_payment_attempts SET provider_transaction_id = p_provider_transaction_id, phone = NULL,
      status = 'review', review_reason = reason, updated_at = statement_timestamp()
    WHERE id = attempt.id RETURNING * INTO attempt;
    RETURN public.tenant_rent_attempt_payload(attempt) || jsonb_build_object('outcome', 'review');
  END IF;

  outcome := 'linked';
  IF ledger_id IS NULL THEN
    -- A verified transfer occurred even if another payment reduced the
    -- balance after checkout. Preserve the full receipt on its quoted period.
    INSERT INTO public.payments (lease_id, amount, payment_type, payment_method, payment_date,
      period_year, period_month, mpesa_receipt, reference_number, status, confirmed_at, auto_matched)
    VALUES (attempt.lease_id, attempt.amount, 'rent', 'mpesa', paid_on,
      attempt.period_year, attempt.period_month, code, attempt.merchant_reference, 'confirmed', p_occurred_at, true)
    RETURNING id INTO ledger_id;
    outcome := 'posted';
  END IF;
  UPDATE public.tenant_rent_payment_attempts SET provider_transaction_id = p_provider_transaction_id, phone = NULL,
    status = 'paid', receipt = code, payment_id = ledger_id, review_reason = NULL, updated_at = statement_timestamp()
  WHERE id = attempt.id RETURNING * INTO attempt;
  RETURN public.tenant_rent_attempt_payload(attempt) || jsonb_build_object('outcome', outcome);
END;
$$;

REVOKE ALL ON FUNCTION public.eligible_missing_rent_bill_periods(public.leases, date),
  public.issue_rent_bills_for_lease(public.leases, date, integer),
  public.issue_rent_bill_batch(uuid, integer),
  public.activate_landlord_rent_billing(uuid, date), public.issue_my_rent_bills(uuid, integer),
  public.issue_due_rent_bills(integer), public.ensure_tenant_rent_bill(uuid, uuid),
  public.preserve_issued_rent_bills_on_lease_change(), public.preserve_rent_bills_on_unit_currency_change(),
  public.rent_bill_paid_total(uuid, date, date), public.rent_bill_matches_lease_dates(public.leases, date, date),
  public.legacy_tenant_rent_checkout_quote(uuid, uuid, date),
  public.read_tenant_rent_bill_checkout(uuid, uuid, integer, integer),
  public.get_tenant_rent_bill_checkout(uuid, uuid, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.activate_landlord_rent_billing(uuid, date),
  public.issue_my_rent_bills(uuid, integer), public.issue_due_rent_bills(integer), public.ensure_tenant_rent_bill(uuid, uuid),
  public.get_tenant_rent_bill_checkout(uuid, uuid, integer, integer)
  TO service_role;

NOTIFY pgrst, 'reload schema';
