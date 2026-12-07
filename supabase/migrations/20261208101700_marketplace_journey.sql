-- First-party journey counters. Each bucket is a count for a Nairobi calendar day.
-- No observed URL, referrer, browser identifier, or event-level row is stored.
CREATE TABLE IF NOT EXISTS public.marketplace_journey_daily (
  day date NOT NULL,
  surface text NOT NULL CHECK (surface IN (
    'home', 'services', 'service_browse', 'provider_detail', 'service_request',
    'rentals', 'rental_detail', 'local_search', 'landlords', 'tenant_guide', 'sign_in', 'sign_up'
  )),
  kind text NOT NULL,
  bucket text NOT NULL,
  samples bigint NOT NULL CHECK (samples > 0),
  units bigint NOT NULL,
  PRIMARY KEY (day, surface, kind, bucket),
  CHECK (CASE kind
    WHEN 'page' THEN bucket IN ('browser', 'installed_web')
    WHEN 'active' THEN bucket IN ('browser', 'installed_web')
    WHEN 'entry' THEN bucket IN ('direct', 'search', 'social', 'email', 'paid_search', 'paid_social', 'referral')
    WHEN 'transition' THEN bucket IN (
      'home', 'services', 'service_browse', 'provider_detail', 'service_request',
      'rentals', 'rental_detail', 'local_search', 'landlords', 'tenant_guide', 'sign_in', 'sign_up'
    )
    WHEN 'scroll' THEN bucket IN ('25', '50', '75', '90')
    WHEN 'outbound' THEN bucket IN ('call', 'email', 'maps', 'social', 'other')
    ELSE false
  END),
  CHECK (CASE kind
    WHEN 'active' THEN units >= samples AND units <= samples::numeric * 30
    ELSE units = samples
  END)
);

ALTER TABLE public.marketplace_journey_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.marketplace_journey_daily FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.record_marketplace_journey(
  p_surface text, p_kind text, p_bucket text, p_value integer
)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
  INSERT INTO public.marketplace_journey_daily (day, surface, kind, bucket, samples, units)
  VALUES ((statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date,
    p_surface, p_kind, p_bucket, 1, p_value)
  ON CONFLICT (day, surface, kind, bucket) DO UPDATE SET
    samples = public.marketplace_journey_daily.samples + EXCLUDED.samples,
    units = public.marketplace_journey_daily.units + EXCLUDED.units;
$$;

CREATE OR REPLACE FUNCTION public.get_admin_marketplace_journey(
  p_admin_id uuid, p_start date, p_end date
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  last_day date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  result jsonb;
BEGIN
  IF NOT public.admin_audit_live_profile(p_admin_id) OR NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
    OR p_start > p_end OR p_end > last_day THEN
    RAISE EXCEPTION 'Choose a valid reporting period.' USING ERRCODE = '22023';
  END IF;
  IF p_end - p_start >= 90 THEN
    RAISE EXCEPTION 'Choose up to 90 days.' USING ERRCODE = '22023';
  END IF;

  WITH selected AS MATERIALIZED (
    SELECT day, surface, kind, bucket, samples, units
    FROM public.marketplace_journey_daily
    WHERE day BETWEEN p_start AND p_end
  ), grouped AS (
    SELECT surface, kind, bucket, sum(samples) AS samples, sum(units) AS units
    FROM selected GROUP BY surface, kind, bucket
  ), daily AS (
    SELECT day,
      COALESCE(sum(units) FILTER (WHERE kind = 'page'), 0) AS views,
      COALESCE(sum(units) FILTER (WHERE kind = 'active'), 0) AS active_seconds
    FROM selected WHERE kind IN ('page', 'active') GROUP BY day
  )
  SELECT jsonb_build_object(
    'rows', COALESCE((
      SELECT jsonb_agg(to_jsonb(grouped) ORDER BY surface, kind, bucket) FROM grouped
    ), '[]'::jsonb),
    'daily', COALESCE((SELECT jsonb_agg(to_jsonb(daily) ORDER BY day) FROM daily), '[]'::jsonb)
  ) INTO result;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.record_marketplace_journey(text, text, text, integer),
  public.get_admin_marketplace_journey(uuid, date, date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_marketplace_journey(text, text, text, integer),
  public.get_admin_marketplace_journey(uuid, date, date) TO service_role;

NOTIFY pgrst, 'reload schema';
