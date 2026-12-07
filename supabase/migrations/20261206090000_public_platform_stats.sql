-- =============================================================================
-- One aggregate behind the public trust bar, so the numbers shown are real.
-- =============================================================================
-- WHY
--
-- /services shipped a strip of four statistics written by hand: 700+ verified
-- providers, 20+ service categories, 4.8 stars, 50,000+ jobs completed. The
-- component's own comment called them "aspirational launch numbers" and listed
-- the four queries that should replace them. Measured against the database on
-- the day this was written: 6 verified providers, 25 categories, 4.3 stars, 104
-- finished jobs. Three of the four were inventions, and the categories figure
-- understated what the platform actually has.
--
-- WHY A FUNCTION RATHER THAN FOUR REST CALLS
--
-- PostgREST has no AVG, so the mean rating cannot be asked for over the REST
-- interface without pulling every provider row back and averaging in the
-- application, which stops being viable as the table grows. One round trip also
-- means the four numbers describe the same instant.
--
-- WHY SECURITY DEFINER, AND WHY NO CLIENT GRANT
--
-- anon can count providers, categories and reviews, but not bookings: RLS hides
-- them, so a jobs-completed figure read as anon is always zero. The function
-- therefore runs as definer. It is NOT granted to anon or authenticated. It is
-- called from the server with the service role, which keeps it outside the
-- client surface and consistent with the sweep in 20260336000000 that revokes
-- every client-executable definer function.
--
-- It returns four scalars and no row contents, which is the whole point: the
-- caller cannot reach a booking, a customer or a price through it.
--
-- WHAT COUNTS AS A FINISHED JOB
--
-- The statuses a booking reaches once the work is done and not reversed:
-- completed, customer_confirmed, payment_pending, resolved. A job in progress,
-- cancelled, abandoned, disputed or awaiting rework is not finished and is not
-- counted. partially_completed is excluded on purpose; it is not a finished job.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_platform_stats()
RETURNS TABLE(
  verified_providers integer,
  active_categories integer,
  average_rating numeric,
  completed_jobs integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    (SELECT count(*)::int
       FROM public.service_providers
      WHERE is_active IS TRUE
        AND account_status = 'active'
        AND is_verified IS TRUE),
    (SELECT count(*)::int
       FROM public.service_categories
      WHERE is_active IS TRUE),
    -- Weighted by review count, so a provider with one five-star review does
    -- not carry the same weight as one with forty. NULL when nothing is rated,
    -- which the caller shows as nothing rather than as a zero.
    (SELECT round(
              sum(average_rating * total_reviews) / nullif(sum(total_reviews), 0),
              1)
       FROM public.service_providers
      WHERE total_reviews > 0
        AND average_rating IS NOT NULL),
    (SELECT count(*)::int
       FROM public.bookings
      WHERE status IN ('completed', 'customer_confirmed', 'payment_pending', 'resolved'));
$$;

COMMENT ON FUNCTION public.get_platform_stats() IS
  'Four public aggregates for the /services trust bar: verified providers, '
  'active categories, review-weighted mean rating (NULL when nothing is rated) '
  'and finished jobs. Definer, because anon cannot see bookings. Not granted to '
  'client roles: call it with the service role from the server.';

REVOKE ALL ON FUNCTION public.get_platform_stats() FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- Self-checks. Each is capable of failing.
-- =============================================================================
DO $guard$
DECLARE
  c_signature CONSTANT text := 'public.get_platform_stats()';
  v_oid regprocedure;
  v_stats record;
BEGIN
  v_oid := to_regprocedure(c_signature);
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'get_platform_stats was not created';
  END IF;

  IF has_function_privilege('anon', v_oid, 'EXECUTE')
     OR has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'get_platform_stats is executable by a client role';
  END IF;

  -- It must run, and its counts must be non-negative. On an empty database
  -- every count is 0 and the rating is NULL, which is a valid answer.
  SELECT * INTO v_stats FROM public.get_platform_stats();

  IF v_stats.verified_providers IS NULL
     OR v_stats.active_categories IS NULL
     OR v_stats.completed_jobs IS NULL THEN
    RAISE EXCEPTION 'get_platform_stats returned a NULL count';
  END IF;

  IF v_stats.verified_providers < 0
     OR v_stats.active_categories < 0
     OR v_stats.completed_jobs < 0 THEN
    RAISE EXCEPTION 'get_platform_stats returned a negative count';
  END IF;

  IF v_stats.average_rating IS NOT NULL
     AND (v_stats.average_rating < 1 OR v_stats.average_rating > 5) THEN
    RAISE EXCEPTION 'get_platform_stats returned a mean rating outside 1 to 5: %',
      v_stats.average_rating;
  END IF;

  RAISE NOTICE 'platform stats: % providers, % categories, rating %, % jobs',
    v_stats.verified_providers, v_stats.active_categories,
    coalesce(v_stats.average_rating::text, 'none'), v_stats.completed_jobs;
END
$guard$;
