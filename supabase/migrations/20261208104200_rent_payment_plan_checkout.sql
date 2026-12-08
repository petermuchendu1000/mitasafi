-- An installment uses the same reservation and receipt ledger as a rent bill.
ALTER TABLE public.tenant_rent_payment_attempts ADD COLUMN IF NOT EXISTS plan_id uuid
  REFERENCES public.rent_payment_plans(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS tenant_rent_payment_attempt_plan ON public.tenant_rent_payment_attempts (plan_id)
  WHERE plan_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.guard_tenant_rent_attempt_plan()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.plan_id IS DISTINCT FROM OLD.plan_id THEN
      RAISE EXCEPTION 'The rent plan on a payment attempt cannot change.' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.plan_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.rent_payment_plans AS plan WHERE plan.id = NEW.plan_id AND plan.status = 'accepted'
      AND plan.bill_id = NEW.bill_id AND plan.lease_id = NEW.lease_id
      AND plan.landlord_id = NEW.landlord_id AND plan.renter_id = NEW.actor_id
  ) THEN
    RAISE EXCEPTION 'The payment attempt must belong to the accepted rent plan.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_tenant_rent_attempt_plan ON public.tenant_rent_payment_attempts;
CREATE TRIGGER guard_tenant_rent_attempt_plan BEFORE INSERT OR UPDATE OF plan_id ON public.tenant_rent_payment_attempts
  FOR EACH ROW EXECUTE FUNCTION public.guard_tenant_rent_attempt_plan();

CREATE OR REPLACE FUNCTION public.rent_payment_plan_quote(p_bill_id uuid,p_actor_id uuid,p_balance numeric)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT jsonb_build_object('id',plan->>'id','due_on',plan->>'next_due_on','amount',charge.amount)
  FROM (SELECT public.rent_active_payment_plan(p_bill_id) AS plan) AS active
  CROSS JOIN LATERAL (SELECT greatest(1,(plan->>'next_amount')::numeric) AS minimum) AS online
  CROSS JOIN LATERAL (SELECT CASE WHEN p_balance - online.minimum < 1 THEN p_balance ELSE online.minimum END AS amount) AS charge
  WHERE (plan->>'renter_id')::uuid = p_actor_id AND (plan->>'balance')::numeric = p_balance
    AND (plan->>'next_amount')::numeric > 0 AND charge.amount BETWEEN 1 AND 10000000;
$$;

CREATE OR REPLACE FUNCTION public.get_tenant_rent_bill_checkout(
  p_actor_id uuid, p_lease_id uuid, p_period_year integer DEFAULT NULL, p_period_month integer DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  checkout jsonb;
  allow_partial boolean := false;
  balance numeric;
  maximum numeric;
  plan jsonb;
BEGIN
  PERFORM public.ensure_tenant_rent_bill(p_actor_id, p_lease_id);
  checkout := public.read_tenant_rent_bill_checkout(p_actor_id, p_lease_id, p_period_year, p_period_month);
  IF checkout = '{"outcome":"unavailable"}'::jsonb THEN RETURN checkout; END IF;
  IF checkout->>'bill_id' IS NOT NULL AND checkout->>'currency' = 'KES'
    AND checkout->>'outcome' IN ('available', 'unsupported_amount') THEN
    SELECT public.rent_bill_accepts_partial(bill.landlord_id) INTO allow_partial
    FROM public.rent_bills AS bill WHERE bill.id = (checkout->>'bill_id')::uuid;
    balance := (checkout->>'amount')::numeric;
    plan := public.rent_payment_plan_quote((checkout->>'bill_id')::uuid,p_actor_id,balance);
    IF balance BETWEEN 1 AND 10000000 THEN
      maximum := balance;
    ELSIF allow_partial AND balance > 10000000 THEN
      maximum := least(10000000, balance - 1);
      checkout := checkout || jsonb_build_object('outcome', 'available');
    ELSIF plan IS NOT NULL THEN
      maximum := (plan->>'amount')::numeric;
      checkout := checkout || jsonb_build_object('outcome', 'available');
    END IF;
  END IF;
  RETURN checkout || jsonb_build_object('allow_partial_payment', coalesce(allow_partial, false),
    'max_payment_amount', maximum, 'plan', plan);
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_tenant_rent_payment(
  p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer,
  p_bill_id uuid, p_expected_balance numeric, p_amount numeric, p_phone text,p_plan_id uuid
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  month_start date;
  normalized_phone text;
  quote record;
  bill uuid;
  plan jsonb;
  attempt public.tenant_rent_payment_attempts%ROWTYPE;
  response jsonb;
BEGIN
  IF p_lease_id IS NULL OR p_period_year IS NULL OR p_period_month IS NULL
    OR p_period_year NOT BETWEEN 2000 AND 9999 OR p_period_month NOT BETWEEN 1 AND 12
    OR p_expected_balance IS NULL OR p_expected_balance NOT BETWEEN 0 AND 9999999999.99
    OR p_expected_balance <> round(p_expected_balance, 2)
    OR p_amount IS NULL OR p_amount NOT BETWEEN 0 AND 9999999999.99 OR p_amount <> round(p_amount, 2)
    OR (p_bill_id IS NULL AND (p_amount NOT BETWEEN 1 AND 10000000 OR p_plan_id IS NOT NULL))
    OR p_phone IS NULL OR btrim(p_phone) COLLATE "C" !~ '^(0|[+]?254)[17][0-9]{8}$' THEN
    RAISE EXCEPTION 'Enter a valid rent amount, month and M-Pesa number.' USING ERRCODE = '22023';
  END IF;
  month_start := make_date(p_period_year, p_period_month, 1);
  IF month_start > today THEN RETURN jsonb_build_object('outcome', 'unavailable'); END IF;
  normalized_phone := '254' || right(btrim(p_phone), 9);

  -- Serialize plan decisions, reservation, verified receipts and credit allocation.
  PERFORM 1 FROM public.leases AS lease JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
  WHERE lease.id = p_lease_id AND tenant.user_id = p_actor_id FOR UPDATE OF lease;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unavailable'); END IF;
  PERFORM public.ensure_tenant_rent_bill(p_actor_id, p_lease_id);
  SELECT * INTO quote FROM public.tenant_rent_checkout_quote(p_actor_id, p_lease_id, month_start);
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unavailable'); END IF;
  SELECT issued.id INTO bill FROM public.rent_bills AS issued
  WHERE issued.lease_id = p_lease_id AND issued.period_start = month_start AND issued.landlord_id = quote.landlord_id;
  IF p_bill_id IS NOT NULL AND p_bill_id IS DISTINCT FROM bill THEN
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;
  response := jsonb_build_object('amount', quote.amount, 'balance', quote.amount, 'bill_id', bill,
    'currency', 'KES', 'period_year', p_period_year, 'period_month', p_period_month);

  IF quote.amount = 0 THEN RETURN response || jsonb_build_object('outcome', 'already_paid'); END IF;
  IF quote.channel_id IS NULL THEN RETURN response || jsonb_build_object('outcome', 'unavailable'); END IF;
  IF p_bill_id IS NULL AND quote.amount NOT BETWEEN 1 AND 10000000 THEN
    RETURN response || jsonb_build_object('outcome', 'unsupported_amount');
  END IF;
  IF quote.amount <> p_expected_balance THEN RETURN response || jsonb_build_object('outcome', 'price_changed'); END IF;
  IF p_amount NOT BETWEEN 1 AND 10000000 OR p_amount > quote.amount
    OR (quote.amount - p_amount > 0 AND quote.amount - p_amount < 1) THEN
    RETURN response || jsonb_build_object('outcome', 'unsupported_amount');
  END IF;
  IF p_plan_id IS NOT NULL THEN
    plan := public.rent_payment_plan_quote(bill,p_actor_id,quote.amount);
    IF (plan->>'id')::uuid IS DISTINCT FROM p_plan_id OR (plan->>'amount')::numeric IS DISTINCT FROM p_amount THEN
      RETURN response || jsonb_build_object('outcome', 'plan_changed');
    END IF;
  ELSIF p_amount < quote.amount AND (p_bill_id IS NULL OR NOT public.rent_bill_accepts_partial(quote.landlord_id)) THEN
    RETURN response || jsonb_build_object('outcome', 'partial_not_allowed');
  END IF;

  SELECT * INTO attempt FROM public.tenant_rent_payment_attempts AS active
  WHERE active.lease_id = p_lease_id AND active.status IN ('initiating', 'pending', 'processing', 'review')
  ORDER BY (active.status <> 'review') DESC, active.created_at DESC, active.id LIMIT 1;
  IF FOUND THEN
    IF attempt.actor_id IS DISTINCT FROM p_actor_id THEN RETURN response || jsonb_build_object('outcome', 'unavailable'); END IF;
    RETURN response || public.tenant_rent_attempt_payload(attempt)
      || jsonb_build_object('outcome', 'existing', 'requested_amount', attempt.amount);
  END IF;

  LOOP
    INSERT INTO public.tenant_rent_payment_attempts (merchant_reference, lease_id, actor_id, landlord_id,
      channel_id, period_year, period_month, amount, phone, bill_id, plan_id)
    VALUES ('R' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 11)), p_lease_id, p_actor_id,
      quote.landlord_id, quote.channel_id, p_period_year, p_period_month, p_amount, normalized_phone, bill, p_plan_id)
    ON CONFLICT (merchant_reference) DO NOTHING RETURNING * INTO attempt;
    EXIT WHEN FOUND;
  END LOOP;

  RETURN response || public.tenant_rent_attempt_payload(attempt) || jsonb_build_object(
    'outcome', 'created', 'requested_amount', p_amount, 'phone', normalized_phone);
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_tenant_rent_payment(
  p_actor_id uuid,p_lease_id uuid,p_period_year integer,p_period_month integer,
  p_bill_id uuid,p_expected_balance numeric,p_amount numeric,p_phone text
)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT public.reserve_tenant_rent_payment(p_actor_id,p_lease_id,p_period_year,p_period_month,
    p_bill_id,p_expected_balance,p_amount,p_phone,NULL::uuid);
$$;

CREATE OR REPLACE FUNCTION public.prepare_tenant_rent_plan_payment(
  p_actor_id uuid,p_lease_id uuid,p_period_year integer,p_period_month integer,
  p_bill_id uuid,p_expected_balance numeric,p_amount numeric,p_phone text,p_plan_id uuid
)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE WHEN p_bill_id IS NULL OR p_plan_id IS NULL THEN jsonb_build_object('outcome','unavailable')
    ELSE public.reserve_tenant_rent_payment(p_actor_id,p_lease_id,p_period_year,p_period_month,
      p_bill_id,p_expected_balance,p_amount,p_phone,p_plan_id) END;
$$;

REVOKE ALL ON FUNCTION public.rent_payment_plan_quote(uuid,uuid,numeric),
  public.guard_tenant_rent_attempt_plan(),
  public.reserve_tenant_rent_payment(uuid,uuid,integer,integer,uuid,numeric,numeric,text,uuid),
  public.prepare_tenant_rent_plan_payment(uuid,uuid,integer,integer,uuid,numeric,numeric,text,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.prepare_tenant_rent_plan_payment(uuid,uuid,integer,integer,uuid,numeric,numeric,text,uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';
