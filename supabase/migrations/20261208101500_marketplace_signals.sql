-- Only retain a count per Nairobi day and a fixed event/surface combination.
-- No event rows, profile linkage, target IDs, URLs, or arbitrary properties.
CREATE TABLE IF NOT EXISTS public.marketplace_signal_daily (
  day date NOT NULL,
  surface text NOT NULL,
  event_name text NOT NULL,
  event_count bigint NOT NULL CHECK (event_count > 0),
  PRIMARY KEY (day, surface, event_name),
  CONSTRAINT marketplace_signal_known_pair CHECK (
    (event_name = 'page_view' AND surface IN (
      'home', 'services', 'service_browse', 'provider_detail', 'service_request', 'rentals', 'rental_detail'
    ))
    OR (event_name IN ('search_results', 'search_empty', 'filter_use') AND surface IN ('service_browse', 'rentals'))
    OR (event_name = 'provider_open' AND surface IN ('services', 'service_browse'))
    OR (event_name = 'listing_open' AND surface IN ('home', 'rentals'))
    OR (event_name = 'compare_open' AND surface = 'service_browse')
    OR (event_name = 'request_open' AND surface = 'service_request')
    OR (event_name = 'inquiry_open' AND surface = 'rental_detail')
  )
);

ALTER TABLE public.marketplace_signal_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.marketplace_signal_daily FROM PUBLIC, anon, authenticated, service_role;

-- Older tables remain available to the erasure and export paths. Client roles
-- cannot bypass the new aggregate-only collector by writing raw events.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.analytics_events, public.search_queries
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_marketplace_signal(p_surface text, p_event text)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
  INSERT INTO public.marketplace_signal_daily (day, surface, event_name, event_count)
  VALUES ((statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date, p_surface, p_event, 1)
  ON CONFLICT (day, surface, event_name) DO UPDATE
    SET event_count = public.marketplace_signal_daily.event_count + EXCLUDED.event_count;
$$;

-- Support each bounded date read. Existing requested_at, completed_at,
-- booking_disputes.created_at and both inquiry date indexes are reused.
CREATE INDEX IF NOT EXISTS marketplace_signal_profiles_created ON public.profiles (created_at);
CREATE INDEX IF NOT EXISTS marketplace_signal_providers_created ON public.service_providers (created_at);
CREATE INDEX IF NOT EXISTS marketplace_signal_quotes_sent ON public.booking_quotes (sent_at) WHERE sent_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS marketplace_signal_reviews_created ON public.reviews (created_at);
CREATE INDEX IF NOT EXISTS marketplace_signal_applications_created ON public.rental_applications (created_at);
CREATE INDEX IF NOT EXISTS marketplace_signal_listings_published ON public.listings (published_at) WHERE published_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS marketplace_signal_payouts_requested ON public.provider_payouts (requested_at);
CREATE INDEX IF NOT EXISTS marketplace_signal_payouts_paid ON public.provider_payouts (processed_at)
  WHERE status = 'completed' AND processed_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.get_admin_marketplace_signals(p_admin_id uuid, p_days integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET plan_cache_mode = 'force_custom_plan'
AS $$
DECLARE
  observed_at timestamptz := statement_timestamp();
  last_day date := (observed_at AT TIME ZONE 'Africa/Nairobi')::date;
  first_day date;
  start_at timestamptz;
  result jsonb;
BEGIN
  IF NOT public.admin_audit_live_profile(p_admin_id) OR NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  IF p_days IS NULL OR p_days NOT IN (7, 30, 90) THEN
    RAISE EXCEPTION 'Choose 7, 30 or 90 days.' USING ERRCODE = '22023';
  END IF;

  first_day := last_day - (p_days - 1);
  start_at := first_day::timestamp AT TIME ZONE 'Africa/Nairobi';

  WITH recorded AS (
    SELECT 'account_created'::text AS event_name, created_at AS occurred_at FROM public.profiles
      WHERE created_at >= start_at AND created_at < observed_at
    UNION ALL
    SELECT 'provider_created', created_at FROM public.service_providers
      WHERE created_at >= start_at AND created_at < observed_at
    UNION ALL
    SELECT 'booking_requested', requested_at FROM public.bookings
      WHERE requested_at >= start_at AND requested_at < observed_at
    UNION ALL
    SELECT 'booking_completed', completed_at FROM public.bookings
      WHERE completed_at >= start_at AND completed_at < observed_at
    UNION ALL
    SELECT 'quote_sent', sent_at FROM public.booking_quotes
      WHERE sent_at >= start_at AND sent_at < observed_at
    UNION ALL
    SELECT 'booking_disputed', created_at FROM public.booking_disputes
      WHERE created_at >= start_at AND created_at < observed_at
    UNION ALL
    SELECT 'review_submitted', created_at FROM public.reviews
      WHERE created_at >= start_at AND created_at < observed_at
    UNION ALL
    SELECT 'rental_inquiry', created_at FROM public.inquiries
      WHERE created_at >= start_at AND created_at < observed_at
    UNION ALL
    SELECT 'rental_inquiry', created_at FROM public.listing_inquiries
      WHERE created_at >= start_at AND created_at < observed_at
    UNION ALL
    SELECT 'rental_application', created_at FROM public.rental_applications
      WHERE created_at >= start_at AND created_at < observed_at
    UNION ALL
    SELECT 'listing_published', published_at FROM public.listings
      WHERE published_at >= start_at AND published_at < observed_at
    UNION ALL
    SELECT 'payout_requested', requested_at FROM public.provider_payouts
      WHERE requested_at >= start_at AND requested_at < observed_at
    UNION ALL
    SELECT 'payout_paid', processed_at FROM public.provider_payouts
      WHERE status = 'completed' AND processed_at >= start_at AND processed_at < observed_at
  ), totals AS (
    SELECT (occurred_at AT TIME ZONE 'Africa/Nairobi')::date AS day, event_name, count(*) AS event_count
    FROM recorded GROUP BY 1, 2
  )
  SELECT jsonb_build_object(
    'daily', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'day', day, 'surface', surface, 'event', event_name, 'count', event_count
      ) ORDER BY day, surface, event_name)
      FROM public.marketplace_signal_daily WHERE day BETWEEN first_day AND last_day
    ), '[]'::jsonb),
    'operations', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'day', day, 'event', event_name, 'count', event_count
      ) ORDER BY day, event_name) FROM totals
    ), '[]'::jsonb)
  ) INTO result;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.record_marketplace_signal(text, text),
  public.get_admin_marketplace_signals(uuid, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_marketplace_signal(text, text),
  public.get_admin_marketplace_signals(uuid, integer) TO service_role;
