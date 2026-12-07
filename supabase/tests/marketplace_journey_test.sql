DO $test$
DECLARE
  admin_id uuid := gen_random_uuid();
  visitor_id uuid := gen_random_uuid();
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  role_name text;
  boundary record;
  bad_event record;
  report jsonb;
  passes integer := 0;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF has_table_privilege(role_name, 'public.marketplace_journey_daily', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      OR has_function_privilege(role_name, 'public.record_marketplace_journey(text,text,text,integer)', 'EXECUTE')
        IS DISTINCT FROM (role_name = 'service_role')
      OR has_function_privilege(role_name, 'public.get_admin_marketplace_journey(uuid,date,date)', 'EXECUTE')
        IS DISTINCT FROM (role_name = 'service_role') THEN
      RAISE EXCEPTION 'Journey counter or RPC privileges are incorrect for %', role_name;
    END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.marketplace_journey_daily'::regclass) THEN
    RAISE EXCEPTION 'Journey counters must have RLS enabled';
  END IF;
  IF (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute
      WHERE attrelid = 'public.marketplace_journey_daily'::regclass AND attnum > 0 AND NOT attisdropped)
    IS DISTINCT FROM ARRAY['day', 'surface', 'kind', 'bucket', 'samples', 'units'] THEN
    RAISE EXCEPTION 'Journey counters contain an unexpected column';
  END IF;
  passes := passes + 1;

  INSERT INTO auth.users (id, email) VALUES
    (admin_id, 'journey-admin@test.invalid'), (visitor_id, 'journey-visitor@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (admin_id, 'journey-admin@test.invalid'), (visitor_id, 'journey-visitor@test.invalid');
  PERFORM public.grant_admin_role(admin_id, 'Marketplace journey test admin');

  SET LOCAL ROLE service_role;
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  BEGIN
    PERFORM public.get_admin_marketplace_journey(visitor_id, today, today);
    RAISE EXCEPTION 'A non-admin accessed the journey report';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.revoke_admin_role(admin_id, 'Marketplace journey revoke test admin');
  BEGIN
    PERFORM public.get_admin_marketplace_journey(admin_id, today, today);
    RAISE EXCEPTION 'A revoked admin accessed the journey report';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.grant_admin_role(admin_id, 'Marketplace journey restore test admin');
  passes := passes + 1;

  FOR boundary IN
    SELECT * FROM (VALUES
      (today - 90, today),
      (today + 1, today),
      (today, today + 1),
      (NULL, today),
      (today, NULL),
      ('-infinity'::date, today),
      (today, 'infinity'::date)
    ) AS invalid_period(start_day, end_day)
  LOOP
    BEGIN
      PERFORM public.get_admin_marketplace_journey(admin_id, boundary.start_day, boundary.end_day);
      RAISE EXCEPTION 'Invalid reporting period was accepted: %', boundary;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  passes := passes + 1;

  IF public.get_admin_marketplace_journey(admin_id, today, today)
    IS DISTINCT FROM '{"rows":[],"daily":[]}'::jsonb THEN
    RAISE EXCEPTION 'An empty date returned journey rows';
  END IF;
  PERFORM public.record_marketplace_journey('rentals', 'page', 'browser', 1);
  PERFORM public.record_marketplace_journey('rentals', 'page', 'installed_web', 1);
  PERFORM public.record_marketplace_journey('rentals', 'entry', 'search', 1);
  PERFORM public.record_marketplace_journey('rentals', 'transition', 'home', 1);
  PERFORM public.record_marketplace_journey('rental_detail', 'transition', 'rental_detail', 1);
  PERFORM public.record_marketplace_journey('rentals', 'active', 'browser', 30);
  PERFORM public.record_marketplace_journey('rentals', 'active', 'browser', 1);
  PERFORM public.record_marketplace_journey('rentals', 'scroll', '90', 1);
  PERFORM public.record_marketplace_journey('rentals', 'outbound', 'maps', 1);
  passes := passes + 1;

  FOR bad_event IN
    SELECT * FROM (VALUES
      ('/properties/hidden-id', 'page', 'browser', 1),
      ('rentals', 'page', 'Chrome/120', 1),
      ('rentals', 'unknown', 'browser', 1),
      ('rentals', 'entry', 'example.invalid', 1),
      ('rentals', 'transition', '/private/hidden-id', 1),
      ('rentals', 'scroll', '76', 1),
      ('rentals', 'outbound', 'https://example.invalid?a=id', 1),
      ('rentals', 'page', 'browser', 2),
      ('rentals', 'active', 'browser', 0),
      ('rentals', 'active', 'browser', 31),
      ('rentals', 'active', 'browser', -1),
      ('rentals', 'page', 'browser', NULL),
      (NULL, 'page', 'browser', 1),
      ('rentals', NULL, 'browser', 1),
      ('rentals', 'page', NULL, 1)
    ) AS invalid_event(surface, kind, bucket, units)
  LOOP
    BEGIN
      PERFORM public.record_marketplace_journey(bad_event.surface, bad_event.kind, bad_event.bucket, bad_event.units);
      RAISE EXCEPTION 'Invalid journey observation was accepted: %', bad_event;
    EXCEPTION WHEN check_violation OR not_null_violation THEN NULL;
    END;
  END LOOP;
  RESET ROLE;
  IF (SELECT count(*) FROM public.marketplace_journey_daily WHERE day = today) IS DISTINCT FROM 8::bigint
    OR (SELECT sum(samples) FROM public.marketplace_journey_daily WHERE day = today) IS DISTINCT FROM 9::numeric
    OR (SELECT sum(units) FROM public.marketplace_journey_daily WHERE day = today) IS DISTINCT FROM 38::numeric
    OR EXISTS (SELECT 1 FROM public.marketplace_journey_daily WHERE day <> today) THEN
    RAISE EXCEPTION 'Writer used the wrong date or retained a rejected observation';
  END IF;
  passes := passes + 1;

  INSERT INTO public.marketplace_journey_daily (day, surface, kind, bucket, samples, units) VALUES
    (today - 7, 'sign_up', 'entry', 'email', 4, 4),
    (today - 10, 'local_search', 'page', 'browser', 6, 6),
    (today - 89, 'rentals', 'active', 'browser', 2, 53),
    (today - 90, 'rentals', 'active', 'browser', 5, 100);
  SET LOCAL ROLE service_role;
  report := public.get_admin_marketplace_journey(admin_id, today - 89, today);
  IF jsonb_array_length(report->'rows') IS DISTINCT FROM 10
    OR NOT ((report->'rows') @> '[
      {"surface":"rentals","kind":"active","bucket":"browser","samples":4,"units":84},
      {"surface":"rentals","kind":"page","bucket":"browser","samples":1,"units":1},
      {"surface":"rentals","kind":"page","bucket":"installed_web","samples":1,"units":1},
      {"surface":"sign_up","kind":"entry","bucket":"email","samples":4,"units":4},
      {"surface":"rental_detail","kind":"transition","bucket":"rental_detail","samples":1,"units":1}
    ]'::jsonb)
    OR report->'daily' IS DISTINCT FROM jsonb_build_array(
      jsonb_build_object('day', today - 89, 'views', 0, 'active_seconds', 53),
      jsonb_build_object('day', today - 10, 'views', 6, 'active_seconds', 0),
      jsonb_build_object('day', today, 'views', 2, 'active_seconds', 31)
    ) THEN
    RAISE EXCEPTION 'Windowed journey rollups are incorrect: %', report;
  END IF;
  passes := passes + 1;

  RAISE EXCEPTION 'MARKETPLACE_JOURNEY_RESULT pass=% fail=0', passes;
END;
$test$;
