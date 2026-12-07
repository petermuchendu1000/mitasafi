-- Coarse experience ratings and error category totals. No individual readings,
-- error text, client timestamps, browser versions, or identifying fields are retained.
CREATE TABLE IF NOT EXISTS public.marketplace_experience_daily (
  day date NOT NULL,
  surface text NOT NULL CHECK (surface IN (
    'home', 'services', 'service_browse', 'provider_detail', 'service_request',
    'rentals', 'rental_detail', 'local_search', 'landlords', 'tenant_guide', 'sign_in', 'sign_up'
  )),
  device text NOT NULL CHECK (device IN ('phone', 'tablet', 'desktop', 'unknown')),
  metric text NOT NULL,
  bucket text NOT NULL,
  observation_count bigint NOT NULL CHECK (observation_count > 0),
  PRIMARY KEY (day, surface, device, metric, bucket),
  CHECK (CASE
    WHEN metric IN ('lcp', 'inp', 'cls') THEN bucket IN ('good', 'needs_improvement', 'poor')
    WHEN metric IN ('script_error', 'promise_rejection') THEN bucket = 'observed'
    ELSE false
  END)
);

ALTER TABLE public.marketplace_experience_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.marketplace_experience_daily FROM PUBLIC, anon, authenticated, service_role;

-- Only the once-per-search counters feed the health series. The other demand
-- axes can have many geographic or category buckets for each day.
CREATE INDEX IF NOT EXISTS marketplace_demand_total_days
  ON public.marketplace_demand_daily (day) INCLUDE (search_count) WHERE axis = 'total';

CREATE OR REPLACE FUNCTION public.record_marketplace_experience(
  p_surface text, p_device text, p_metric text, p_bucket text
)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
  INSERT INTO public.marketplace_experience_daily (day, surface, device, metric, bucket, observation_count)
  VALUES ((statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date, p_surface, p_device, p_metric, p_bucket, 1)
  ON CONFLICT (day, surface, device, metric, bucket) DO UPDATE SET
    observation_count = public.marketplace_experience_daily.observation_count + EXCLUDED.observation_count;
$$;

CREATE OR REPLACE FUNCTION public.get_admin_marketplace_experience(
  p_admin_id uuid, p_start date, p_end date, p_device text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = '' SET plan_cache_mode = 'force_custom_plan'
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
  IF p_device IS NOT NULL AND p_device NOT IN ('phone', 'tablet', 'desktop', 'unknown') THEN
    RAISE EXCEPTION 'Choose a supported device category.' USING ERRCODE = '22023';
  END IF;

  WITH experience AS MATERIALIZED (
    SELECT day, surface, device, metric, bucket, observation_count
    FROM public.marketplace_experience_daily WHERE day BETWEEN p_start AND p_end
  ), measured AS (
    SELECT surface, metric, bucket, sum(observation_count) AS count
    FROM experience WHERE p_device IS NULL OR device = p_device
    GROUP BY surface, metric, bucket
  ), sources AS (
    SELECT day, 'baseline' AS collector, sum(event_count) AS count FROM public.marketplace_signal_daily
    WHERE day BETWEEN p_start AND p_end GROUP BY day
    UNION ALL
    SELECT day, 'journey', sum(samples) FROM public.marketplace_journey_daily
    WHERE day BETWEEN p_start AND p_end GROUP BY day
    UNION ALL
    SELECT day, 'demand', sum(search_count) FROM public.marketplace_demand_daily
    WHERE axis = 'total' AND day BETWEEN p_start AND p_end GROUP BY day
    UNION ALL
    SELECT day, 'experience', sum(observation_count) FROM experience GROUP BY day
  ), daily AS (
    SELECT day, COALESCE(sum(count) FILTER (WHERE collector = 'baseline'), 0) AS baseline,
      COALESCE(sum(count) FILTER (WHERE collector = 'journey'), 0) AS journey,
      COALESCE(sum(count) FILTER (WHERE collector = 'demand'), 0) AS demand,
      COALESCE(sum(count) FILTER (WHERE collector = 'experience'), 0) AS experience
    FROM sources GROUP BY day
  )
  SELECT jsonb_build_object(
    'rows', COALESCE((SELECT jsonb_agg(to_jsonb(measured) ORDER BY surface, metric, bucket) FROM measured), '[]'::jsonb),
    'daily', COALESCE((SELECT jsonb_agg(to_jsonb(daily) ORDER BY day) FROM daily), '[]'::jsonb)
  ) INTO result;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.record_marketplace_experience(text, text, text, text),
  public.get_admin_marketplace_experience(uuid, date, date, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_marketplace_experience(text, text, text, text),
  public.get_admin_marketplace_experience(uuid, date, date, text) TO service_role;

NOTIFY pgrst, 'reload schema';
