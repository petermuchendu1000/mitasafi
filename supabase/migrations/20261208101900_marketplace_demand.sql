-- Search demand by selected filters. All dimensions use closed, public vocabularies.
-- Keep approved buckets in sync with the application's demand contract.
CREATE OR REPLACE FUNCTION public.marketplace_demand_valid_bucket(
  p_market text, p_axis text, p_bucket text
)
RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path = ''
AS $$
  WITH parts AS (
    SELECT CASE p_axis WHEN 'area' THEN p_bucket ELSE split_part(p_bucket, ':', 1) END AS area,
      CASE p_axis WHEN 'category' THEN p_bucket ELSE split_part(p_bucket, ':', 2) END AS category
  ), checked AS (
    SELECT area IN (
      'any', 'other', 'multiple',
      'kiambu-county', 'machakos-county', 'narok-county', 'kajiado-county',
      'juja', 'ruiru', 'thika', 'kikuyu', 'kiambu', 'ruaka', 'limuru', 'machakos',
      'athi-river', 'syokimau', 'mlolongo', 'kangundo', 'narok', 'kilgoris', 'nakuru', 'naivasha',
      'mombasa', 'kisumu', 'eldoret', 'kitengela', 'ngong', 'ongata-rongai', 'kisii', 'kakamega',
      'kitale', 'bungoma', 'busia', 'nyeri', 'nanyuki', 'meru', 'embu', 'kericho', 'kilifi',
      'malindi', 'ukunda', 'voi', 'isiolo', 'garissa', 'homa-bay', 'migori', 'lodwar', 'nairobi',
      'westlands', 'kilimani', 'lavington', 'kileleshwa', 'south-b', 'south-c', 'langata',
      'karen', 'parklands', 'upper-hill'
    ) AS valid_area,
    CASE p_market
      WHEN 'rentals' THEN category IN (
        'any', 'other', 'apartment', 'bedsitter', 'studio', 'house', 'townhouse', 'villa', 'maisonette'
      )
      WHEN 'services' THEN category IN (
        'any', 'other', 'plumbing', 'electrical', 'hvac', 'locksmith', 'appliance-repair', 'roofing',
        'glass', 'cleaning', 'pest-control', 'laundry', 'moving', 'interior-design', 'painting',
        'flooring', 'carpentry', 'renovation', 'tech-support', 'water-services', 'waste-management',
        'catering', 'events', 'childcare', 'landscaping', 'security', 'pet-care', 'masonry', 'metalwork',
        'property-maintenance', 'repairs', 'interior', 'utilities', 'lifestyle', 'pets'
      )
      ELSE false
    END AS valid_category
    FROM parts
  )
  SELECT p_market IN ('services', 'rentals') AND CASE p_axis
    WHEN 'total' THEN p_bucket = 'all'
    WHEN 'area' THEN valid_area
    WHEN 'category' THEN valid_category
    WHEN 'budget' THEN p_bucket IN (
      'any', 'under_5k', '5k_to_15k', '15k_to_30k', '30k_to_50k', '50k_to_100k', '100k_plus', 'custom',
      'under_20k', '20k_to_40k', '40k_to_70k', '70k_to_100k', '100k_to_150k', '150k_plus'
    )
    WHEN 'area_category' THEN valid_area AND valid_category AND cardinality(string_to_array(p_bucket, ':')) = 2
    ELSE false
  END FROM checked;
$$;

CREATE TABLE IF NOT EXISTS public.marketplace_demand_daily (
  day date NOT NULL,
  market text NOT NULL CHECK (market IN ('services', 'rentals')),
  axis text NOT NULL,
  bucket text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('matches', 'no_matches', 'unavailable')),
  search_count bigint NOT NULL CHECK (search_count > 0),
  PRIMARY KEY (market, axis, day, bucket, outcome),
  CHECK (public.marketplace_demand_valid_bucket(market, axis, bucket))
);

ALTER TABLE public.marketplace_demand_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.marketplace_demand_daily FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.marketplace_demand_valid_bucket(text, text, text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.record_marketplace_demand(
  p_market text, p_area text, p_category text, p_budget text, p_outcome text
)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
  -- Lock dimensions in the same order for every writer. The common daily total
  -- is last, leaving its lock held for the shortest part of the write.
  INSERT INTO public.marketplace_demand_daily (day, market, axis, bucket, outcome, search_count)
  SELECT (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date,
    p_market, observation.axis, observation.bucket, p_outcome, 1
  FROM (VALUES
    (1, 'area', p_area), (2, 'area_category', p_area || ':' || p_category),
    (3, 'budget', p_budget), (4, 'category', p_category), (5, 'total', 'all')
  ) AS observation(position, axis, bucket)
  ORDER BY observation.position
  ON CONFLICT (market, axis, day, bucket, outcome) DO UPDATE SET
    search_count = public.marketplace_demand_daily.search_count + EXCLUDED.search_count;
$$;

CREATE OR REPLACE FUNCTION public.get_admin_marketplace_demand(
  p_admin_id uuid, p_start date, p_end date, p_market text, p_axis text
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
  IF p_market IS NULL OR p_market NOT IN ('services', 'rentals') THEN
    RAISE EXCEPTION 'Choose a supported market.' USING ERRCODE = '22023';
  END IF;
  IF p_axis IS NULL OR p_axis NOT IN ('area', 'category', 'budget', 'area_category') THEN
    RAISE EXCEPTION 'Choose a supported breakdown.' USING ERRCODE = '22023';
  END IF;

  WITH daily AS MATERIALIZED (
    SELECT day, COALESCE(sum(search_count) FILTER (WHERE outcome = 'matches'), 0) AS matches,
      COALESCE(sum(search_count) FILTER (WHERE outcome = 'no_matches'), 0) AS no_matches,
      COALESCE(sum(search_count) FILTER (WHERE outcome = 'unavailable'), 0) AS unavailable
    FROM public.marketplace_demand_daily
    WHERE market = p_market AND axis = 'total' AND day BETWEEN p_start AND p_end
    GROUP BY day
  ), buckets AS (
    SELECT bucket, COALESCE(sum(search_count) FILTER (WHERE outcome = 'matches'), 0) AS matches,
      COALESCE(sum(search_count) FILTER (WHERE outcome = 'no_matches'), 0) AS no_matches,
      COALESCE(sum(search_count) FILTER (WHERE outcome = 'unavailable'), 0) AS unavailable
    FROM public.marketplace_demand_daily
    WHERE market = p_market AND axis = p_axis AND day BETWEEN p_start AND p_end
    GROUP BY bucket
  )
  SELECT jsonb_build_object(
    'totals', (SELECT jsonb_build_object('matches', COALESCE(sum(matches), 0),
      'no_matches', COALESCE(sum(no_matches), 0), 'unavailable', COALESCE(sum(unavailable), 0)) FROM daily),
    'rows', COALESCE((SELECT jsonb_agg(to_jsonb(buckets) ORDER BY bucket COLLATE "C") FROM buckets), '[]'::jsonb),
    'daily', COALESCE((SELECT jsonb_agg(to_jsonb(daily) ORDER BY day) FROM daily), '[]'::jsonb)
  ) INTO result;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.record_marketplace_demand(text, text, text, text, text),
  public.get_admin_marketplace_demand(uuid, date, date, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_marketplace_demand(text, text, text, text, text),
  public.get_admin_marketplace_demand(uuid, date, date, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
