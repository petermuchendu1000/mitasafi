-- Listing reach stores a public listing key and daily totals, without visitor data.
CREATE TABLE IF NOT EXISTS public.rental_marketplace_touch_daily (
  listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
  day date NOT NULL,
  metric text NOT NULL CHECK (metric IN (
    'listing_view', 'save_intent', 'share_intent', 'inquiry_form_open', 'application_form_open'
  )),
  touch_count bigint NOT NULL CHECK (touch_count > 0),
  PRIMARY KEY (listing_id, day, metric)
);

ALTER TABLE public.rental_marketplace_touch_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rental_marketplace_touch_daily FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS landlord_marketplace_inquiries
  ON public.inquiries (landlord_id, created_at) INCLUDE (listing_id) WHERE created_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS landlord_marketplace_legacy_inquiries
  ON public.listing_inquiries (listing_id, created_at) WHERE created_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS landlord_marketplace_rent_received
  ON public.payments (lease_id, payment_date) INCLUDE (amount) WHERE status = 'confirmed' AND payment_type = 'rent';

CREATE OR REPLACE FUNCTION public.record_rental_marketplace_touch(p_listing_id uuid, p_metric text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF p_listing_id IS NULL OR p_metric IS NULL OR p_metric NOT IN (
    'listing_view', 'save_intent', 'share_intent', 'inquiry_form_open', 'application_form_open'
  ) THEN
    RAISE EXCEPTION 'Invalid rental listing activity.' USING ERRCODE = '22023';
  END IF;

  -- An active listing due to become available later still renders the actions.
  -- Active legacy listings may predate the published_at field.
  INSERT INTO public.rental_marketplace_touch_daily (listing_id, day, metric, touch_count)
  SELECT listing.id, (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date, p_metric, 1
  FROM public.listings AS listing WHERE listing.id = p_listing_id AND listing.status = 'active'
  ON CONFLICT (listing_id, day, metric) DO UPDATE
    SET touch_count = public.rental_marketplace_touch_daily.touch_count + EXCLUDED.touch_count;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_landlord_marketplace_analytics(
  p_actor_id uuid, p_start date, p_end date, p_page integer DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' SET plan_cache_mode = 'force_custom_plan'
AS $$
DECLARE
  observed_at timestamptz := statement_timestamp();
  last_day date := (observed_at AT TIME ZONE 'Africa/Nairobi')::date;
  start_at timestamptz;
  end_at timestamptz;
  zero_reach constant jsonb := '{"listing_view":0,"save_intent":0,"share_intent":0,"inquiry_form_open":0,"application_form_open":0}';
  result jsonb;
BEGIN
  IF NOT public.admin_audit_live_profile(p_actor_id) OR NOT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_actor_id AND role = 'landlord' AND is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Landlord access required.' USING ERRCODE = '42501';
  END IF;

  IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
    OR p_start < date '0001-01-01' OR p_start > p_end OR p_end > last_day THEN
    RAISE EXCEPTION 'Choose a valid reporting period.' USING ERRCODE = '22023';
  END IF;
  IF p_end - p_start >= 180 THEN RAISE EXCEPTION 'Choose up to 180 days.' USING ERRCODE = '22023'; END IF;
  IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000000 THEN
    RAISE EXCEPTION 'Choose a valid listing page.' USING ERRCODE = '22023';
  END IF;

  start_at := p_start::timestamp AT TIME ZONE 'Africa/Nairobi';
  end_at := LEAST((p_end + 1)::timestamp AT TIME ZONE 'Africa/Nairobi', observed_at);

  WITH owned_listings AS MATERIALIZED (
    SELECT listing.id, COALESCE(NULLIF(left(btrim(listing.title), 300), ''), 'Rental listing') AS title,
      CASE WHEN listing.status IN ('active', 'draft', 'paused', 'rented', 'expired', 'archived')
        THEN listing.status ELSE 'other' END AS status
    FROM public.listings AS listing WHERE listing.landlord_id = p_actor_id
  ), owned_buildings AS MATERIALIZED (
    SELECT building.id FROM public.buildings AS building WHERE building.landlord_id = p_actor_id
  ), owned_units AS MATERIALIZED (
    SELECT unit.id, unit.status, unit.currency FROM public.units AS unit WHERE unit.landlord_id = p_actor_id
      AND (unit.building_id IS NULL OR EXISTS (SELECT 1 FROM owned_buildings AS building WHERE building.id = unit.building_id))
  ), owned_leases AS MATERIALIZED (
    SELECT lease.id, lease.status, lease.end_date, unit.currency FROM public.leases AS lease
    JOIN owned_units AS unit ON unit.id = lease.unit_id WHERE lease.landlord_id = p_actor_id
  ), inquiry_rows AS MATERIALIZED (
    SELECT inquiry.listing_id, (inquiry.created_at AT TIME ZONE 'Africa/Nairobi')::date AS day
    FROM public.inquiries AS inquiry JOIN owned_listings AS listing ON listing.id = inquiry.listing_id
    WHERE inquiry.landlord_id = p_actor_id AND inquiry.created_at >= start_at AND inquiry.created_at < end_at
    UNION ALL
    SELECT inquiry.listing_id, (inquiry.created_at AT TIME ZONE 'Africa/Nairobi')::date AS day
    FROM public.listing_inquiries AS inquiry JOIN owned_listings AS listing ON listing.id = inquiry.listing_id
    WHERE inquiry.created_at >= start_at AND inquiry.created_at < end_at
  ), application_rows AS MATERIALIZED (
    SELECT application.listing_id, (application.created_at AT TIME ZONE 'Africa/Nairobi')::date AS day, application.status,
      CASE WHEN application.status IN ('approved', 'rejected')
        AND application.decided_at BETWEEN application.created_at AND observed_at THEN
        floor(EXTRACT(EPOCH FROM (application.decided_at - application.created_at)))::bigint
      END AS decision_seconds
    FROM public.rental_applications AS application JOIN owned_listings AS listing ON listing.id = application.listing_id
    WHERE application.landlord_id = p_actor_id AND application.created_at >= start_at AND application.created_at < end_at
  ), rent_rows AS MATERIALIZED (
    -- payment_date is already a civil date. Confirmed recorded rent is cash
    -- receipt activity, independent of which billing month it was applied to.
    -- Payments have no currency field, so require the unit's recorded KES denomination.
    SELECT payment.payment_date AS day, payment.amount
    FROM public.payments AS payment JOIN owned_leases AS lease ON lease.id = payment.lease_id
    WHERE payment.payment_date BETWEEN p_start AND p_end AND payment.amount > 0 AND payment.amount <> 'NaN'::numeric
      AND payment.status = 'confirmed' AND payment.payment_type = 'rent' AND upper(btrim(lease.currency)) = 'KES'
  ), touch_groups AS (
    SELECT touch.listing_id, touch.day, touch.metric, sum(touch.touch_count) AS count
    FROM public.rental_marketplace_touch_daily AS touch JOIN owned_listings AS listing ON listing.id = touch.listing_id
    WHERE touch.day BETWEEN p_start AND p_end
    GROUP BY GROUPING SETS ((touch.metric), (touch.day, touch.metric), (touch.listing_id, touch.metric))
  ), reach_rows AS MATERIALIZED (
    SELECT listing_id, day, zero_reach || jsonb_object_agg(metric, count) AS reach
    FROM touch_groups GROUP BY listing_id, day
  ), inquiry_days AS (
    SELECT day, count(*) AS inquiries FROM inquiry_rows GROUP BY day
  ), application_days AS (
    SELECT day, count(*) AS applications FROM application_rows GROUP BY day
  ), rent_days AS (
    SELECT day, count(*) AS rent_payments, sum(amount) AS rent_received_kes FROM rent_rows GROUP BY day
  ), reach_days AS (
    SELECT day, reach FROM reach_rows WHERE day IS NOT NULL
  ), daily AS (
    SELECT day, COALESCE(inquiries.inquiries, 0) AS inquiries, COALESCE(applications.applications, 0) AS applications,
      COALESCE(rent.rent_payments, 0) AS rent_payments, COALESCE(rent.rent_received_kes, 0) AS rent_received_kes,
      COALESCE(touches.reach, zero_reach) AS reach
    FROM inquiry_days AS inquiries FULL JOIN application_days AS applications USING (day)
    FULL JOIN rent_days AS rent USING (day) FULL JOIN reach_days AS touches USING (day)
  ), inquiry_listings AS (
    SELECT listing_id, count(*) AS inquiries FROM inquiry_rows GROUP BY listing_id
  ), application_listings AS (
    SELECT listing_id, count(*) AS applications, count(*) FILTER (WHERE status = 'approved') AS approved
    FROM application_rows GROUP BY listing_id
  ), listing_page AS (
    SELECT listing.id, listing.title, listing.status, COALESCE(inquiries.inquiries, 0) AS inquiries,
      COALESCE(applications.applications, 0) AS applications, COALESCE(applications.approved, 0) AS approved,
      COALESCE(touches.reach, zero_reach) AS reach
    FROM owned_listings AS listing LEFT JOIN inquiry_listings AS inquiries ON inquiries.listing_id = listing.id
    LEFT JOIN application_listings AS applications ON applications.listing_id = listing.id
    LEFT JOIN reach_rows AS touches ON touches.listing_id = listing.id
    ORDER BY COALESCE(inquiries.inquiries, 0) DESC, COALESCE(applications.applications, 0) DESC,
      COALESCE((touches.reach->>'listing_view')::numeric, 0) DESC, listing.id
    LIMIT 20 OFFSET ((p_page - 1) * 20)
  ), application_totals AS (
    SELECT count(*) AS applications, count(*) FILTER (WHERE status = 'new') AS new,
      count(*) FILTER (WHERE status = 'reviewing') AS reviewing, count(*) FILTER (WHERE status = 'shortlisted') AS shortlisted,
      count(*) FILTER (WHERE status = 'approved') AS approved, count(*) FILTER (WHERE status = 'rejected') AS rejected,
      count(*) FILTER (WHERE status = 'withdrawn') AS withdrawn, count(decision_seconds) AS decision_samples,
      percentile_disc(0.5) WITHIN GROUP (ORDER BY decision_seconds) AS decision_p50_seconds,
      percentile_disc(0.9) WITHIN GROUP (ORDER BY decision_seconds) AS decision_p90_seconds
    FROM application_rows
  ), unit_totals AS (
    SELECT count(*) AS units, count(*) FILTER (WHERE status = 'occupied') AS occupied,
      count(*) FILTER (WHERE status = 'vacant') AS vacant,
      count(*) FILTER (WHERE status IS NULL OR status NOT IN ('occupied', 'vacant')) AS other
    FROM owned_units
  ), lease_totals AS (
    SELECT count(*) AS active_leases,
      count(*) FILTER (WHERE end_date BETWEEN last_day AND last_day + 30) AS expiring_30_days
    FROM owned_leases WHERE status IN ('active', 'pending_signature')
  ), listing_totals AS (
    SELECT count(*) AS listings, count(*) FILTER (WHERE status = 'active') AS active_listings FROM owned_listings
  )
  SELECT jsonb_build_object(
    'totals', (SELECT to_jsonb(app_stats) || jsonb_build_object('inquiries', (SELECT count(*) FROM inquiry_rows),
      'rent_payments', (SELECT count(*) FROM rent_rows), 'rent_received_kes', (SELECT COALESCE(sum(amount), 0) FROM rent_rows))
      FROM application_totals AS app_stats),
    'reach', COALESCE((SELECT reach FROM reach_rows WHERE listing_id IS NULL AND day IS NULL), zero_reach),
    'portfolio', (SELECT to_jsonb(unit_stats) || to_jsonb(lease_stats) || to_jsonb(listing_stats)
      || jsonb_build_object('buildings', (SELECT count(*) FROM owned_buildings))
      FROM unit_totals AS unit_stats CROSS JOIN lease_totals AS lease_stats CROSS JOIN listing_totals AS listing_stats),
    'daily', COALESCE((SELECT jsonb_agg(to_jsonb(daily) ORDER BY day) FROM daily), '[]'::jsonb),
    'listings', COALESCE((SELECT jsonb_agg(to_jsonb(listing_page) ORDER BY inquiries DESC, applications DESC,
      (reach->>'listing_view')::numeric DESC, id) FROM listing_page), '[]'::jsonb),
    'listing_total', (SELECT listings FROM listing_totals), 'page', p_page
  ) INTO result;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.record_rental_marketplace_touch(uuid, text),
  public.get_landlord_marketplace_analytics(uuid, date, date, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_rental_marketplace_touch(uuid, text),
  public.get_landlord_marketplace_analytics(uuid, date, date, integer) TO service_role;

NOTIFY pgrst, 'reload schema';
