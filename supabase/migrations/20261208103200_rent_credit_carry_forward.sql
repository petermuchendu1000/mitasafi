-- Carry excess from a newly verified, issued rent payment as separate credit.
-- The original bill, receipt, and cash ledger retain their amounts and dates.
CREATE TABLE IF NOT EXISTS public.rent_credit_lots (
  attempt_id uuid PRIMARY KEY REFERENCES public.tenant_rent_receipts(attempt_id) ON DELETE RESTRICT,
  source_bill_id uuid NOT NULL REFERENCES public.rent_bills(id) ON DELETE RESTRICT,
  lease_id uuid NOT NULL REFERENCES public.leases(id) ON DELETE RESTRICT,
  payer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  currency text NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
  amount numeric(12,2) NOT NULL CHECK (amount > 0 AND amount < 'Infinity'::numeric),
  available_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(available_at))
);
CREATE INDEX IF NOT EXISTS rent_credit_lots_lease ON public.rent_credit_lots (lease_id, available_at, attempt_id);
CREATE INDEX IF NOT EXISTS rent_credit_lots_source ON public.rent_credit_lots (source_bill_id);
CREATE INDEX IF NOT EXISTS rent_credit_lots_payer ON public.rent_credit_lots (payer_id);

CREATE TABLE IF NOT EXISTS public.rent_credit_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  credit_attempt_id uuid NOT NULL REFERENCES public.rent_credit_lots(attempt_id) ON DELETE RESTRICT,
  target_bill_id uuid NOT NULL REFERENCES public.rent_bills(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount > 0 AND amount < 'Infinity'::numeric),
  applied_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK (isfinite(applied_at)),
  amount_used_before numeric(12,2) NOT NULL CHECK (amount_used_before >= 0 AND amount_used_before < 'Infinity'::numeric),
  UNIQUE (credit_attempt_id, amount_used_before)
);
CREATE INDEX IF NOT EXISTS rent_credit_applications_bill ON public.rent_credit_applications (target_bill_id, applied_at);

ALTER TABLE public.rent_credit_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_credit_applications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rent_credit_lots, public.rent_credit_applications FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (attempt_id, source_bill_id, lease_id, currency, amount, available_at) ON public.rent_credit_lots TO authenticated;
GRANT SELECT (id, credit_attempt_id, target_bill_id, amount, applied_at) ON public.rent_credit_applications TO authenticated;
GRANT SELECT ON public.rent_credit_lots, public.rent_credit_applications TO service_role;

DROP POLICY IF EXISTS rent_credit_lots_parties ON public.rent_credit_lots;
CREATE POLICY rent_credit_lots_parties ON public.rent_credit_lots FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.rent_bills AS bill WHERE bill.id = rent_credit_lots.source_bill_id
    AND (bill.landlord_id = (SELECT auth.uid()) OR rent_credit_lots.payer_id = (SELECT auth.uid())))
);
DROP POLICY IF EXISTS rent_credit_applications_parties ON public.rent_credit_applications;
CREATE POLICY rent_credit_applications_parties ON public.rent_credit_applications FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.rent_credit_lots AS lot WHERE lot.attempt_id = rent_credit_applications.credit_attempt_id)
  AND EXISTS (SELECT 1 FROM public.rent_bills AS bill WHERE bill.id = rent_credit_applications.target_bill_id)
);

CREATE OR REPLACE FUNCTION public.rent_bill_credit_total(p_bill_id uuid, p_as_of date)
RETURNS numeric LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT coalesce(sum(application.amount), 0)
  FROM public.rent_credit_applications AS application
  WHERE application.target_bill_id = p_bill_id
    AND application.applied_at < ((p_as_of + 1)::timestamp AT TIME ZONE 'Africa/Nairobi');
$$;

CREATE OR REPLACE FUNCTION public.rent_credit_lot_used(p_attempt_id uuid, p_as_of date)
RETURNS numeric LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT coalesce(sum(application.amount), 0)
  FROM public.rent_credit_applications AS application
  WHERE application.credit_attempt_id = p_attempt_id
    AND application.applied_at < ((p_as_of + 1)::timestamp AT TIME ZONE 'Africa/Nairobi');
$$;

DO $install$
BEGIN
  -- A later reversal migration replaces this predicate. Replaying the credit
  -- schema must preserve the installed source of provider case evidence.
  IF to_regprocedure('public.rent_credit_reversal_submitted(uuid)') IS NULL THEN
    CREATE FUNCTION public.rent_credit_reversal_submitted(p_attempt_id uuid)
    RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
    AS 'SELECT false';
  END IF;
END;
$install$;

CREATE OR REPLACE FUNCTION public.rent_credit_is_held(p_attempt_id uuid, p_attempt_status text, p_review_reason text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT p_attempt_status IS DISTINCT FROM 'paid' OR p_review_reason IS NOT NULL
    OR public.rent_credit_reversal_submitted(p_attempt_id);
$$;

CREATE OR REPLACE FUNCTION public.rent_credit_payer_is_current(p_lease_id uuid, p_payer_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.leases AS lease
    JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = lease.landlord_id
    WHERE lease.id = p_lease_id AND tenant.user_id = p_payer_id AND tenant.status IS DISTINCT FROM 'blacklisted'
      AND public.admin_audit_live_profile(p_payer_id) AND public.admin_audit_live_profile(lease.landlord_id)
      AND EXISTS (SELECT 1 FROM public.user_roles AS role
        WHERE role.user_id = lease.landlord_id AND role.role = 'landlord' AND role.is_active));
$$;

CREATE OR REPLACE FUNCTION public.get_landlord_rent_credit_holds(p_actor_id uuid, p_attempt_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  answer jsonb;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF p_attempt_ids IS NULL OR cardinality(p_attempt_ids) > 80 THEN
    RAISE EXCEPTION 'Choose up to 80 rent credit records.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('attempt_id', lot.attempt_id,
    'is_held', public.rent_credit_is_held(attempt.id, attempt.status, attempt.review_reason)
      OR NOT public.rent_credit_payer_is_current(lot.lease_id, lot.payer_id)) ORDER BY lot.attempt_id), '[]'::jsonb)
  INTO answer FROM public.rent_credit_lots AS lot
  JOIN public.rent_bills AS bill ON bill.id = lot.source_bill_id AND bill.landlord_id = p_actor_id
  JOIN public.tenant_rent_payment_attempts AS attempt ON attempt.id = lot.attempt_id
  WHERE lot.attempt_id = ANY (p_attempt_ids);
  RETURN answer;
END;
$$;

CREATE OR REPLACE FUNCTION public.rent_lease_credit_balances(p_lease_id uuid, p_actor_id uuid, p_as_of date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', credit.currency,
    'available', credit.available, 'held', credit.held) ORDER BY credit.currency), '[]'::jsonb)
  FROM (
    SELECT lot.currency,
      sum(CASE WHEN value.is_held THEN 0 ELSE value.left_over END) AS available,
      sum(CASE WHEN value.is_held THEN value.left_over ELSE 0 END) AS held
    FROM public.rent_credit_lots AS lot
    JOIN public.tenant_rent_payment_attempts AS attempt ON attempt.id = lot.attempt_id
    CROSS JOIN LATERAL (SELECT greatest(0, lot.amount - public.rent_credit_lot_used(lot.attempt_id, p_as_of)) AS left_over,
      public.rent_credit_is_held(attempt.id, attempt.status, attempt.review_reason)
        OR NOT public.rent_credit_payer_is_current(p_lease_id, p_actor_id) AS is_held) AS value
    WHERE lot.lease_id = p_lease_id AND lot.payer_id = p_actor_id
      AND lot.available_at < ((p_as_of + 1)::timestamp AT TIME ZONE 'Africa/Nairobi')
    GROUP BY lot.currency HAVING sum(value.left_over) > 0
  ) AS credit;
$$;

CREATE OR REPLACE FUNCTION public.apply_rent_credits_for_lease(p_lease_id uuid)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  today date;
  tenancy public.leases%ROWTYPE;
  payer uuid;
  credit record;
  bill record;
  used numeric;
  provided numeric;
  applied integer := 0;
BEGIN
  -- Fast exit for ordinary billing, and use the same lease lock as checkout,
  -- settlement and manually confirmed rent. This also serializes replays.
  IF NOT EXISTS (SELECT 1 FROM public.rent_credit_lots WHERE lease_id = p_lease_id) THEN RETURN 0; END IF;
  SELECT * INTO tenancy FROM public.leases WHERE id = p_lease_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  today := (clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  SELECT tenant.user_id INTO payer FROM public.tenants AS tenant
  WHERE tenant.id = tenancy.tenant_id AND tenant.created_by = tenancy.landlord_id
    AND tenant.user_id IS NOT NULL AND tenant.status IS DISTINCT FROM 'blacklisted' FOR SHARE;
  IF payer IS NULL OR NOT public.admin_audit_live_profile(payer)
    OR NOT public.admin_audit_live_profile(tenancy.landlord_id)
    OR NOT EXISTS (SELECT 1 FROM public.user_roles AS role
      WHERE role.user_id = tenancy.landlord_id AND role.role = 'landlord' AND role.is_active)
    OR NOT EXISTS (SELECT 1 FROM public.units AS unit
      WHERE unit.id = tenancy.unit_id AND unit.landlord_id = tenancy.landlord_id
        AND (unit.building_id IS NULL OR EXISTS (SELECT 1 FROM public.buildings AS building
          WHERE building.id = unit.building_id AND building.landlord_id = tenancy.landlord_id))) THEN
    RETURN 0;
  END IF;

  FOR credit IN
    SELECT lot.attempt_id, lot.amount, lot.currency, source.period_start,
      public.rent_credit_lot_used(lot.attempt_id, today) AS spent
    FROM public.rent_credit_lots AS lot
    JOIN public.rent_bills AS source ON source.id = lot.source_bill_id
    JOIN public.tenant_rent_payment_attempts AS attempt ON attempt.id = lot.attempt_id
    WHERE lot.lease_id = tenancy.id AND lot.payer_id = payer AND lot.available_at <= clock_timestamp()
      AND source.lease_id = tenancy.id AND source.tenant_id = tenancy.tenant_id
      AND source.landlord_id = tenancy.landlord_id AND source.unit_id = tenancy.unit_id AND source.currency = lot.currency
      AND NOT public.rent_credit_is_held(attempt.id, attempt.status, attempt.review_reason)
    ORDER BY source.period_start, lot.available_at, lot.attempt_id
  LOOP
    used := credit.spent;
    IF used >= credit.amount THEN CONTINUE; END IF;
    FOR bill IN
      SELECT target.id, target.period_start,
        greatest(0, target.amount - public.rent_bill_paid_total(target.lease_id, target.period_start, today)
          - public.rent_bill_credit_total(target.id, today)) AS outstanding
      FROM public.rent_bills AS target
      WHERE target.lease_id = tenancy.id AND target.landlord_id = tenancy.landlord_id AND target.tenant_id = tenancy.tenant_id
        AND target.unit_id = tenancy.unit_id AND target.currency = credit.currency
        AND target.period_start > credit.period_start AND target.issued_at <= clock_timestamp()
        AND target.period_start <= date_trunc('month', today::timestamp)::date
        AND public.rent_bill_matches_lease_dates(tenancy, target.period_start, today)
      ORDER BY target.period_start, target.id
    LOOP
      IF bill.outstanding <= 0 THEN CONTINUE; END IF;
      -- Do not alter a pending prompt's balance or jump a later charge ahead of it.
      EXIT WHEN EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts AS attempt
        WHERE attempt.lease_id = tenancy.id AND attempt.period_year = EXTRACT(YEAR FROM bill.period_start)::integer
          AND attempt.period_month = EXTRACT(MONTH FROM bill.period_start)::integer
          AND attempt.status IN ('initiating', 'pending', 'processing', 'review'));
      provided := least(credit.amount - used, bill.outstanding);
      INSERT INTO public.rent_credit_applications (credit_attempt_id, target_bill_id, amount, amount_used_before, applied_at)
      VALUES (credit.attempt_id, bill.id, provided, used, clock_timestamp());
      used := used + provided;
      applied := applied + 1;
      EXIT WHEN used >= credit.amount;
    END LOOP;
  END LOOP;
  RETURN applied;
END;
$$;

CREATE OR REPLACE FUNCTION public.capture_rent_credit_from_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  evidence public.tenant_rent_receipts%ROWTYPE;
  bill public.rent_bills%ROWTYPE;
  payer uuid;
  principal numeric;
BEGIN
  SELECT * INTO evidence FROM public.tenant_rent_receipts WHERE attempt_id = NEW.attempt_id;
  IF evidence.bill_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO bill FROM public.rent_bills WHERE id = evidence.bill_id AND currency = evidence.currency;
  IF NOT FOUND THEN RETURN NEW; END IF;

  PERFORM 1 FROM public.leases WHERE id = bill.lease_id FOR UPDATE;
  SELECT tenant.user_id INTO payer FROM public.tenants AS tenant
  JOIN public.tenant_rent_payment_attempts AS attempt ON attempt.id = evidence.attempt_id
    AND tenant.user_id = attempt.actor_id AND attempt.lease_id = bill.lease_id
    AND attempt.landlord_id = bill.landlord_id AND attempt.bill_id = bill.id
  WHERE tenant.id = bill.tenant_id AND tenant.created_by = bill.landlord_id
    AND tenant.status IS DISTINCT FROM 'blacklisted' FOR SHARE OF tenant;
  IF payer IS NULL OR NOT public.admin_audit_live_profile(payer) THEN RETURN NEW; END IF;

  -- Credit is limited to the incremental verified payment. Unassigned or
  -- historical money can satisfy its bill but is never turned into a new lot.
  SELECT least(evidence.amount, greatest(0, public.rent_bill_paid_total(bill.lease_id, bill.period_start, greatest(today, evidence.paid_on))
    + public.rent_bill_credit_total(bill.id, today) - bill.amount - coalesce(sum(lot.amount), 0)))
  INTO principal FROM public.rent_credit_lots AS lot WHERE lot.source_bill_id = bill.id;
  IF principal > 0 THEN
    INSERT INTO public.rent_credit_lots (attempt_id, source_bill_id, lease_id, payer_id, currency, amount, available_at)
    VALUES (evidence.attempt_id, bill.id, bill.lease_id, payer, bill.currency, principal,
      greatest(clock_timestamp(), evidence.paid_on::timestamp AT TIME ZONE 'Africa/Nairobi'))
    ON CONFLICT (attempt_id) DO NOTHING;
  END IF;
  PERFORM public.apply_rent_credits_for_lease(bill.lease_id);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_rent_credits_after_issuance()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  lease uuid;
BEGIN
  -- One issuance statement can contain a backlog. Allocate with every bill
  -- from the statement visible, so insert order cannot pick a newer bill.
  FOR lease IN SELECT DISTINCT lease_id FROM issued_credit_targets ORDER BY lease_id LOOP
    PERFORM public.apply_rent_credits_for_lease(lease);
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.resume_rent_credits_after_attempt()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  PERFORM public.apply_rent_credits_for_lease(NEW.lease_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS capture_rent_credit_from_payment ON public.tenant_rent_payment_events;
CREATE TRIGGER capture_rent_credit_from_payment AFTER INSERT ON public.tenant_rent_payment_events
  FOR EACH ROW EXECUTE FUNCTION public.capture_rent_credit_from_payment();

DROP TRIGGER IF EXISTS apply_rent_credits_after_issuance ON public.rent_bills;
CREATE TRIGGER apply_rent_credits_after_issuance AFTER INSERT ON public.rent_bills
  REFERENCING NEW TABLE AS issued_credit_targets FOR EACH STATEMENT
  EXECUTE FUNCTION public.apply_rent_credits_after_issuance();

DROP TRIGGER IF EXISTS resume_rent_credits_after_attempt ON public.tenant_rent_payment_attempts;
CREATE TRIGGER resume_rent_credits_after_attempt AFTER UPDATE OF status ON public.tenant_rent_payment_attempts
  FOR EACH ROW WHEN (OLD.status IN ('initiating', 'pending', 'processing', 'review')
    AND NEW.status IN ('cancelled', 'expired', 'failed'))
  EXECUTE FUNCTION public.resume_rent_credits_after_attempt();

CREATE OR REPLACE FUNCTION public.recover_due_rent_credits(p_limit integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  lease_id uuid;
  recovered integer := 0;
BEGIN
  FOR lease_id IN
    SELECT lease.id FROM public.leases AS lease
    JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = lease.landlord_id
    WHERE tenant.status IS DISTINCT FROM 'blacklisted' AND public.admin_audit_live_profile(tenant.user_id)
      AND public.admin_audit_live_profile(lease.landlord_id)
      AND EXISTS (SELECT 1 FROM public.user_roles AS role
        WHERE role.user_id = lease.landlord_id AND role.role = 'landlord' AND role.is_active)
      AND EXISTS (
        SELECT 1 FROM public.rent_credit_lots AS lot
        JOIN public.rent_bills AS source ON source.id = lot.source_bill_id
        JOIN public.tenant_rent_payment_attempts AS attempt ON attempt.id = lot.attempt_id
        CROSS JOIN LATERAL (
          SELECT target.period_start FROM public.rent_bills AS target
          WHERE target.lease_id = lease.id AND target.landlord_id = lease.landlord_id AND target.tenant_id = lease.tenant_id
            AND target.unit_id = lease.unit_id AND target.currency = lot.currency
            AND target.period_start > source.period_start AND target.issued_at <= statement_timestamp()
            AND target.period_start <= date_trunc('month', today::timestamp)::date
            AND public.rent_bill_matches_lease_dates(lease, target.period_start, today)
            AND target.amount > public.rent_bill_paid_total(target.lease_id, target.period_start, today)
              + public.rent_bill_credit_total(target.id, today)
          ORDER BY target.period_start LIMIT 1
        ) AS next_bill
        WHERE lot.lease_id = lease.id AND lot.payer_id = tenant.user_id AND lot.available_at <= statement_timestamp()
          AND NOT public.rent_credit_is_held(attempt.id, attempt.status, attempt.review_reason)
          AND lot.amount > public.rent_credit_lot_used(lot.attempt_id, today)
          AND NOT EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts AS pending
            WHERE pending.lease_id = lease.id AND pending.period_year = EXTRACT(YEAR FROM next_bill.period_start)::integer
              AND pending.period_month = EXTRACT(MONTH FROM next_bill.period_start)::integer
              AND pending.status IN ('initiating', 'pending', 'processing', 'review'))
      )
    ORDER BY lease.id LIMIT p_limit FOR UPDATE OF lease SKIP LOCKED
  LOOP
    recovered := recovered + public.apply_rent_credits_for_lease(lease_id);
  END LOOP;
  RETURN recovered;
END;
$$;

CREATE OR REPLACE FUNCTION public.issue_due_rent_bills(p_limit integer DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  issued jsonb := public.issue_rent_bill_batch(NULL, p_limit);
BEGIN
  RETURN issued || jsonb_build_object('credit_applications_recovered', public.recover_due_rent_credits(p_limit));
END;
$$;

-- Keep the original quote's payment authorization and routing. The additional
-- funding is visible to the reservation RPC under its existing lease lock.
DO $$
BEGIN
  IF to_regprocedure('public.tenant_rent_cash_checkout_quote(uuid,uuid,date)') IS NULL THEN
    ALTER FUNCTION public.tenant_rent_checkout_quote(uuid,uuid,date) RENAME TO tenant_rent_cash_checkout_quote;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.tenant_rent_checkout_quote(p_actor_id uuid, p_lease_id uuid, p_period_start date)
RETURNS TABLE (landlord_id uuid, channel_id uuid, amount numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT cash.landlord_id, cash.channel_id, greatest(0, cash.amount - public.rent_bill_credit_total(bill.id,
    (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date))
  FROM public.tenant_rent_cash_checkout_quote(p_actor_id, p_lease_id, p_period_start) AS cash
  LEFT JOIN public.rent_bills AS bill ON bill.lease_id = p_lease_id AND bill.period_start = p_period_start
    AND bill.landlord_id = cash.landlord_id;
$$;

DO $$
BEGIN
  IF to_regprocedure('public.read_tenant_rent_checkout_without_credits(uuid,uuid,integer,integer)') IS NULL THEN
    ALTER FUNCTION public.read_tenant_rent_bill_checkout(uuid,uuid,integer,integer)
      RENAME TO read_tenant_rent_checkout_without_credits;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.read_tenant_rent_bill_checkout(
  p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  checkout jsonb := public.read_tenant_rent_checkout_without_credits(p_actor_id, p_lease_id, p_period_year, p_period_month);
  bills jsonb;
  selected_balance numeric;
BEGIN
  IF jsonb_typeof(checkout->'bills') IS DISTINCT FROM 'array' THEN RETURN checkout; END IF;
  SELECT coalesce(jsonb_agg(entry.value || jsonb_build_object('credit_applied', credit.total,
    'balance', greatest(0, (entry.value->>'balance')::numeric - credit.total)) ORDER BY entry.position), '[]'::jsonb)
  INTO bills
  FROM jsonb_array_elements(checkout->'bills') WITH ORDINALITY AS entry(value, position)
  CROSS JOIN LATERAL (SELECT public.rent_bill_credit_total((entry.value->>'id')::uuid, today) AS total) AS credit;

  SELECT (entry->>'balance')::numeric INTO selected_balance FROM jsonb_array_elements(bills) AS entry
  WHERE entry->>'id' = checkout->>'bill_id';
  IF FOUND THEN
    checkout := checkout || jsonb_build_object('amount', selected_balance);
    IF selected_balance = 0 THEN
      checkout := checkout || jsonb_build_object('outcome', 'already_paid', 'unavailable_reason', NULL);
    ELSIF checkout->>'outcome' IN ('available', 'unsupported_amount') THEN
      checkout := checkout || jsonb_build_object('outcome',
        CASE WHEN selected_balance BETWEEN 1 AND 10000000 THEN 'available' ELSE 'unsupported_amount' END);
    END IF;
  END IF;
  RETURN checkout || jsonb_build_object('bills', bills,
    'credit_balances', public.rent_lease_credit_balances(p_lease_id, p_actor_id, today));
END;
$$;

REVOKE ALL ON FUNCTION public.rent_bill_credit_total(uuid,date), public.rent_credit_lot_used(uuid,date),
  public.rent_lease_credit_balances(uuid,uuid,date), public.apply_rent_credits_for_lease(uuid),
  public.rent_credit_reversal_submitted(uuid), public.rent_credit_is_held(uuid,text,text),
  public.rent_credit_payer_is_current(uuid,uuid),
  public.get_landlord_rent_credit_holds(uuid,uuid[]),
  public.capture_rent_credit_from_payment(), public.apply_rent_credits_after_issuance(),
  public.resume_rent_credits_after_attempt(), public.recover_due_rent_credits(integer),
  public.tenant_rent_cash_checkout_quote(uuid,uuid,date),
  public.tenant_rent_checkout_quote(uuid,uuid,date),
  public.read_tenant_rent_checkout_without_credits(uuid,uuid,integer,integer),
  public.read_tenant_rent_bill_checkout(uuid,uuid,integer,integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_landlord_rent_credit_holds(uuid,uuid[]) TO service_role;

NOTIFY pgrst, 'reload schema';
