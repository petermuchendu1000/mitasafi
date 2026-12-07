-- Each channel is provisioned and verified by platform operations for one
-- landlord. An absent mapping never falls back to a platform default channel.
CREATE TABLE IF NOT EXISTS public.landlord_palpluss_channels (
  landlord_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  channel_id uuid NOT NULL UNIQUE,
  enabled boolean NOT NULL DEFAULT false,
  verified_at timestamptz NOT NULL CHECK (isfinite(verified_at))
);

CREATE TABLE IF NOT EXISTS public.tenant_rent_payment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_reference text NOT NULL UNIQUE CHECK (merchant_reference COLLATE "C" ~ '^R[A-F0-9]{11}$'),
  lease_id uuid REFERENCES public.leases(id) ON DELETE SET NULL,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  landlord_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  channel_id uuid NOT NULL,
  period_year integer NOT NULL CHECK (period_year BETWEEN 2000 AND 9999),
  period_month integer NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  amount numeric(12,2) NOT NULL CHECK (amount BETWEEN 1 AND 10000000),
  currency text NOT NULL DEFAULT 'KES' CHECK (currency = 'KES'),
  phone text CHECK (phone COLLATE "C" ~ '^254[17][0-9]{8}$'),
  status text NOT NULL DEFAULT 'initiating' CHECK (status IN (
    'initiating', 'pending', 'processing', 'paid', 'failed', 'cancelled', 'expired', 'review')),
  provider_transaction_id uuid UNIQUE,
  receipt text UNIQUE CHECK (receipt IS NULL OR public.landlord_rent_receipt(receipt) IS NOT DISTINCT FROM receipt),
  payment_id uuid UNIQUE REFERENCES public.payments(id) ON DELETE SET NULL,
  last_poll_at timestamptz,
  review_reason text CHECK (review_reason IN ('receipt_conflict', 'missing_evidence', 'ownership_changed', 'unexpected_reversal')),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK (status <> 'paid' OR (receipt IS NOT NULL AND provider_transaction_id IS NOT NULL)),
  CHECK (phone IS NULL OR (status = 'initiating' AND provider_transaction_id IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS tenant_rent_one_unresolved_attempt
  ON public.tenant_rent_payment_attempts (lease_id)
  WHERE status IN ('initiating', 'pending', 'processing');
CREATE INDEX IF NOT EXISTS tenant_rent_attempts_lease_recent
  ON public.tenant_rent_payment_attempts (lease_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tenant_rent_attempts_awaiting_poll
  ON public.tenant_rent_payment_attempts (last_poll_at NULLS FIRST, created_at)
  WHERE status IN ('initiating', 'pending', 'processing') OR review_reason = 'missing_evidence';

ALTER TABLE public.landlord_palpluss_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_rent_payment_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.landlord_palpluss_channels, public.tenant_rent_payment_attempts
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.landlord_palpluss_channels TO service_role;
GRANT SELECT (id, lease_id, landlord_id, period_year, period_month, amount, currency, status,
  receipt, payment_id, review_reason, created_at, updated_at) ON public.tenant_rent_payment_attempts TO service_role;

CREATE OR REPLACE FUNCTION public.tenant_rent_checkout_quote(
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

CREATE OR REPLACE FUNCTION public.tenant_rent_attempt_payload(p_attempt public.tenant_rent_payment_attempts)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT jsonb_build_object('attempt_id', p_attempt.id, 'merchant_reference', p_attempt.merchant_reference,
    'channel_id', p_attempt.channel_id, 'status', p_attempt.status,
    'provider_transaction_id', p_attempt.provider_transaction_id, 'receipt', p_attempt.receipt,
    'attempt_amount', p_attempt.amount, 'attempt_period_year', p_attempt.period_year,
    'attempt_period_month', p_attempt.period_month);
$$;

CREATE OR REPLACE FUNCTION public.get_tenant_rent_checkout(p_actor_id uuid, p_lease_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  month_start date := date_trunc('month', statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  quote_year integer := EXTRACT(YEAR FROM month_start);
  quote_month integer := EXTRACT(MONTH FROM month_start);
  quote record;
  attempt public.tenant_rent_payment_attempts%ROWTYPE;
  outcome text;
BEGIN
  SELECT payment.* INTO attempt FROM public.tenant_rent_payment_attempts AS payment
  JOIN public.leases AS lease ON lease.id = payment.lease_id AND lease.landlord_id = payment.landlord_id
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.user_id = p_actor_id
  WHERE payment.lease_id = p_lease_id AND payment.actor_id = p_actor_id
    AND public.admin_audit_live_profile(p_actor_id)
    AND ((payment.period_year = quote_year AND payment.period_month = quote_month)
      OR payment.status IN ('initiating', 'pending', 'processing', 'review'))
  ORDER BY (payment.status IN ('initiating', 'pending', 'processing')) DESC,
    (payment.status = 'review') DESC, payment.created_at DESC, payment.id
  LIMIT 1;
  SELECT * INTO quote FROM public.tenant_rent_checkout_quote(p_actor_id, p_lease_id, month_start);
  IF NOT FOUND THEN
    -- An expired lease cannot start another charge. Its already-started payment
    -- can still be monitored and matched if the tenant owns the attempt.
    IF attempt.id IS NULL THEN RETURN jsonb_build_object('outcome', 'unavailable'); END IF;
    RETURN public.tenant_rent_attempt_payload(attempt) || jsonb_build_object('outcome', 'unavailable');
  END IF;
  outcome := CASE
    WHEN quote.amount = 0 THEN 'already_paid'
    WHEN quote.channel_id IS NULL THEN 'unavailable'
    WHEN quote.amount NOT BETWEEN 1 AND 10000000 THEN 'unsupported_amount'
    ELSE 'available'
  END;
  RETURN public.tenant_rent_attempt_payload(attempt) || jsonb_build_object(
    'outcome', outcome, 'amount', quote.amount, 'currency', 'KES', 'period_year', quote_year,
    'period_month', quote_month, 'channel_id', COALESCE(attempt.channel_id, quote.channel_id));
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
    OR p_period_year NOT BETWEEN 2000 AND EXTRACT(YEAR FROM today)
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

CREATE OR REPLACE FUNCTION public.get_tenant_rent_payment(p_actor_id uuid, p_attempt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  attempt public.tenant_rent_payment_attempts%ROWTYPE;
BEGIN
  SELECT payment.* INTO attempt FROM public.tenant_rent_payment_attempts AS payment
  JOIN public.leases AS lease ON lease.id = payment.lease_id
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.user_id = p_actor_id
  WHERE payment.id = p_attempt_id AND payment.actor_id = p_actor_id AND public.admin_audit_live_profile(p_actor_id);
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unavailable'); END IF;
  RETURN public.tenant_rent_attempt_payload(attempt) || jsonb_build_object('outcome', 'available',
    'amount', attempt.amount, 'currency', attempt.currency, 'period_year', attempt.period_year, 'period_month', attempt.period_month);
END;
$$;

CREATE OR REPLACE FUNCTION public.bind_tenant_rent_payment(
  p_attempt_id uuid, p_provider_transaction_id uuid, p_merchant_reference text, p_channel_id uuid,
  p_amount numeric, p_currency text
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  attempt public.tenant_rent_payment_attempts%ROWTYPE;
BEGIN
  IF p_provider_transaction_id IS NULL THEN RETURN jsonb_build_object('outcome', 'mismatch'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_provider_transaction_id::text, 262121026));
  SELECT * INTO attempt FROM public.tenant_rent_payment_attempts WHERE id = p_attempt_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unavailable'); END IF;
  IF attempt.merchant_reference IS DISTINCT FROM p_merchant_reference
    OR attempt.channel_id IS DISTINCT FROM p_channel_id OR attempt.amount IS DISTINCT FROM p_amount
    OR attempt.currency IS DISTINCT FROM p_currency OR (attempt.provider_transaction_id IS NOT NULL
      AND attempt.provider_transaction_id IS DISTINCT FROM p_provider_transaction_id)
    OR EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts
      WHERE provider_transaction_id = p_provider_transaction_id AND id <> attempt.id) THEN
    RETURN jsonb_build_object('outcome', 'mismatch');
  END IF;
  UPDATE public.tenant_rent_payment_attempts SET provider_transaction_id = p_provider_transaction_id,
    phone = NULL, status = CASE WHEN status = 'initiating' THEN 'pending' ELSE status END,
    updated_at = statement_timestamp() WHERE id = attempt.id RETURNING * INTO attempt;
  RETURN public.tenant_rent_attempt_payload(attempt) || jsonb_build_object('outcome', 'bound');
END;
$$;

CREATE OR REPLACE FUNCTION public.fail_tenant_rent_payment_start(p_attempt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  attempt public.tenant_rent_payment_attempts%ROWTYPE;
BEGIN
  UPDATE public.tenant_rent_payment_attempts SET status = 'failed', phone = NULL, updated_at = statement_timestamp()
  WHERE id = p_attempt_id AND status = 'initiating' AND provider_transaction_id IS NULL RETURNING * INTO attempt;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unchanged'); END IF;
  RETURN public.tenant_rent_attempt_payload(attempt) || jsonb_build_object('outcome', 'failed');
END;
$$;

-- The application calls this only with a verified PalPluss transaction.
-- It may supplement an authoritative status response with a receipt from an
-- authenticated callback for the same transaction.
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
    AND upper(btrim(unit.currency)) = 'KES'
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

CREATE OR REPLACE FUNCTION public.claim_tenant_rent_payment_poll(p_actor_id uuid, p_lease_id uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  checkout jsonb := public.get_tenant_rent_checkout(p_actor_id, p_lease_id);
  claimed uuid;
BEGIN
  IF checkout->>'attempt_id' IS NULL THEN
    RETURN checkout || jsonb_build_object('outcome', 'unavailable');
  END IF;
  UPDATE public.tenant_rent_payment_attempts SET last_poll_at = statement_timestamp()
  WHERE id = (checkout->>'attempt_id')::uuid AND actor_id = p_actor_id
    AND (
      (status = 'initiating' AND created_at <= statement_timestamp() - interval '20 seconds')
      OR ((status IN ('pending', 'processing') OR review_reason = 'missing_evidence')
        AND provider_transaction_id IS NOT NULL)
    )
    AND (last_poll_at IS NULL OR last_poll_at <= statement_timestamp() - interval '20 seconds')
  RETURNING id INTO claimed;
  RETURN checkout || jsonb_build_object('outcome', CASE WHEN claimed IS NULL THEN 'waiting' ELSE 'claimed' END);
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_due_tenant_rent_payment_polls(p_limit integer DEFAULT 15)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Choose up to 30 rent payment attempts.' USING ERRCODE = '22023';
  END IF;
  WITH candidate AS (
    SELECT id FROM public.tenant_rent_payment_attempts
    WHERE (status IN ('initiating', 'pending', 'processing') OR review_reason = 'missing_evidence')
      AND created_at <= statement_timestamp() - interval '20 seconds'
      AND (last_poll_at IS NULL OR last_poll_at <= statement_timestamp() -
        CASE WHEN created_at > statement_timestamp() - interval '15 minutes'
          THEN interval '1 minute' WHEN created_at > statement_timestamp() - interval '7 days'
          THEN interval '30 minutes' ELSE interval '12 hours' END)
    ORDER BY last_poll_at NULLS FIRST, created_at, id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.tenant_rent_payment_attempts AS attempt SET last_poll_at = statement_timestamp()
    FROM candidate WHERE attempt.id = candidate.id RETURNING attempt.*
  )
  SELECT COALESCE(jsonb_agg(public.tenant_rent_attempt_payload(claimed)
    || jsonb_build_object('created_at', claimed.created_at) ORDER BY claimed.created_at, claimed.id), '[]'::jsonb)
  INTO result FROM claimed;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.tenant_rent_checkout_quote(uuid, uuid, date),
  public.tenant_rent_attempt_payload(public.tenant_rent_payment_attempts),
  public.get_tenant_rent_checkout(uuid, uuid), public.prepare_tenant_rent_payment(uuid, uuid, integer, integer, numeric, text),
  public.get_tenant_rent_payment(uuid, uuid), public.bind_tenant_rent_payment(uuid, uuid, text, uuid, numeric, text),
  public.fail_tenant_rent_payment_start(uuid), public.apply_tenant_rent_payment(uuid, text, text, numeric, text, text, timestamptz, uuid),
  public.claim_tenant_rent_payment_poll(uuid, uuid), public.claim_due_tenant_rent_payment_polls(integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_tenant_rent_checkout(uuid, uuid),
  public.prepare_tenant_rent_payment(uuid, uuid, integer, integer, numeric, text),
  public.get_tenant_rent_payment(uuid, uuid), public.bind_tenant_rent_payment(uuid, uuid, text, uuid, numeric, text),
  public.fail_tenant_rent_payment_start(uuid), public.apply_tenant_rent_payment(uuid, text, text, numeric, text, text, timestamptz, uuid),
  public.claim_tenant_rent_payment_poll(uuid, uuid), public.claim_due_tenant_rent_payment_polls(integer)
  TO service_role;

NOTIFY pgrst, 'reload schema';
