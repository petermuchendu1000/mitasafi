-- A notice always exists in the tenant portal. One explicitly elected
-- external channel may deliver it, with a bounded and private outbox.
CREATE TABLE IF NOT EXISTS public.rent_notice_rollout (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  starts_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO public.rent_notice_rollout DEFAULT VALUES ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.rent_notice_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('in_app','email','sms','whatsapp')),
  contact_signature bytea,
  consent_id uuid NOT NULL DEFAULT gen_random_uuid(),
  chosen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((channel = 'in_app') = (contact_signature IS NULL))
);

CREATE TABLE IF NOT EXISTS public.rent_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  renter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  bill_id uuid REFERENCES public.rent_bills(id) ON DELETE RESTRICT,
  attempt_id uuid REFERENCES public.tenant_rent_payment_events(attempt_id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('due_soon','due_today','overdue','receipt')),
  month date NOT NULL CHECK (isfinite(month) AND EXTRACT(DAY FROM month) = 1),
  amount numeric(12,2) NOT NULL CHECK (amount > 0 AND amount < 'Infinity'::numeric),
  currency text NOT NULL CHECK (currency COLLATE "C" ~ '^[A-Z]{3}$'),
  due_on date,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((kind = 'receipt' AND attempt_id IS NOT NULL AND due_on IS NULL)
    OR (kind <> 'receipt' AND attempt_id IS NULL AND bill_id IS NOT NULL AND due_on IS NOT NULL)),
  UNIQUE (attempt_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS rent_notices_bill_milestone ON public.rent_notices (bill_id, kind) WHERE kind <> 'receipt';
CREATE INDEX IF NOT EXISTS rent_notices_renter_recent ON public.rent_notices (renter_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS rent_notices_due ON public.rent_bills (due_on, id);
CREATE INDEX IF NOT EXISTS rent_notices_grace ON public.rent_bills (grace_ends_on, id);
CREATE INDEX IF NOT EXISTS rent_notice_events_recent ON public.tenant_rent_payment_events (created_at, attempt_id);

CREATE TABLE IF NOT EXISTS public.rent_notice_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notice_id uuid NOT NULL UNIQUE REFERENCES public.rent_notices(id) ON DELETE RESTRICT,
  channel text NOT NULL CHECK (channel IN ('email','sms','whatsapp')),
  consent_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending','sending','retry','accepted','delivered','bounced','complained','failed','unknown','suppressed')),
  payload_amount numeric(12,2),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 4),
  first_claim_at timestamptz,
  claim_token uuid,
  claim_until timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  provider_id text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((status = 'sending') = (claim_token IS NOT NULL AND claim_until IS NOT NULL)),
  CHECK (provider_id IS NULL OR (char_length(provider_id) BETWEEN 1 AND 200 AND provider_id !~ '[[:cntrl:]]')),
  UNIQUE (channel, provider_id)
);
CREATE INDEX IF NOT EXISTS rent_notice_delivery_due ON public.rent_notice_deliveries (channel, next_attempt_at, id)
  WHERE status IN ('pending','retry');
CREATE INDEX IF NOT EXISTS rent_notice_delivery_expired ON public.rent_notice_deliveries (claim_until, id)
  WHERE status = 'sending';

ALTER TABLE public.rent_notice_rollout ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_notice_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_notice_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rent_notice_rollout, public.rent_notice_preferences, public.rent_notices,
  public.rent_notice_deliveries FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rent_notice_actor_active(p_actor_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT public.admin_audit_live_profile(p_actor_id) AND EXISTS (
    SELECT 1 FROM auth.users AS account WHERE account.id = p_actor_id
      AND to_jsonb(account)->>'deleted_at' IS NULL
      AND coalesce((to_jsonb(account)->>'banned_until')::timestamptz <= statement_timestamp(), true));
$$;

-- Supabase manages the authentication schema. Reading the verified addressing
-- fields from its row shape also fails closed in minimal PostgreSQL fixtures.
CREATE OR REPLACE FUNCTION public.rent_notice_contact(p_actor_id uuid, p_channel text)
RETURNS TABLE (address text, signature bytea) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH auth_record AS (
    SELECT to_jsonb(account) AS value FROM auth.users AS account
    WHERE account.id = p_actor_id AND public.rent_notice_actor_active(p_actor_id)
  ), candidate AS (
    SELECT CASE WHEN p_channel = 'email' THEN btrim(value->>'email')
      WHEN p_channel IN ('sms','whatsapp') AND btrim(value->>'phone') COLLATE "C" ~ '^\+?254[17][0-9]{8}$'
        THEN '+' || ltrim(btrim(value->>'phone'), '+') END AS address,
      CASE WHEN p_channel = 'email' THEN value->>'email_confirmed_at'
        WHEN p_channel IN ('sms','whatsapp') THEN value->>'phone_confirmed_at' END AS confirmed_at
    FROM auth_record
  )
  SELECT address, pg_catalog.sha256(pg_catalog.convert_to(address || E'\n' || extract(epoch FROM confirmed_at::timestamptz)::text, 'UTF8'))
  FROM candidate WHERE confirmed_at IS NOT NULL AND isfinite(confirmed_at::timestamptz) AND confirmed_at::timestamptz <= statement_timestamp()
    AND (p_channel <> 'email' OR (char_length(address) <= 254 AND address COLLATE "C" ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'))
    AND address IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.get_my_rent_notices(p_actor_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('channel', coalesce((
    SELECT preference.channel FROM public.rent_notice_preferences AS preference
    CROSS JOIN LATERAL public.rent_notice_contact(p_actor_id, preference.channel) AS verified
    WHERE preference.user_id = p_actor_id AND preference.contact_signature = verified.signature), 'in_app'),
    'available_channels', to_jsonb(ARRAY['in_app']::text[]
      || CASE WHEN EXISTS (SELECT 1 FROM public.rent_notice_contact(p_actor_id, 'email')) THEN ARRAY['email'] ELSE ARRAY[]::text[] END
      || CASE WHEN EXISTS (SELECT 1 FROM public.rent_notice_contact(p_actor_id, 'sms')) THEN ARRAY['sms','whatsapp'] ELSE ARRAY[]::text[] END),
    'notices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', notice.id, 'kind', notice.kind,
      'month', to_char(notice.month,'YYYY-MM'), 'amount', notice.amount, 'currency', notice.currency,
      'due_on', notice.due_on, 'attempt_id', notice.attempt_id, 'created_at', notice.created_at,
      'unit_label', unit.unit_number) ORDER BY notice.created_at DESC, notice.id DESC)
      FROM (SELECT item.* FROM public.rent_notices AS item WHERE item.renter_id = p_actor_id
        ORDER BY item.created_at DESC, item.id DESC LIMIT 50) AS notice
      LEFT JOIN public.rent_bills AS bill ON bill.id = notice.bill_id
      LEFT JOIN public.units AS unit ON unit.id = bill.unit_id AND unit.landlord_id = bill.landlord_id
        AND (notice.kind = 'receipt' OR EXISTS (SELECT 1 FROM public.tenants AS occupant
          WHERE occupant.id = bill.tenant_id AND occupant.user_id = p_actor_id))), '[]'::jsonb))
  WHERE public.rent_notice_actor_active(p_actor_id);
$$;

CREATE OR REPLACE FUNCTION public.set_my_rent_notice_channel(p_actor_id uuid,p_channel text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  signature bytea;
BEGIN
  IF p_channel IS NULL OR p_channel NOT IN ('in_app','email','sms','whatsapp')
    OR NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN NULL; END IF;
  IF p_channel <> 'in_app' THEN
    SELECT verified.signature INTO signature FROM public.rent_notice_contact(p_actor_id, p_channel) AS verified;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO public.rent_notice_preferences AS current (user_id, channel, contact_signature)
  VALUES (p_actor_id, p_channel, signature)
  ON CONFLICT (user_id) DO UPDATE SET channel = excluded.channel, contact_signature = excluded.contact_signature,
    consent_id = gen_random_uuid(), chosen_at = clock_timestamp()
  WHERE ROW(current.channel, current.contact_signature) IS DISTINCT FROM ROW(excluded.channel, excluded.contact_signature);
  RETURN public.get_my_rent_notices(p_actor_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rent_notice_obligation(p_bill_id uuid, p_renter_id uuid, p_kind text, p_today date)
RETURNS TABLE (renter_id uuid, amount numeric, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT renter.user_id, funding.balance,
    (CASE p_kind WHEN 'due_soon' THEN bill.due_on WHEN 'overdue' THEN bill.grace_ends_on + 4
      ELSE p_today + 1 END)::timestamp AT TIME ZONE 'Africa/Nairobi'
  FROM public.rent_bills AS bill
  JOIN public.leases AS lease ON lease.id = bill.lease_id AND lease.landlord_id = bill.landlord_id
    AND lease.tenant_id = bill.tenant_id AND lease.unit_id = bill.unit_id AND lease.status = 'active'
  JOIN public.tenants AS renter ON renter.id = bill.tenant_id AND renter.created_by = bill.landlord_id
    AND renter.status = 'active'
  JOIN public.units AS unit ON unit.id = bill.unit_id AND unit.landlord_id = bill.landlord_id
  JOIN public.landlord_rent_billing AS billing ON billing.landlord_id = bill.landlord_id AND billing.starts_on <= bill.period_start
  LEFT JOIN public.landlord_settings AS settings ON settings.landlord_id = bill.landlord_id
  CROSS JOIN LATERAL (SELECT bill.amount - public.rent_bill_paid_total(bill.lease_id, bill.period_start, p_today)
    - public.rent_bill_credit_total(bill.id, p_today) AS balance) AS funding
  WHERE bill.id = p_bill_id AND (p_renter_id IS NULL OR p_renter_id = renter.user_id)
    AND public.rent_notice_actor_active(renter.user_id) AND public.admin_audit_live_profile(bill.landlord_id)
    AND EXISTS (SELECT 1 FROM public.user_roles AS role WHERE role.user_id = bill.landlord_id AND role.role = 'landlord' AND role.is_active)
    AND (unit.building_id IS NULL OR EXISTS (SELECT 1 FROM public.buildings AS building
      WHERE building.id = unit.building_id AND building.landlord_id = bill.landlord_id))
    AND bill.issued_at <= statement_timestamp() AND bill.period_start <= date_trunc('month', p_today::timestamp)::date
    AND bill.due_on >= (SELECT (rollout.starts_at AT TIME ZONE 'Africa/Nairobi')::date FROM public.rent_notice_rollout AS rollout)
    AND public.rent_bill_matches_lease_dates(lease, bill.period_start, p_today) AND funding.balance > 0
    AND (lease.end_date IS NULL OR lease.end_date >= p_today)
    AND (lease.terminated_at IS NULL OR (lease.terminated_at AT TIME ZONE 'Africa/Nairobi')::date >= p_today)
    AND CASE p_kind
      WHEN 'due_soon' THEN coalesce(settings.tenant_notify_invoice_due_soon, true)
        AND bill.due_on > p_today AND bill.due_on <= p_today + coalesce(settings.tenant_invoice_due_notice_days, 5)
      WHEN 'due_today' THEN coalesce(settings.tenant_notify_invoice_due_day, true) AND bill.due_on = p_today
      WHEN 'overdue' THEN coalesce(settings.tenant_notify_invoice_late, true) AND bill.grace_ends_on BETWEEN p_today - 3 AND p_today - 1
      ELSE false END
    AND NOT EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts AS attempt
      WHERE attempt.lease_id = bill.lease_id AND attempt.period_year = EXTRACT(YEAR FROM bill.period_start)::integer
        AND attempt.period_month = EXTRACT(MONTH FROM bill.period_start)::integer
        AND (attempt.status IN ('initiating','pending','processing','review') OR attempt.review_reason IS NOT NULL));
$$;

CREATE OR REPLACE FUNCTION public.rent_notice_receipt_allowed(p_attempt_id uuid, p_renter_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts AS attempt
    JOIN public.leases AS lease ON lease.id = attempt.lease_id AND lease.landlord_id = attempt.landlord_id
    JOIN public.tenants AS renter ON renter.id = lease.tenant_id AND renter.created_by = lease.landlord_id
      AND renter.user_id = p_renter_id AND renter.status IS DISTINCT FROM 'blacklisted'
    JOIN public.units AS unit ON unit.id = lease.unit_id AND unit.landlord_id = lease.landlord_id
    WHERE attempt.id = p_attempt_id AND attempt.actor_id = p_renter_id AND attempt.status = 'paid'
      AND attempt.review_reason IS NULL AND NOT public.rent_credit_reversal_submitted(attempt.id)
      AND public.rent_notice_actor_active(p_renter_id) AND public.admin_audit_live_profile(lease.landlord_id)
      AND EXISTS (SELECT 1 FROM public.user_roles AS role WHERE role.user_id = lease.landlord_id AND role.role = 'landlord' AND role.is_active)
      AND (unit.building_id IS NULL OR EXISTS (SELECT 1 FROM public.buildings AS building
        WHERE building.id = unit.building_id AND building.landlord_id = lease.landlord_id)));
$$;

CREATE OR REPLACE FUNCTION public.rent_notice_external_open(p_kind text,p_now timestamptz)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT p_kind = 'receipt' OR (p_now AT TIME ZONE 'Africa/Nairobi')::time >= TIME '08:00'
    AND (p_now AT TIME ZONE 'Africa/Nairobi')::time < TIME '20:00';
$$;

CREATE OR REPLACE FUNCTION public.queue_rent_notices(p_limit integer DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  now_at constant timestamptz := statement_timestamp();
  today constant date := (now_at AT TIME ZONE 'Africa/Nairobi')::date;
  result jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Choose a notice batch of 1 through 200.' USING ERRCODE = '22023';
  END IF;
  WITH bill_milestones AS (
    SELECT bill.id, 'due_soon' AS kind FROM public.rent_bills AS bill WHERE bill.due_on BETWEEN today + 1 AND today + 30
    UNION ALL
    SELECT bill.id, 'due_today' FROM public.rent_bills AS bill WHERE bill.due_on = today
    UNION ALL
    SELECT bill.id, 'overdue' FROM public.rent_bills AS bill WHERE bill.grace_ends_on BETWEEN today - 3 AND today - 1
  ), ready AS MATERIALIZED (
    SELECT receipt.bill_id, attempt.actor_id AS renter_id, event.attempt_id, 'receipt'::text AS kind,
      make_date(receipt.period_year, receipt.period_month, 1) AS month, receipt.amount,
      receipt.currency, NULL::date AS due_on, event.created_at + interval '3 days' AS expires_at,
      0 AS priority, event.created_at AS happened_at
    FROM public.tenant_rent_payment_events AS event
    JOIN public.tenant_rent_receipts AS receipt USING (attempt_id)
    JOIN public.tenant_rent_payment_attempts AS attempt ON attempt.id = event.attempt_id
    WHERE event.created_at >= greatest(now_at - interval '3 days', (SELECT starts_at FROM public.rent_notice_rollout))
      AND event.created_at <= now_at AND public.rent_notice_receipt_allowed(event.attempt_id, attempt.actor_id)
      AND NOT EXISTS (SELECT 1 FROM public.rent_notices AS existing WHERE existing.attempt_id = event.attempt_id)
    UNION ALL
    SELECT bill.id, recipient.renter_id, NULL::uuid, milestone.kind,
      bill.period_start, recipient.amount, bill.currency, bill.due_on, recipient.expires_at,
      CASE WHEN milestone.kind = 'due_today' THEN 1 WHEN milestone.kind = 'overdue' THEN 2 ELSE 3 END,
      bill.due_on::timestamp AT TIME ZONE 'Africa/Nairobi'
    FROM bill_milestones AS milestone
    JOIN public.rent_bills AS bill ON bill.id = milestone.id
    CROSS JOIN LATERAL public.rent_notice_obligation(bill.id, NULL, milestone.kind, today) AS recipient
    WHERE NOT EXISTS (SELECT 1 FROM public.rent_notices AS existing
      WHERE existing.bill_id = bill.id AND existing.kind = milestone.kind AND existing.kind <> 'receipt')
    ORDER BY priority, happened_at, bill_id, attempt_id LIMIT (p_limit + 1)
  ), queued AS (
    INSERT INTO public.rent_notices (bill_id,renter_id,attempt_id,kind,month,amount,currency,due_on,expires_at)
    SELECT bill_id,renter_id,attempt_id,kind,month,amount,currency,due_on,expires_at
    FROM ready ORDER BY priority, happened_at, bill_id, attempt_id LIMIT p_limit
    ON CONFLICT DO NOTHING RETURNING id, renter_id, kind
  ), deliveries AS (
    INSERT INTO public.rent_notice_deliveries (notice_id,channel,consent_id)
    SELECT queued.id, preference.channel, preference.consent_id
    FROM queued JOIN public.rent_notice_preferences AS preference ON preference.user_id = queued.renter_id
    CROSS JOIN LATERAL public.rent_notice_contact(queued.renter_id, preference.channel) AS verified
    WHERE preference.contact_signature = verified.signature
      AND (preference.channel <> 'whatsapp' OR queued.kind <> 'overdue')
    RETURNING id
  )
  SELECT jsonb_build_object('notices_queued',(SELECT count(*) FROM queued),'deliveries_queued',
    (SELECT count(*) FROM deliveries),'remaining',(SELECT count(*) FROM ready) > p_limit) INTO result;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.rent_notice_delivery_batch(p_limit integer, p_channels text[], p_now timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  now_at constant timestamptz := p_now;
  local_time constant timestamp := now_at AT TIME ZONE 'Africa/Nairobi';
  selected record;
  address text;
  amount numeric;
  claimed public.rent_notice_deliveries%ROWTYPE;
  result jsonb := '[]'::jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 OR p_channels IS NULL OR cardinality(p_channels) > 3
    OR array_position(p_channels,NULL) IS NOT NULL OR NOT (p_channels <@ ARRAY['email','sms','whatsapp']) THEN
    RAISE EXCEPTION 'Choose a valid notice delivery batch.' USING ERRCODE = '22023';
  END IF;

  WITH stale AS (
    SELECT id FROM public.rent_notice_deliveries WHERE status = 'sending' AND claim_until <= now_at
      ORDER BY claim_until, id LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  UPDATE public.rent_notice_deliveries AS delivery SET status = CASE
    WHEN channel = 'email' AND attempts < 4 AND first_claim_at > now_at - interval '22 hours' THEN 'retry' ELSE 'unknown' END,
    claim_token = NULL, claim_until = NULL, updated_at = now_at, next_attempt_at = now_at
  FROM stale WHERE stale.id = delivery.id;

  WITH expired AS (
    SELECT delivery.id FROM public.rent_notice_deliveries AS delivery
    JOIN public.rent_notices AS notice ON notice.id = delivery.notice_id
    WHERE delivery.status IN ('pending','retry') AND (notice.expires_at <= now_at
      OR (delivery.first_claim_at IS NOT NULL AND delivery.first_claim_at <= now_at - interval '22 hours'))
    ORDER BY delivery.next_attempt_at, delivery.id LIMIT p_limit FOR UPDATE OF delivery SKIP LOCKED
  )
  UPDATE public.rent_notice_deliveries AS delivery SET status = CASE
    WHEN delivery.attempts > 0 THEN 'unknown' ELSE 'suppressed' END, updated_at = now_at
  FROM expired WHERE expired.id = delivery.id;

  FOR selected IN
    SELECT delivery.id, delivery.channel, delivery.consent_id, delivery.attempts, delivery.payload_amount,
      notice.renter_id, notice.kind, notice.month, notice.currency, notice.due_on,
      notice.attempt_id, notice.created_at, notice.bill_id, notice.amount AS notice_amount
    FROM public.rent_notice_deliveries AS delivery JOIN public.rent_notices AS notice ON notice.id = delivery.notice_id
    WHERE delivery.status IN ('pending','retry') AND delivery.channel = ANY (p_channels)
      AND delivery.next_attempt_at <= now_at AND notice.expires_at > now_at AND delivery.attempts < 4
      AND public.rent_notice_external_open(notice.kind, now_at)
    ORDER BY delivery.next_attempt_at, delivery.id LIMIT p_limit FOR UPDATE OF delivery SKIP LOCKED
  LOOP
    SELECT verified.address INTO address FROM public.rent_notice_preferences AS preference
    CROSS JOIN LATERAL public.rent_notice_contact(selected.renter_id, selected.channel) AS verified
    WHERE preference.user_id = selected.renter_id AND preference.channel = selected.channel
      AND preference.consent_id = selected.consent_id AND preference.contact_signature = verified.signature;
    amount := NULL;
    IF address IS NOT NULL THEN
      IF selected.kind = 'receipt' THEN
        IF public.rent_notice_receipt_allowed(selected.attempt_id, selected.renter_id) THEN amount := selected.notice_amount; END IF;
      ELSIF selected.channel <> 'whatsapp' OR selected.kind <> 'overdue' THEN
        SELECT obligation.amount INTO amount FROM public.rent_notice_obligation(selected.bill_id,
          selected.renter_id, selected.kind, local_time::date) AS obligation;
      END IF;
    END IF;
    IF amount IS NULL OR (selected.attempts > 0 AND amount IS DISTINCT FROM selected.payload_amount) THEN
      UPDATE public.rent_notice_deliveries SET status = CASE
        WHEN selected.attempts > 0 THEN 'unknown' ELSE 'suppressed' END, updated_at = now_at WHERE id = selected.id;
      CONTINUE;
    END IF;

    UPDATE public.rent_notice_deliveries SET status = 'sending', payload_amount = amount,
      attempts = attempts + 1, first_claim_at = coalesce(first_claim_at, now_at), claim_token = gen_random_uuid(),
      claim_until = now_at + interval '15 minutes', updated_at = now_at
    WHERE id = selected.id RETURNING * INTO claimed;
    result := result || jsonb_build_array(jsonb_build_object('id', claimed.id, 'claim_token', claimed.claim_token,
      'channel', claimed.channel, 'kind', selected.kind, 'contact', address, 'amount', amount,
      'month', to_char(selected.month,'YYYY-MM'), 'currency', selected.currency, 'due_on', selected.due_on,
      'attempt_id', selected.attempt_id, 'created_at', selected.created_at,
      'attempts', claimed.attempts, 'first_claim_at', claimed.first_claim_at));
  END LOOP;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_rent_notice_deliveries(p_limit integer, p_channels text[])
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.rent_notice_delivery_batch(p_limit, p_channels, statement_timestamp());
$$;

CREATE OR REPLACE FUNCTION public.disable_rent_notice_contact(p_delivery public.rent_notice_deliveries)
RETURNS void LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
  UPDATE public.rent_notice_preferences AS preference SET channel = 'in_app', contact_signature = NULL,
    consent_id = gen_random_uuid(), chosen_at = clock_timestamp()
  FROM public.rent_notices AS notice
  WHERE notice.id = p_delivery.notice_id AND preference.user_id = notice.renter_id
    AND preference.channel = p_delivery.channel AND preference.consent_id = p_delivery.consent_id;
$$;

CREATE OR REPLACE FUNCTION public.finish_rent_notice_delivery(
  p_delivery_id uuid,p_claim_token uuid,p_outcome text,p_provider_id text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  delivery public.rent_notice_deliveries%ROWTYPE;
  new_status text := p_outcome;
BEGIN
  IF p_delivery_id IS NULL OR p_claim_token IS NULL OR p_outcome IS NULL
    OR p_outcome NOT IN ('accepted','retry','failed','unknown','recipient_suppressed')
    OR (p_provider_id IS NOT NULL AND (char_length(p_provider_id) NOT BETWEEN 1 AND 200 OR p_provider_id ~ '[[:cntrl:]]'))
    OR (p_outcome = 'accepted' AND p_provider_id IS NULL) THEN RETURN NULL; END IF;
  SELECT * INTO delivery FROM public.rent_notice_deliveries WHERE id = p_delivery_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF delivery.status <> 'sending' THEN
    -- Signed provider confirmation can arrive before the request returns.
    IF p_provider_id IS NOT NULL AND delivery.provider_id = p_provider_id THEN
      RETURN jsonb_build_object('status',delivery.status);
    END IF;
    RETURN NULL;
  END IF;
  IF delivery.claim_token IS DISTINCT FROM p_claim_token THEN RETURN NULL; END IF;
  IF p_outcome = 'recipient_suppressed' THEN new_status := 'bounced'; END IF;
  IF p_outcome = 'retry' AND (delivery.attempts >= 4 OR delivery.first_claim_at <= statement_timestamp() - interval '22 hours') THEN
    new_status := 'unknown';
  END IF;
  BEGIN
    UPDATE public.rent_notice_deliveries SET status = new_status, claim_token = NULL, claim_until = NULL,
      provider_id = coalesce(p_provider_id, provider_id),
      next_attempt_at = statement_timestamp() + make_interval(mins => (2 ^ delivery.attempts)::integer),
      updated_at = statement_timestamp() WHERE id = p_delivery_id RETURNING * INTO delivery;
  EXCEPTION WHEN unique_violation THEN
    UPDATE public.rent_notice_deliveries SET status = 'unknown', claim_token = NULL,
      claim_until = NULL, updated_at = statement_timestamp() WHERE id = p_delivery_id RETURNING * INTO delivery;
  END;
  IF delivery.status = 'bounced' THEN PERFORM public.disable_rent_notice_contact(delivery); END IF;
  RETURN jsonb_build_object('status',delivery.status);
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_rent_notice_receipt(
  p_channel text,p_provider_id text,p_status text,p_delivery_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  delivery public.rent_notice_deliveries%ROWTYPE;
BEGIN
  IF p_channel IS NULL OR p_channel NOT IN ('email','sms','whatsapp') OR p_provider_id IS NULL
    OR char_length(p_provider_id) NOT BETWEEN 1 AND 200 OR p_provider_id ~ '[[:cntrl:]]'
    OR p_status IS NULL OR p_status NOT IN ('accepted','delivered','bounced','complained','failed') THEN RETURN NULL; END IF;
  SELECT * INTO delivery FROM public.rent_notice_deliveries
  WHERE channel = p_channel AND ((p_delivery_id IS NOT NULL AND id = p_delivery_id)
    OR (p_delivery_id IS NULL AND provider_id = p_provider_id))
  FOR UPDATE;
  IF NOT FOUND OR delivery.attempts = 0 OR (delivery.provider_id IS NOT NULL AND delivery.provider_id <> p_provider_id)
    OR delivery.status = 'pending' THEN RETURN NULL; END IF;

  IF (delivery.status = 'complained') OR (delivery.status = 'bounced' AND p_status <> 'complained')
    OR (delivery.status = 'delivered' AND p_status NOT IN ('bounced','complained'))
    OR (delivery.status = 'failed' AND p_status = 'accepted') THEN
    RETURN jsonb_build_object('status',delivery.status);
  END IF;
  BEGIN
    UPDATE public.rent_notice_deliveries SET status = p_status, provider_id = p_provider_id,
      claim_token = NULL, claim_until = NULL, updated_at = statement_timestamp()
    WHERE id = delivery.id RETURNING * INTO delivery;
  EXCEPTION WHEN unique_violation THEN RETURN NULL;
  END;
  IF delivery.status IN ('bounced','complained') THEN PERFORM public.disable_rent_notice_contact(delivery); END IF;
  RETURN jsonb_build_object('status',delivery.status);
END;
$$;

REVOKE ALL ON FUNCTION public.rent_notice_actor_active(uuid), public.rent_notice_contact(uuid,text), public.get_my_rent_notices(uuid),
  public.set_my_rent_notice_channel(uuid,text), public.rent_notice_obligation(uuid,uuid,text,date),
  public.rent_notice_receipt_allowed(uuid,uuid), public.rent_notice_external_open(text,timestamptz), public.queue_rent_notices(integer),
  public.rent_notice_delivery_batch(integer,text[],timestamptz), public.claim_rent_notice_deliveries(integer,text[]),
  public.disable_rent_notice_contact(public.rent_notice_deliveries),
  public.finish_rent_notice_delivery(uuid,uuid,text,text), public.apply_rent_notice_receipt(text,text,text,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_rent_notices(uuid), public.set_my_rent_notice_channel(uuid,text),
  public.queue_rent_notices(integer), public.claim_rent_notice_deliveries(integer,text[]),
  public.finish_rent_notice_delivery(uuid,uuid,text,text), public.apply_rent_notice_receipt(text,text,text,uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';
