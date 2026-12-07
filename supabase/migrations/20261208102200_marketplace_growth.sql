-- Daily growth counters contain no browser identifier, account identifier,
-- campaign URL, onboarding payload, raw error, or individual observation.
CREATE TABLE IF NOT EXISTS public.marketplace_growth_daily (
  day date NOT NULL,
  kind text NOT NULL,
  bucket text NOT NULL,
  observation_count bigint NOT NULL CHECK (observation_count > 0),
  PRIMARY KEY (day, kind, bucket),
  CHECK (CASE kind
    WHEN 'entry' THEN bucket IN ('first_observed', 'returning_browser')
    WHEN 'campaign' THEN bucket IN (
      'rentals_launch', 'services_launch', 'provider_recruitment', 'landlord_recruitment',
      'marketplace_newsletter', 'other_tagged'
    )
    WHEN 'onboarding' THEN bucket IN (
      'signup_view', 'signup_submit', 'signup_code_sent', 'signup_google_handoff', 'signup_account_ready',
      'signup_validation_failed', 'signup_unavailable',
      'signin_view', 'signin_submit', 'signin_code_sent', 'signin_google_handoff',
      'signin_success', 'signin_validation_failed', 'signin_unavailable',
      'provider_type_view', 'provider_type_submit', 'provider_type_saved',
      'provider_type_validation_failed', 'provider_type_unavailable'
    )
    ELSE false
  END)
);

ALTER TABLE public.marketplace_growth_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.marketplace_growth_daily FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.record_marketplace_growth(p_kind text, p_bucket text)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
  INSERT INTO public.marketplace_growth_daily (day, kind, bucket, observation_count)
  VALUES ((statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date, p_kind, p_bucket, 1)
  ON CONFLICT (day, kind, bucket) DO UPDATE SET
    observation_count = public.marketplace_growth_daily.observation_count + EXCLUDED.observation_count;
$$;

CREATE OR REPLACE FUNCTION public.get_admin_marketplace_growth(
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
    OR p_start < date '0001-01-01' OR p_start > p_end OR p_end > last_day THEN
    RAISE EXCEPTION 'Choose a valid reporting period.' USING ERRCODE = '22023';
  END IF;
  IF p_end - p_start >= 90 THEN
    RAISE EXCEPTION 'Choose up to 90 days.' USING ERRCODE = '22023';
  END IF;

  WITH selected AS MATERIALIZED (
    SELECT day, kind, bucket, observation_count
    FROM public.marketplace_growth_daily WHERE day BETWEEN p_start AND p_end
  ), grouped AS (
    SELECT kind, bucket, sum(observation_count) AS count
    FROM selected GROUP BY kind, bucket
  ), daily AS (
    SELECT day,
      COALESCE(sum(observation_count) FILTER (WHERE kind = 'entry'), 0) AS entries,
      COALESCE(sum(observation_count) FILTER (WHERE kind = 'campaign'), 0) AS campaigns,
      COALESCE(sum(observation_count) FILTER (WHERE kind = 'onboarding'), 0) AS onboarding
    FROM selected GROUP BY day
  )
  SELECT jsonb_build_object(
    'rows', COALESCE((SELECT jsonb_agg(to_jsonb(grouped) ORDER BY kind, bucket) FROM grouped), '[]'::jsonb),
    'daily', COALESCE((SELECT jsonb_agg(to_jsonb(daily) ORDER BY day) FROM daily), '[]'::jsonb)
  ) INTO result;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.record_marketplace_growth(text, text),
  public.get_admin_marketplace_growth(uuid, date, date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_marketplace_growth(text, text),
  public.get_admin_marketplace_growth(uuid, date, date) TO service_role;

NOTIFY pgrst, 'reload schema';
