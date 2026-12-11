-- Saved search contacts and delivery authority are private. Public enrollment
-- and capability actions pass through the app, and only account owners may
-- read the dashboard projection directly through PostgREST.
ALTER TABLE public.search_alerts
  ADD COLUMN IF NOT EXISTS enrollment_digest bytea,
  ADD COLUMN IF NOT EXISTS search_query text CHECK (char_length(search_query) BETWEEN 1 AND 160),
  ADD COLUMN IF NOT EXISTS has_tour boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS browse_filters jsonb CHECK (jsonb_typeof(browse_filters) = 'object'),
  ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS sms_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS email_confirmation_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_sms_notified_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_email_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_sms_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS email_delivery_needs_review boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sms_delivery_needs_review boolean NOT NULL DEFAULT false;

-- The old enrollment API accepted its owner from the request body. A match
-- with an account's confirmed address does not prove that account opted in.
-- Keep all legacy rows and cursors, but remove their legacy delivery alias.
UPDATE public.search_alerts AS alert SET verified_at = NULL
WHERE alert.enrollment_digest IS NULL AND alert.email_confirmed_at IS NULL AND alert.verified_at IS NOT NULL;

DROP POLICY IF EXISTS "Anyone can create search alerts" ON public.search_alerts;
DROP POLICY IF EXISTS "Users can view own alerts" ON public.search_alerts;
DROP POLICY IF EXISTS "Users can update own alerts" ON public.search_alerts;
DROP POLICY IF EXISTS "Users can delete own alerts" ON public.search_alerts;
CREATE POLICY "Users can view own alerts" ON public.search_alerts FOR SELECT TO authenticated
  USING (auth.uid() = user_id);
REVOKE ALL ON TABLE public.search_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, user_id, name, areas, property_types, bedrooms_min, bedrooms_max, price_min, price_max,
  verified_only, available_now, search_query, has_tour, browse_filters, frequency, notify_email, notify_sms,
  email_confirmed_at, sms_confirmed_at,
  last_sent_at, last_email_sent_at, last_sms_sent_at, is_active, email_delivery_needs_review,
  sms_delivery_needs_review, created_at, email, phone, matches_count, source, source_listing_id)
  ON public.search_alerts TO authenticated;
GRANT SELECT, UPDATE, DELETE ON public.search_alerts TO service_role;
REVOKE ALL ON FUNCTION public.match_listing_to_alerts(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS search_alerts_confirmation_window_idx
  ON public.search_alerts (email, email_confirmation_requested_at DESC)
  WHERE email_confirmation_requested_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS search_alerts_enrollment_digest_idx
  ON public.search_alerts (enrollment_digest)
  WHERE enrollment_digest IS NOT NULL AND is_active IS TRUE;

CREATE OR REPLACE FUNCTION public.create_search_alert(p_alert jsonb, p_actor_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_email text := nullif(lower(btrim(p_alert->>'email') COLLATE "C"), '');
  v_phone text := nullif(btrim(p_alert->>'phone'), '');
  v_email_on boolean := coalesce(p_alert->>'notify_email' = 'true', false);
  v_sms_on boolean := coalesce(p_alert->>'notify_sms' = 'true', false);
  v_frequency text := coalesce(p_alert->>'frequency', 'instant');
  v_source text := coalesce(p_alert->>'source', 'manual');
  v_name text := nullif(btrim(p_alert->>'name'), '');
  v_areas text[];
  v_types text[];
  v_beds_min integer := (p_alert->>'bedrooms_min')::integer;
  v_beds_max integer := (p_alert->>'bedrooms_max')::integer;
  v_price_min integer := (p_alert->>'price_min')::integer;
  v_price_max integer := (p_alert->>'price_max')::integer;
  v_verified boolean := coalesce(p_alert->>'verified_only' = 'true', false);
  v_available boolean := coalesce(p_alert->>'available_now' = 'true', false);
  v_search_query text := nullif(btrim(p_alert->>'search_query'), '');
  v_has_tour boolean := coalesce(p_alert->>'has_tour' = 'true', false);
  v_browse_filters jsonb := nullif(p_alert->'browse_filters', 'null'::jsonb);
  v_browse_area text := nullif(btrim(v_browse_filters->>'area'), '');
  v_browse_location text := nullif(lower(btrim(v_browse_filters->>'location') COLLATE "C"), '');
  v_browse_currency text := v_browse_filters->>'currency';
  v_browse_residential jsonb := v_browse_filters->'residential';
  v_source_listing uuid := (p_alert->>'source_listing_id')::uuid;
  v_digest bytea;
  v_now timestamptz;
  v_email_proved boolean := false;
  v_request_confirmation boolean := false;
  v_existing public.search_alerts%ROWTYPE;
  v_id uuid;
BEGIN
  IF coalesce(jsonb_typeof(p_alert), '') <> 'object' OR octet_length(p_alert::text) > 16384
    OR v_frequency NOT IN ('instant', 'daily', 'weekly')
    OR v_source NOT IN ('manual', 'no_results', 'unavailable_listing', 'similar_search')
    OR char_length(v_name) > 120 OR v_name ~ '[[:cntrl:]]'
    OR char_length(v_search_query) > 160 OR v_search_query ~ '[[:cntrl:]]'
    OR coalesce(jsonb_typeof(p_alert->'search_query') NOT IN ('string', 'null'), false)
    OR coalesce(jsonb_typeof(p_alert->'has_tour') NOT IN ('boolean', 'null'), false)
    OR v_beds_min < 0 OR v_beds_max < 0 OR v_beds_min > v_beds_max
    OR v_price_min < 0 OR v_price_max < 0 OR v_price_min > v_price_max
    OR NOT (v_email_on OR v_sms_on)
    OR (v_email_on AND (v_email IS NULL OR char_length(v_email) > 254
      OR v_email COLLATE "C" !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR v_email ~ '[[:cntrl:]]'))
    OR (v_sms_on AND (p_actor_id IS NULL OR v_phone IS NULL OR v_phone !~ '^\+254[17][0-9]{8}$'))
    OR (p_actor_id IS NOT NULL AND NOT public.rent_notice_actor_active(p_actor_id))
  THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;

  IF v_browse_filters IS NOT NULL THEN
    IF jsonb_typeof(v_browse_filters) <> 'object' THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
    IF v_browse_filters - ARRAY['area', 'location', 'currency', 'residential'] <> '{}'::jsonb
      OR jsonb_typeof(v_browse_filters->'area') NOT IN ('string', 'null')
      OR jsonb_typeof(v_browse_filters->'location') NOT IN ('string', 'null')
      OR v_browse_currency <> 'KES'
      OR jsonb_typeof(v_browse_residential) NOT IN ('boolean', 'null')
      OR char_length(v_browse_area) > 100 OR v_browse_area ~ '[[:cntrl:]]'
      OR char_length(v_browse_location) > 80 OR v_browse_location COLLATE "C" !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
    -- An empty object still selects current Browse semantics. NULL belongs to
    -- older area lists, which used a different currency/area predicate.
    v_browse_filters := jsonb_strip_nulls(jsonb_build_object('area', v_browse_area,
      'location', v_browse_location, 'currency', v_browse_currency, 'residential', v_browse_residential));
  END IF;

  IF jsonb_typeof(p_alert->'areas') = 'array' THEN
    SELECT array_agg(DISTINCT btrim(value) ORDER BY btrim(value)) INTO v_areas
    FROM jsonb_array_elements_text(p_alert->'areas') AS items(value) WHERE nullif(btrim(value), '') IS NOT NULL;
  END IF;
  IF jsonb_typeof(p_alert->'property_types') = 'array' THEN
    SELECT array_agg(DISTINCT btrim(value) ORDER BY btrim(value)) INTO v_types
    FROM jsonb_array_elements_text(p_alert->'property_types') AS items(value) WHERE nullif(btrim(value), '') IS NOT NULL;
  END IF;
  IF cardinality(v_areas) > 30 OR cardinality(v_types) > 30
    OR EXISTS (SELECT 1 FROM unnest(v_areas || v_types) AS item WHERE char_length(item) > 100 OR item ~ '[[:cntrl:]]')
  THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;

  IF v_sms_on AND NOT EXISTS (
    SELECT 1 FROM public.rent_notice_contact(p_actor_id, 'sms') AS contact WHERE contact.address = v_phone
  ) THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  IF NOT v_email_on THEN v_email := NULL; END IF;
  IF NOT v_sms_on THEN v_phone := NULL; END IF;
  IF p_actor_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('mitasafi:search-alert:owner'), hashtext(p_actor_id::text));
    -- Recheck after taking the owner lock to avoid stale verification results.
    IF NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  END IF;
  IF v_email_on THEN
    PERFORM pg_advisory_xact_lock(hashtext('mitasafi:search-alert:recipient'), hashtext(v_email));
    v_email_proved := EXISTS (
      SELECT 1 FROM public.rent_notice_contact(p_actor_id, 'email') AS contact
      WHERE lower(contact.address COLLATE "C") = v_email);
  END IF;
  v_now := clock_timestamp();
  v_digest := sha256(convert_to(jsonb_build_array(p_actor_id, v_email, v_phone, v_email_on, v_sms_on, v_frequency,
    v_name, v_areas, v_types, v_beds_min, v_beds_max, v_price_min, v_price_max, v_verified, v_available,
    v_source, v_source_listing, v_search_query, v_has_tour, v_browse_filters)::text, 'UTF8'));

  SELECT * INTO v_existing FROM public.search_alerts AS alert
  WHERE alert.enrollment_digest = v_digest AND alert.is_active IS TRUE
    AND alert.user_id IS NOT DISTINCT FROM p_actor_id AND alert.email IS NOT DISTINCT FROM v_email
    AND alert.phone IS NOT DISTINCT FROM v_phone AND alert.notify_email = v_email_on AND alert.notify_sms = v_sms_on
  ORDER BY alert.created_at, alert.id LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    IF v_email_proved AND v_existing.email_confirmed_at IS NULL THEN
      UPDATE public.search_alerts SET email_confirmed_at = v_now, verified_at = v_now WHERE id = v_existing.id;
      v_existing.email_confirmed_at := v_now;
    ELSIF v_email_on AND v_existing.email_confirmed_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM public.search_alerts AS alert WHERE alert.email = v_email
        AND alert.email_confirmation_requested_at > v_now - interval '15 minutes'
    ) THEN
      UPDATE public.search_alerts SET email_confirmation_requested_at = v_now WHERE id = v_existing.id;
      v_request_confirmation := true;
    END IF;
    RETURN jsonb_build_object('status', 'duplicate', 'id', v_existing.id,
      'email_confirmed', v_existing.email_confirmed_at IS NOT NULL, 'confirmation_requested', v_request_confirmation);
  END IF;

  IF (p_actor_id IS NOT NULL AND (SELECT count(*) FROM public.search_alerts AS alert WHERE alert.user_id = p_actor_id) >= 20)
    OR (p_actor_id IS NULL AND (SELECT count(*) FROM public.search_alerts AS alert WHERE alert.user_id IS NULL
          AND alert.email = v_email AND alert.is_active IS TRUE
          AND (alert.email_confirmed_at IS NOT NULL OR alert.created_at > v_now - interval '24 hours')) >= 5)
    OR (v_email_on AND NOT v_email_proved AND EXISTS (
      SELECT 1 FROM public.search_alerts AS alert WHERE alert.email = v_email
        AND alert.email_confirmation_requested_at > v_now - interval '15 minutes'))
  THEN RETURN jsonb_build_object('status', 'rate_limited'); END IF;

  v_request_confirmation := v_email_on AND NOT v_email_proved;
  INSERT INTO public.search_alerts (user_id, email, phone, name, property_types, bedrooms_min, bedrooms_max,
    price_min, price_max, areas, verified_only, available_now, search_query, has_tour, browse_filters,
    notify_email, notify_sms, frequency, is_active,
    created_at, source, source_listing_id, enrollment_digest, email_confirmed_at, sms_confirmed_at,
    verified_at, email_confirmation_requested_at)
  VALUES (p_actor_id, v_email, v_phone, v_name, v_types, v_beds_min, v_beds_max, v_price_min, v_price_max,
    v_areas, v_verified, v_available, v_search_query, v_has_tour, v_browse_filters,
    v_email_on, v_sms_on, v_frequency, true, v_now, v_source,
    v_source_listing, v_digest, CASE WHEN v_email_proved THEN v_now END, CASE WHEN v_sms_on THEN v_now END,
    CASE WHEN v_email_proved THEN v_now END, CASE WHEN v_request_confirmation THEN v_now END)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('status', 'created', 'id', v_id, 'email_confirmed', v_email_proved,
    'confirmation_requested', v_request_confirmation);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR foreign_key_violation THEN
  RETURN jsonb_build_object('status', 'unavailable');
END;
$$;

CREATE OR REPLACE FUNCTION public.request_search_alert_confirmation(p_alert_id uuid, p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_email text;
  v_now timestamptz;
BEGIN
  IF p_actor_id IS NULL OR NOT public.rent_notice_actor_active(p_actor_id) THEN
    RETURN jsonb_build_object('status', 'unavailable');
  END IF;
  SELECT lower(btrim(email) COLLATE "C") INTO v_email FROM public.search_alerts
  WHERE id = p_alert_id AND user_id = p_actor_id AND notify_email IS TRUE
    AND is_active IS TRUE AND email_confirmed_at IS NULL AND email IS NOT NULL;
  IF v_email IS NULL THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;

  -- Serialize with public enrollment before taking the row lock.
  PERFORM pg_advisory_xact_lock(hashtext('mitasafi:search-alert:recipient'), hashtext(v_email));
  PERFORM 1 FROM public.search_alerts WHERE id = p_alert_id AND user_id = p_actor_id
    AND notify_email IS TRUE AND is_active IS TRUE AND email_confirmed_at IS NULL
    AND lower(btrim(email) COLLATE "C") = v_email FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  v_now := clock_timestamp();
  IF EXISTS (SELECT 1 FROM public.search_alerts AS alert WHERE lower(btrim(alert.email) COLLATE "C") = v_email
      AND alert.email_confirmation_requested_at > v_now - interval '15 minutes')
  THEN RETURN jsonb_build_object('status', 'rate_limited'); END IF;

  UPDATE public.search_alerts SET email_confirmation_requested_at = v_now WHERE id = p_alert_id;
  RETURN jsonb_build_object('status', 'requested', 'email', v_email);
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_search_alert_action(p_alert_id uuid, p_action text, p_expected_email text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_action = 'confirm-email' THEN
    UPDATE public.search_alerts SET email_confirmed_at = coalesce(email_confirmed_at, v_now),
      verified_at = coalesce(email_confirmed_at, v_now)
    WHERE id = p_alert_id AND is_active IS TRUE AND notify_email IS TRUE AND email IS NOT NULL
      AND lower(btrim(email) COLLATE "C") = lower(btrim(p_expected_email) COLLATE "C")
      AND (user_id IS NULL OR public.rent_notice_actor_active(user_id));
    IF FOUND THEN RETURN jsonb_build_object('status', 'confirmed'); END IF;
  ELSIF p_action = 'unsubscribe-email' THEN
    UPDATE public.search_alerts SET notify_email = false, verified_at = NULL,
      is_active = is_active IS TRUE AND notify_sms IS TRUE WHERE id = p_alert_id;
    IF FOUND THEN RETURN jsonb_build_object('status', 'unsubscribed'); END IF;
  ELSIF p_action = 'unsubscribe-sms' THEN
    UPDATE public.search_alerts SET notify_sms = false,
      is_active = is_active IS TRUE AND notify_email IS TRUE WHERE id = p_alert_id;
    IF FOUND THEN RETURN jsonb_build_object('status', 'unsubscribed'); END IF;
  END IF;
  RETURN jsonb_build_object('status', 'unavailable');
END;
$$;

REVOKE ALL ON FUNCTION public.create_search_alert(jsonb, uuid),
  public.request_search_alert_confirmation(uuid, uuid), public.apply_search_alert_action(uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_search_alert(jsonb, uuid),
  public.request_search_alert_confirmation(uuid, uuid), public.apply_search_alert_action(uuid, text, text)
  TO service_role;
