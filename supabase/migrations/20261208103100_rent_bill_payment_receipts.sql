-- Hold an exact bill and amount before sending a payment prompt. The payments
-- table remains the ledger. A separate immutable receipt stores verified evidence.
ALTER TABLE public.tenant_rent_payment_attempts
  ADD COLUMN IF NOT EXISTS bill_id uuid REFERENCES public.rent_bills(id) ON DELETE RESTRICT;
ALTER TABLE public.tenant_rent_payment_attempts
  DROP CONSTRAINT IF EXISTS tenant_rent_payment_attempts_review_reason_check,
  ADD CONSTRAINT tenant_rent_payment_attempts_review_reason_check CHECK (review_reason IN (
    'receipt_conflict', 'missing_evidence', 'ownership_changed', 'unexpected_reversal', 'evidence_mismatch'));

CREATE INDEX IF NOT EXISTS tenant_rent_attempt_bill
  ON public.tenant_rent_payment_attempts (bill_id) WHERE bill_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS tenant_rent_attempt_landlord_recent
  ON public.tenant_rent_payment_attempts (landlord_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS tenant_rent_attempt_landlord_review
  ON public.tenant_rent_payment_attempts (landlord_id, created_at DESC, id DESC)
  WHERE status = 'review' OR review_reason IS NOT NULL;
GRANT SELECT (actor_id, bill_id) ON public.tenant_rent_payment_attempts TO service_role;

CREATE TABLE IF NOT EXISTS public.tenant_rent_receipts (
  attempt_id uuid PRIMARY KEY REFERENCES public.tenant_rent_payment_attempts(id) ON DELETE RESTRICT,
  bill_id uuid REFERENCES public.rent_bills(id) ON DELETE RESTRICT,
  payment_id uuid NOT NULL UNIQUE REFERENCES public.payments(id) ON DELETE RESTRICT,
  period_year integer NOT NULL CHECK (period_year BETWEEN 2000 AND 9999),
  period_month integer NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  amount numeric(12,2) NOT NULL CHECK (amount BETWEEN 1 AND 10000000),
  currency text NOT NULL CHECK (currency = 'KES'),
  receipt text NOT NULL UNIQUE CHECK (public.landlord_rent_receipt(receipt) IS NOT DISTINCT FROM receipt),
  paid_on date NOT NULL CHECK (isfinite(paid_on)),
  verified_at timestamptz NOT NULL CHECK (isfinite(verified_at))
);
CREATE INDEX IF NOT EXISTS tenant_rent_receipt_bill
  ON public.tenant_rent_receipts (bill_id) WHERE bill_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.tenant_rent_payment_events (
  attempt_id uuid PRIMARY KEY REFERENCES public.tenant_rent_receipts(attempt_id) ON DELETE RESTRICT,
  event_type text NOT NULL DEFAULT 'payment.confirmed' CHECK (event_type = 'payment.confirmed'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

ALTER TABLE public.tenant_rent_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_rent_payment_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tenant_rent_receipts, public.tenant_rent_payment_events
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.tenant_rent_receipts, public.tenant_rent_payment_events TO service_role;

CREATE OR REPLACE FUNCTION public.guard_tenant_rent_attempt_bill()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(OLD.bill_id, OLD.lease_id, OLD.landlord_id, OLD.period_year,
      OLD.period_month, OLD.currency, OLD.amount) IS NOT DISTINCT FROM ROW(NEW.bill_id,
      NEW.lease_id, NEW.landlord_id, NEW.period_year, NEW.period_month, NEW.currency, NEW.amount) THEN
      RETURN NEW;
    END IF;
    IF OLD.bill_id IS NOT NULL THEN
      -- Legacy attempt FKs may attempt SET NULL before the issued bill's
      -- RESTRICT checks run. Keep the same foreign-key deletion failure.
      IF NEW.lease_id IS NULL OR NEW.landlord_id IS NULL THEN
        RAISE EXCEPTION 'A rent bill attempt must keep its lease and landlord' USING ERRCODE = '23503';
      END IF;
      RAISE EXCEPTION 'The bill and reserved payment amount cannot change' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.bill_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.rent_bills AS bill WHERE bill.id = NEW.bill_id
      AND bill.lease_id = NEW.lease_id AND bill.landlord_id = NEW.landlord_id
      AND bill.period_start = make_date(NEW.period_year, NEW.period_month, 1)
      AND bill.currency = NEW.currency AND NEW.amount <= bill.amount
  ) THEN
    RAISE EXCEPTION 'Rent attempt must match the selected bill' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_tenant_rent_attempt_bill ON public.tenant_rent_payment_attempts;
CREATE TRIGGER guard_tenant_rent_attempt_bill BEFORE INSERT OR UPDATE OF bill_id, lease_id, landlord_id,
  period_year, period_month, currency, amount ON public.tenant_rent_payment_attempts
  FOR EACH ROW EXECUTE FUNCTION public.guard_tenant_rent_attempt_bill();

CREATE OR REPLACE FUNCTION public.tenant_rent_confirmed_receipt_data(
  p_attempt public.tenant_rent_payment_attempts
)
RETURNS TABLE (paid_on date)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT payment.payment_date FROM public.payments AS payment
  WHERE p_attempt.status = 'paid' AND p_attempt.provider_transaction_id IS NOT NULL
    AND p_attempt.receipt IS NOT NULL AND p_attempt.amount = payment.amount
    AND payment.id = p_attempt.payment_id AND payment.lease_id = p_attempt.lease_id
    AND payment.period_year = p_attempt.period_year AND payment.period_month = p_attempt.period_month
    AND payment.status = 'confirmed' AND payment.payment_type = 'rent' AND payment.payment_method = 'mpesa'
    AND isfinite(payment.payment_date)
    AND ((payment.mpesa_receipt IS NOT NULL AND public.landlord_rent_receipt(payment.mpesa_receipt) = p_attempt.receipt)
      OR (payment.mpesa_receipt IS NULL AND public.landlord_rent_receipt(payment.reference_number) = p_attempt.receipt));
$$;

CREATE OR REPLACE FUNCTION public.capture_tenant_rent_receipt()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  WITH captured AS (
    INSERT INTO public.tenant_rent_receipts (attempt_id, bill_id, payment_id, period_year, period_month,
      amount, currency, receipt, paid_on, verified_at)
    SELECT NEW.id, NEW.bill_id, NEW.payment_id, NEW.period_year, NEW.period_month,
      NEW.amount, NEW.currency, NEW.receipt, evidence.paid_on, statement_timestamp()
    FROM public.tenant_rent_confirmed_receipt_data(NEW) AS evidence
    ON CONFLICT (attempt_id) DO NOTHING RETURNING attempt_id
  )
  INSERT INTO public.tenant_rent_payment_events (attempt_id)
  SELECT attempt_id FROM captured ON CONFLICT (attempt_id) DO NOTHING;

  IF NOT EXISTS (SELECT 1 FROM public.tenant_rent_receipts WHERE attempt_id = NEW.id) THEN
    RAISE EXCEPTION 'Paid rent attempt is missing verified ledger evidence' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS capture_tenant_rent_receipt ON public.tenant_rent_payment_attempts;
CREATE TRIGGER capture_tenant_rent_receipt AFTER UPDATE OF status ON public.tenant_rent_payment_attempts
  FOR EACH ROW WHEN (NEW.status = 'paid' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.capture_tenant_rent_receipt();

-- Existing verified history gets downloadable evidence. Only a new transition
-- to paid may enqueue a confirmation event.
INSERT INTO public.tenant_rent_receipts (attempt_id, bill_id, payment_id, period_year, period_month,
  amount, currency, receipt, paid_on, verified_at)
SELECT attempt.id, attempt.bill_id, attempt.payment_id, attempt.period_year, attempt.period_month,
  attempt.amount, attempt.currency, attempt.receipt, evidence.paid_on, attempt.updated_at
FROM public.tenant_rent_payment_attempts AS attempt
CROSS JOIN LATERAL public.tenant_rent_confirmed_receipt_data(attempt) AS evidence
WHERE attempt.status = 'paid' AND isfinite(attempt.updated_at)
ON CONFLICT (attempt_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.tenant_rent_attempt_payload(p_attempt public.tenant_rent_payment_attempts)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT jsonb_build_object('attempt_id', p_attempt.id, 'merchant_reference', p_attempt.merchant_reference,
    'channel_id', p_attempt.channel_id, 'status', p_attempt.status,
    'provider_transaction_id', p_attempt.provider_transaction_id, 'receipt', p_attempt.receipt,
    'attempt_amount', p_attempt.amount, 'attempt_period_year', p_attempt.period_year,
    'attempt_period_month', p_attempt.period_month, 'attempt_bill_id', p_attempt.bill_id,
    'review_reason', p_attempt.review_reason);
$$;

CREATE OR REPLACE FUNCTION public.rent_bill_accepts_partial(p_landlord_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT coalesce((SELECT settings.accept_partial_payment FROM public.landlord_settings AS settings
    WHERE settings.landlord_id = p_landlord_id), true);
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
BEGIN
  PERFORM public.ensure_tenant_rent_bill(p_actor_id, p_lease_id);
  checkout := public.read_tenant_rent_bill_checkout(p_actor_id, p_lease_id, p_period_year, p_period_month);
  IF checkout = '{"outcome":"unavailable"}'::jsonb THEN RETURN checkout; END IF;
  IF checkout->>'bill_id' IS NOT NULL AND checkout->>'currency' = 'KES'
    AND checkout->>'outcome' IN ('available', 'unsupported_amount') THEN
    SELECT public.rent_bill_accepts_partial(bill.landlord_id) INTO allow_partial
    FROM public.rent_bills AS bill WHERE bill.id = (checkout->>'bill_id')::uuid;
    balance := (checkout->>'amount')::numeric;
    IF balance BETWEEN 1 AND 10000000 THEN
      maximum := balance;
    ELSIF allow_partial AND balance > 10000000 THEN
      maximum := least(10000000, balance - 1);
      checkout := checkout || jsonb_build_object('outcome', 'available');
    END IF;
  END IF;
  RETURN checkout || jsonb_build_object('allow_partial_payment', coalesce(allow_partial, false),
    'max_payment_amount', maximum);
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_tenant_rent_payment(
  p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer,
  p_bill_id uuid, p_expected_balance numeric, p_amount numeric, p_phone text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  month_start date;
  normalized_phone text;
  quote record;
  bill uuid;
  attempt public.tenant_rent_payment_attempts%ROWTYPE;
  response jsonb;
BEGIN
  IF p_lease_id IS NULL OR p_period_year IS NULL OR p_period_month IS NULL
    OR p_period_year NOT BETWEEN 2000 AND 9999 OR p_period_month NOT BETWEEN 1 AND 12
    OR p_expected_balance IS NULL OR p_expected_balance NOT BETWEEN 0 AND 9999999999.99
    OR p_expected_balance <> round(p_expected_balance, 2)
    OR p_amount IS NULL OR p_amount NOT BETWEEN 0 AND 9999999999.99 OR p_amount <> round(p_amount, 2)
    OR (p_bill_id IS NULL AND p_amount NOT BETWEEN 1 AND 10000000)
    OR p_phone IS NULL OR btrim(p_phone) COLLATE "C" !~ '^(0|[+]?254)[17][0-9]{8}$' THEN
    RAISE EXCEPTION 'Enter a valid rent amount, month and M-Pesa number.' USING ERRCODE = '22023';
  END IF;
  month_start := make_date(p_period_year, p_period_month, 1);
  IF month_start > today THEN RETURN jsonb_build_object('outcome', 'unavailable'); END IF;
  normalized_phone := '254' || right(btrim(p_phone), 9);

  -- Automatic receipts and existing landlord recording serialize on this lease.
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
  IF p_amount < quote.amount AND (p_bill_id IS NULL OR NOT public.rent_bill_accepts_partial(quote.landlord_id)) THEN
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
      channel_id, period_year, period_month, amount, phone, bill_id)
    VALUES ('R' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 11)), p_lease_id, p_actor_id,
      quote.landlord_id, quote.channel_id, p_period_year, p_period_month, p_amount, normalized_phone, bill)
    ON CONFLICT (merchant_reference) DO NOTHING RETURNING * INTO attempt;
    EXIT WHEN FOUND;
  END LOOP;

  RETURN response || public.tenant_rent_attempt_payload(attempt) || jsonb_build_object(
    'outcome', 'created', 'requested_amount', p_amount, 'phone', normalized_phone);
END;
$$;

CREATE OR REPLACE FUNCTION public.prepare_tenant_rent_payment(
  p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer,
  p_expected_amount numeric, p_phone text
)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.reserve_tenant_rent_payment(p_actor_id, p_lease_id, p_period_year, p_period_month,
    NULL, p_expected_amount, p_expected_amount, p_phone);
$$;

CREATE OR REPLACE FUNCTION public.prepare_tenant_rent_bill_payment(
  p_actor_id uuid, p_lease_id uuid, p_period_year integer, p_period_month integer,
  p_bill_id uuid, p_expected_balance numeric, p_amount numeric, p_phone text
)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE WHEN p_bill_id IS NULL THEN jsonb_build_object('outcome', 'unavailable')
  ELSE public.reserve_tenant_rent_payment(p_actor_id, p_lease_id, p_period_year, p_period_month,
    p_bill_id, p_expected_balance, p_amount, p_phone) END;
$$;

CREATE OR REPLACE FUNCTION public.get_tenant_rent_payment_receipt(p_actor_id uuid, p_attempt_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('attempt_id', receipt.attempt_id, 'bill_id', receipt.bill_id,
    'period_year', receipt.period_year, 'period_month', receipt.period_month, 'amount', receipt.amount,
    'currency', receipt.currency, 'receipt', receipt.receipt, 'paid_on', receipt.paid_on)
  FROM public.tenant_rent_receipts AS receipt
  JOIN public.tenant_rent_payment_attempts AS attempt ON attempt.id = receipt.attempt_id
  WHERE receipt.attempt_id = p_attempt_id AND public.admin_audit_live_profile(p_actor_id)
    AND (attempt.actor_id = p_actor_id OR (
      attempt.landlord_id = p_actor_id
      AND EXISTS (SELECT 1 FROM public.leases AS lease WHERE lease.id = attempt.lease_id AND lease.landlord_id = p_actor_id)
      AND EXISTS (SELECT 1 FROM public.user_roles AS role
        WHERE role.user_id = p_actor_id AND role.role = 'landlord' AND role.is_active)
    ));
$$;

-- Preserve the existing identity, amount, channel and receipt reconciliation
-- in one code path. Provider anomalies can flag this record without changing
-- settled ledger evidence or creating a second confirmation.
DO $$
BEGIN
  IF to_regprocedure('public.apply_tenant_rent_payment_evidence(uuid,text,text,numeric,text,text,timestamptz,uuid)') IS NULL THEN
    ALTER FUNCTION public.apply_tenant_rent_payment(uuid,text,text,numeric,text,text,timestamptz,uuid)
      RENAME TO apply_tenant_rent_payment_evidence;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_tenant_rent_payment(
  p_provider_transaction_id uuid, p_merchant_reference text, p_status text, p_amount numeric, p_currency text,
  p_receipt text DEFAULT NULL, p_occurred_at timestamptz DEFAULT NULL, p_channel_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
  reason text;
  flagged public.tenant_rent_payment_attempts%ROWTYPE;
BEGIN
  result := public.apply_tenant_rent_payment_evidence(p_provider_transaction_id, p_merchant_reference,
    p_status, p_amount, p_currency, p_receipt, p_occurred_at, p_channel_id);
  IF result->>'outcome' = 'mismatch' AND p_status IN ('PENDING', 'PROCESSING', 'SUCCESS', 'FAILED',
    'CANCELLED', 'EXPIRED', 'REVERSED') AND p_channel_id IS NOT NULL THEN
    reason := 'evidence_mismatch';
  ELSIF result->>'outcome' = 'already_paid' AND p_status = 'REVERSED' THEN
    reason := 'unexpected_reversal';
  END IF;
  IF reason IS NOT NULL THEN
    UPDATE public.tenant_rent_payment_attempts AS attempt SET review_reason = reason,
      updated_at = statement_timestamp()
    WHERE attempt.provider_transaction_id = p_provider_transaction_id
      AND attempt.merchant_reference = p_merchant_reference
      AND (p_channel_id IS NULL OR attempt.channel_id = p_channel_id)
      AND (attempt.review_reason IS NULL OR (reason = 'unexpected_reversal' AND attempt.review_reason = 'evidence_mismatch'))
    RETURNING * INTO flagged;
    IF FOUND THEN
      RETURN result || public.tenant_rent_attempt_payload(flagged);
    END IF;
  END IF;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_tenant_rent_attempt_bill(), public.capture_tenant_rent_receipt(),
  public.tenant_rent_confirmed_receipt_data(public.tenant_rent_payment_attempts), public.rent_bill_accepts_partial(uuid),
  public.reserve_tenant_rent_payment(uuid,uuid,integer,integer,uuid,numeric,numeric,text),
  public.prepare_tenant_rent_bill_payment(uuid,uuid,integer,integer,uuid,numeric,numeric,text),
  public.get_tenant_rent_payment_receipt(uuid,uuid),
  public.apply_tenant_rent_payment_evidence(uuid,text,text,numeric,text,text,timestamptz,uuid),
  public.apply_tenant_rent_payment(uuid,text,text,numeric,text,text,timestamptz,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_tenant_rent_bill_payment(uuid,uuid,integer,integer,uuid,numeric,numeric,text),
  public.get_tenant_rent_payment_receipt(uuid,uuid),
  public.apply_tenant_rent_payment(uuid,text,text,numeric,text,text,timestamptz,uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';
