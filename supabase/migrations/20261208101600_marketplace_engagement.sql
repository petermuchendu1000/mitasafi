-- Coarse device classes and Nairobi hour buckets extend the daily counter.
-- Every row is a counter, with no per-event data or identifiers.
CREATE TABLE IF NOT EXISTS public.marketplace_signal_hourly (
  day date NOT NULL,
  bucket_hour smallint NOT NULL CHECK (bucket_hour BETWEEN 0 AND 23),
  surface text NOT NULL,
  event_name text NOT NULL,
  device text NOT NULL CHECK (device IN ('phone', 'tablet', 'desktop', 'unknown')),
  event_count bigint NOT NULL CHECK (event_count > 0),
  PRIMARY KEY (day, surface, event_name, bucket_hour, device),
  FOREIGN KEY (day, surface, event_name)
    REFERENCES public.marketplace_signal_daily (day, surface, event_name) ON DELETE CASCADE
);

ALTER TABLE public.marketplace_signal_hourly ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.marketplace_signal_hourly FROM PUBLIC, anon, authenticated, service_role;

-- The older two-argument writer remains available during application rollout.
-- Its statement clock and the hourly clock agree even at a Nairobi day boundary.
CREATE OR REPLACE FUNCTION public.record_marketplace_signal(p_surface text, p_event text, p_device text)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  local_time timestamp := statement_timestamp() AT TIME ZONE 'Africa/Nairobi';
BEGIN
  PERFORM public.record_marketplace_signal(p_surface, p_event);
  INSERT INTO public.marketplace_signal_hourly (day, bucket_hour, surface, event_name, device, event_count)
  VALUES (local_time::date, EXTRACT(HOUR FROM local_time)::smallint, p_surface, p_event, p_device, 1)
  ON CONFLICT (day, surface, event_name, bucket_hour, device) DO UPDATE
    SET event_count = public.marketplace_signal_hourly.event_count + EXCLUDED.event_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_admin_marketplace_engagement(
  p_admin_id uuid, p_start date, p_end date, p_metric text, p_surface text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET plan_cache_mode = 'force_custom_plan'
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
  IF p_metric IS NULL OR p_metric NOT IN ('all', 'page_view', 'intentional') THEN
    RAISE EXCEPTION 'Choose a supported activity metric.' USING ERRCODE = '22023';
  END IF;
  IF p_surface IS NOT NULL AND p_surface NOT IN (
    'home', 'services', 'service_browse', 'provider_detail', 'service_request', 'rentals', 'rental_detail'
  ) THEN
    RAISE EXCEPTION 'Choose a supported page group.' USING ERRCODE = '22023';
  END IF;

  WITH segmented AS MATERIALIZED (
    SELECT day, bucket_hour, device, event_count
    FROM public.marketplace_signal_hourly
    WHERE day BETWEEN p_start AND p_end AND (p_surface IS NULL OR surface = p_surface)
      AND (p_metric = 'all' OR (event_name = 'page_view') = (p_metric = 'page_view'))
  ), hourly AS (
    SELECT EXTRACT(ISODOW FROM day)::integer AS weekday, bucket_hour, sum(event_count) AS event_count
    FROM segmented GROUP BY 1, 2
  ), devices AS (
    SELECT device, sum(event_count) AS event_count FROM segmented GROUP BY device
  ), coverage AS (
    SELECT count(DISTINCT day) AS active_days, COALESCE(sum(event_count), 0) AS segmented_count FROM segmented
  ), total AS (
    SELECT COALESCE(sum(event_count), 0) AS event_count
    FROM public.marketplace_signal_daily
    WHERE day BETWEEN p_start AND p_end AND (p_surface IS NULL OR surface = p_surface)
      AND (p_metric = 'all' OR (event_name = 'page_view') = (p_metric = 'page_view'))
  )
  SELECT jsonb_build_object(
    'hourly', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'weekday', weekday, 'hour', bucket_hour, 'count', event_count
      ) ORDER BY weekday, bucket_hour) FROM hourly
    ), '[]'::jsonb),
    'devices', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('device', device, 'count', event_count) ORDER BY device)
      FROM devices
    ), '[]'::jsonb),
    'active_days', coverage.active_days,
    'unsegmented', total.event_count - coverage.segmented_count
  ) INTO result FROM coverage CROSS JOIN total;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.record_marketplace_signal(text, text, text),
  public.get_admin_marketplace_engagement(uuid, date, date, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_marketplace_signal(text, text, text),
  public.get_admin_marketplace_engagement(uuid, date, date, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
