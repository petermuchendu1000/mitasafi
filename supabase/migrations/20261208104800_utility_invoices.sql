-- Utility invoices have independent identity and never enter the rent ledger as rent.
CREATE TABLE IF NOT EXISTS public.utility_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES public.leases(id) ON DELETE RESTRICT,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  renter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE RESTRICT,
  category text NOT NULL CHECK (category IN ('water','electricity','garbage','internet')),
  period_start date NOT NULL CHECK (period_start BETWEEN DATE '2000-01-01' AND DATE '2099-12-01' AND extract(day FROM period_start) = 1),
  due_on date NOT NULL CHECK (isfinite(due_on) AND due_on >= period_start),
  amount numeric(12,2) NOT NULL CHECK (amount BETWEEN 1 AND 10000000),
  currency text NOT NULL DEFAULT 'KES' CHECK (currency = 'KES'),
  previous_reading numeric(14,3),
  current_reading numeric(14,3),
  rate numeric(12,2),
  issued_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  voided_at timestamptz,
  CHECK (voided_at IS NULL OR (isfinite(voided_at) AND voided_at >= issued_at)),
  CHECK ((previous_reading IS NULL AND current_reading IS NULL AND rate IS NULL)
    OR (previous_reading IS NOT NULL AND current_reading IS NOT NULL AND rate IS NOT NULL
      AND category IN ('water','electricity') AND previous_reading >= 0 AND current_reading <= 10000000
      AND current_reading > previous_reading AND rate BETWEEN 0.01 AND 10000000
      AND amount = round((current_reading-previous_reading)*rate,2)))
);
CREATE UNIQUE INDEX IF NOT EXISTS utility_invoices_one_open
  ON public.utility_invoices(lease_id,category,period_start) WHERE voided_at IS NULL;
CREATE INDEX IF NOT EXISTS utility_invoices_landlord_recent
  ON public.utility_invoices(landlord_id,period_start DESC,issued_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS utility_invoices_renter_recent
  ON public.utility_invoices(renter_id,period_start DESC,issued_at DESC,id DESC);

CREATE TABLE IF NOT EXISTS public.utility_payment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.utility_invoices(id) ON DELETE RESTRICT,
  merchant_reference text NOT NULL UNIQUE CHECK (merchant_reference COLLATE "C" ~ '^U[A-F0-9]{11}$'),
  channel_id uuid NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount BETWEEN 1 AND 10000000),
  currency text NOT NULL DEFAULT 'KES' CHECK (currency = 'KES'),
  phone text CHECK (phone COLLATE "C" ~ '^254[17][0-9]{8}$'),
  status text NOT NULL DEFAULT 'initiating' CHECK (status IN (
    'initiating','pending','processing','paid','failed','cancelled','expired','review')),
  provider_transaction_id uuid UNIQUE,
  review_reason text CHECK (review_reason IN ('missing_evidence','receipt_conflict','late_success','ownership_changed',
    'unexpected_reversal','evidence_mismatch','unknown_start')),
  last_poll_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK (status <> 'paid' OR provider_transaction_id IS NOT NULL),
  CHECK (phone IS NULL OR (status = 'initiating' AND provider_transaction_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS utility_payment_one_prompt
  ON public.utility_payment_attempts(invoice_id) WHERE status IN ('initiating','pending','processing');
CREATE INDEX IF NOT EXISTS utility_payment_attempt_invoice_recent
  ON public.utility_payment_attempts(invoice_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS utility_payment_attempt_due_poll
  ON public.utility_payment_attempts(last_poll_at NULLS FIRST,created_at,id)
  WHERE status IN ('initiating','pending','processing') OR review_reason IN ('missing_evidence','unknown_start');

CREATE TABLE IF NOT EXISTS public.utility_payment_receipts (
  invoice_id uuid PRIMARY KEY REFERENCES public.utility_invoices(id) ON DELETE RESTRICT,
  attempt_id uuid NOT NULL UNIQUE REFERENCES public.utility_payment_attempts(id) ON DELETE RESTRICT,
  payment_id uuid NOT NULL UNIQUE REFERENCES public.payments(id) ON DELETE RESTRICT,
  receipt text NOT NULL UNIQUE CHECK (public.landlord_rent_receipt(receipt) IS NOT DISTINCT FROM receipt),
  amount numeric(12,2) NOT NULL CHECK (amount BETWEEN 1 AND 10000000),
  currency text NOT NULL CHECK (currency = 'KES'),
  occurred_at timestamptz NOT NULL CHECK (isfinite(occurred_at)),
  paid_on date GENERATED ALWAYS AS ((occurred_at AT TIME ZONE 'Africa/Nairobi')::date) STORED,
  verified_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

ALTER TABLE public.utility_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.utility_payment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.utility_payment_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.utility_invoices,public.utility_payment_attempts,public.utility_payment_receipts
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.guard_utility_invoice()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL
    AND (to_jsonb(OLD) - 'voided_at') = (to_jsonb(NEW) - 'voided_at') THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Original utility invoice details are immutable.' USING ERRCODE = '23514';
END;
$$;
DROP TRIGGER IF EXISTS guard_utility_invoice ON public.utility_invoices;
CREATE TRIGGER guard_utility_invoice BEFORE UPDATE OR DELETE ON public.utility_invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_utility_invoice();

CREATE OR REPLACE FUNCTION public.guard_utility_payment_receipt()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Verified utility receipts are immutable.' USING ERRCODE = '23514';
END;
$$;
DROP TRIGGER IF EXISTS guard_utility_payment_receipt ON public.utility_payment_receipts;
CREATE TRIGGER guard_utility_payment_receipt BEFORE UPDATE OR DELETE ON public.utility_payment_receipts
  FOR EACH ROW EXECUTE FUNCTION public.guard_utility_payment_receipt();

CREATE OR REPLACE FUNCTION public.utility_lease_scope(p_lease_id uuid)
RETURNS TABLE (lease_id uuid,tenant_id uuid,renter_id uuid,landlord_id uuid,unit_id uuid,unit_label text,
  start_date date,end_date date,terminated_at timestamptz,is_current boolean,unit_currency text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT lease.id,tenant.id,tenant.user_id,lease.landlord_id,unit.id,
    left(concat_ws(' · ',nullif(btrim(building.name),''),coalesce(nullif(btrim(unit.unit_number),''),'Unit')),200),
    lease.start_date,lease.end_date,lease.terminated_at,
    lease.status = 'active' AND lease.start_date <= local_day.today
      AND (lease.end_date IS NULL OR lease.end_date >= local_day.today)
      AND (lease.terminated_at IS NULL OR (lease.terminated_at AT TIME ZONE 'Africa/Nairobi')::date >= local_day.today),
    upper(btrim(unit.currency))
  FROM public.leases AS lease
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = lease.landlord_id
  JOIN public.units AS unit ON unit.id = lease.unit_id AND unit.landlord_id = lease.landlord_id
  LEFT JOIN public.buildings AS building ON building.id = unit.building_id AND building.landlord_id = lease.landlord_id
  CROSS JOIN LATERAL (SELECT (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date AS today) AS local_day
  WHERE lease.id = p_lease_id AND (unit.building_id IS NULL OR building.id IS NOT NULL);
$$;

CREATE OR REPLACE FUNCTION public.issue_utility_invoice(
  p_actor_id uuid,p_lease_id uuid,p_category text,p_period date,p_due_on date,p_terms jsonb
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today constant date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  scope record;
  invoice public.utility_invoices%ROWTYPE;
  charge numeric;
  previous numeric;
  current_reading numeric;
  rate numeric;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF p_category IS NULL OR p_category NOT IN ('water','electricity','garbage','internet')
    OR NOT public.landlord_rent_settlement_month_valid(p_period) OR p_period > DATE '2099-12-01'
    OR p_due_on IS NULL OR p_due_on < p_period OR p_due_on > today + 180 OR jsonb_typeof(p_terms) IS DISTINCT FROM 'object'
  THEN RETURN jsonb_build_object('outcome','invalid'); END IF;

  IF p_terms ? 'amount' AND p_terms - 'amount' = '{}'::jsonb AND jsonb_typeof(p_terms->'amount') = 'number' THEN
    charge := (p_terms->>'amount')::numeric;
  ELSIF p_category IN ('water','electricity') AND p_terms - ARRAY['previous','current','rate'] = '{}'::jsonb
    AND jsonb_typeof(p_terms->'previous') = 'number' AND jsonb_typeof(p_terms->'current') = 'number'
    AND jsonb_typeof(p_terms->'rate') = 'number' THEN
    previous := (p_terms->>'previous')::numeric;
    current_reading := (p_terms->>'current')::numeric;
    rate := (p_terms->>'rate')::numeric;
    IF previous < 0 OR current_reading > 10000000 OR current_reading <= previous OR rate NOT BETWEEN 0.01 AND 10000000
      OR previous <> round(previous,3) OR current_reading <> round(current_reading,3) OR rate <> round(rate,2)
    THEN RETURN jsonb_build_object('outcome','invalid'); END IF;
    charge := round((current_reading-previous)*rate,2);
  ELSE RETURN jsonb_build_object('outcome','invalid'); END IF;
  IF charge NOT BETWEEN 1 AND 10000000 OR charge <> round(charge,2) THEN RETURN jsonb_build_object('outcome','invalid'); END IF;

  PERFORM 1 FROM public.leases WHERE id = p_lease_id AND landlord_id = p_actor_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM 1 FROM public.leases AS lease
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
  JOIN public.units AS unit ON unit.id = lease.unit_id
  WHERE lease.id = p_lease_id FOR SHARE OF tenant,unit;
  SELECT * INTO scope FROM public.utility_lease_scope(p_lease_id) AS lease
  WHERE lease.landlord_id = p_actor_id AND lease.is_current AND lease.unit_currency = 'KES'
    AND lease.renter_id IS DISTINCT FROM p_actor_id AND public.rent_notice_actor_active(lease.renter_id)
    AND lease.start_date < (p_period + interval '1 month')::date
    AND (lease.end_date IS NULL OR lease.end_date >= p_period)
    AND (lease.terminated_at IS NULL OR (lease.terminated_at AT TIME ZONE 'Africa/Nairobi')::date >= p_period);
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;

  SELECT * INTO invoice FROM public.utility_invoices
  WHERE lease_id = p_lease_id AND category = p_category AND period_start = p_period AND voided_at IS NULL;
  IF FOUND THEN
    RETURN jsonb_build_object('id',invoice.id,'outcome',CASE WHEN ROW(invoice.amount,invoice.due_on,invoice.previous_reading,
      invoice.current_reading,invoice.rate,invoice.renter_id,invoice.tenant_id,invoice.unit_id,invoice.landlord_id)
      IS NOT DISTINCT FROM ROW(charge,p_due_on,previous,current_reading,rate,scope.renter_id,scope.tenant_id,scope.unit_id,p_actor_id)
      THEN 'duplicate' ELSE 'conflict' END);
  END IF;

  INSERT INTO public.utility_invoices(lease_id,tenant_id,renter_id,landlord_id,unit_id,category,period_start,due_on,
    amount,previous_reading,current_reading,rate)
  VALUES (p_lease_id,scope.tenant_id,scope.renter_id,p_actor_id,scope.unit_id,p_category,p_period,p_due_on,
    charge,previous,current_reading,rate) RETURNING * INTO invoice;
  RETURN jsonb_build_object('outcome','issued','id',invoice.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.void_utility_invoice(p_actor_id uuid,p_invoice_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  invoice public.utility_invoices%ROWTYPE;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  SELECT bill.* INTO invoice FROM public.utility_invoices AS bill
  JOIN LATERAL public.utility_lease_scope(bill.lease_id) AS lease
    ON lease.landlord_id = bill.landlord_id AND lease.tenant_id = bill.tenant_id AND lease.unit_id = bill.unit_id
  WHERE bill.id = p_invoice_id AND bill.landlord_id = p_actor_id FOR UPDATE OF bill;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF invoice.voided_at IS NOT NULL THEN RETURN jsonb_build_object('outcome','void','id',invoice.id); END IF;
  IF EXISTS (SELECT 1 FROM public.utility_payment_attempts AS attempt
      WHERE attempt.invoice_id = invoice.id AND attempt.status IN ('initiating','pending','processing','review','paid'))
    OR EXISTS (SELECT 1 FROM public.utility_payment_receipts AS receipt WHERE receipt.invoice_id = invoice.id)
  THEN RETURN jsonb_build_object('outcome','conflict','id',invoice.id); END IF;
  UPDATE public.utility_invoices SET voided_at = clock_timestamp() WHERE id = invoice.id;
  RETURN jsonb_build_object('outcome','void','id',invoice.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_utility_invoices(
  p_actor_id uuid,p_side text,p_limit integer DEFAULT 25,p_offset integer DEFAULT 0,p_lease_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  IF p_side = 'landlord' THEN PERFORM public.require_landlord_rent_actor(p_actor_id);
  ELSIF p_side IS DISTINCT FROM 'tenant' OR NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN NULL; END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000
  THEN RAISE EXCEPTION 'Choose a valid utility invoice page.' USING ERRCODE = '22023'; END IF;
  IF p_lease_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.utility_lease_scope(p_lease_id) AS scope
    WHERE (p_side = 'landlord' AND scope.landlord_id = p_actor_id)
      OR (p_side = 'tenant' AND scope.renter_id = p_actor_id)) THEN RETURN NULL; END IF;

  WITH owned AS MATERIALIZED (
    SELECT bill.*,lease.unit_label
    FROM public.utility_invoices AS bill
    JOIN LATERAL public.utility_lease_scope(bill.lease_id) AS lease
      ON lease.landlord_id = bill.landlord_id AND lease.tenant_id = bill.tenant_id AND lease.unit_id = bill.unit_id
    WHERE (p_lease_id IS NULL OR bill.lease_id = p_lease_id)
      AND ((p_side = 'landlord' AND bill.landlord_id = p_actor_id)
        OR (p_side = 'tenant' AND bill.renter_id = p_actor_id AND lease.renter_id = p_actor_id))
  ), eligible AS (
    SELECT scope.lease_id AS id,scope.unit_label
    FROM public.leases AS lease JOIN LATERAL public.utility_lease_scope(lease.id) AS scope
      ON scope.is_current AND scope.unit_currency = 'KES' AND scope.renter_id IS DISTINCT FROM p_actor_id
        AND public.rent_notice_actor_active(scope.renter_id)
    WHERE p_side = 'landlord' AND lease.landlord_id = p_actor_id AND (p_lease_id IS NULL OR lease.id = p_lease_id)
    ORDER BY scope.unit_label,scope.lease_id LIMIT 100
  ), page AS (
    SELECT bill.id,bill.lease_id,bill.unit_label,bill.category,to_char(bill.period_start,'YYYY-MM') AS period,
      bill.due_on,bill.amount,bill.currency,bill.previous_reading AS previous,bill.current_reading AS current,bill.rate,
      CASE WHEN bill.voided_at IS NOT NULL THEN 'void' WHEN proof.invoice_id IS NOT NULL THEN 'paid'
        WHEN activity.needs_review THEN 'review' WHEN activity.in_progress THEN 'processing' ELSE 'unpaid' END AS status,
      proof.paid_on,proof.receipt,activity.needs_review,bill.period_start,bill.issued_at
    FROM (SELECT * FROM owned ORDER BY period_start DESC,issued_at DESC,id DESC LIMIT p_limit OFFSET p_offset) AS bill
    LEFT JOIN public.utility_payment_receipts AS proof ON proof.invoice_id = bill.id
    CROSS JOIN LATERAL (SELECT coalesce(bool_or(attempt.status = 'review' OR attempt.review_reason IS NOT NULL),false) AS needs_review,
      coalesce(bool_or(attempt.status IN ('initiating','pending','processing')),false) AS in_progress
      FROM public.utility_payment_attempts AS attempt WHERE attempt.invoice_id = bill.id) AS activity
  )
  SELECT jsonb_build_object('count',(SELECT count(*) FROM owned),
    'rows',coalesce((SELECT jsonb_agg(to_jsonb(page) - ARRAY['period_start','issued_at']
      ORDER BY page.period_start DESC,page.issued_at DESC,page.id DESC) FROM page),'[]'::jsonb),
    'eligible_leases',coalesce((SELECT jsonb_agg(to_jsonb(eligible) ORDER BY eligible.unit_label,eligible.id) FROM eligible),'[]'::jsonb))
    INTO result;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_utility_invoice(),public.guard_utility_payment_receipt(),
  public.utility_lease_scope(uuid),public.issue_utility_invoice(uuid,uuid,text,date,date,jsonb),
  public.void_utility_invoice(uuid,uuid),public.get_utility_invoices(uuid,text,integer,integer,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.issue_utility_invoice(uuid,uuid,text,date,date,jsonb),
  public.void_utility_invoice(uuid,uuid),public.get_utility_invoices(uuid,text,integer,integer,uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
