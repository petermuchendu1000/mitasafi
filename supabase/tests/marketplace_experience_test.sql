DO $test$
DECLARE
  admin_id uuid := gen_random_uuid();
  visitor_id uuid := gen_random_uuid();
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  role_name text;
  boundary record;
  invalid_observation record;
  report jsonb;
  full_daily jsonb;
  passes integer := 0;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF has_table_privilege(role_name, 'public.marketplace_experience_daily', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      OR has_function_privilege(role_name, 'public.record_marketplace_experience(text,text,text,text)', 'EXECUTE')
        IS DISTINCT FROM (role_name = 'service_role')
      OR has_function_privilege(role_name, 'public.get_admin_marketplace_experience(uuid,date,date,text)', 'EXECUTE')
        IS DISTINCT FROM (role_name = 'service_role') THEN
      RAISE EXCEPTION 'Invalid experience counter or RPC grants for %', role_name;
    END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.marketplace_experience_daily'::regclass)
    OR (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute
      WHERE attrelid = 'public.marketplace_experience_daily'::regclass AND attnum > 0 AND NOT attisdropped)
      IS DISTINCT FROM ARRAY['day', 'surface', 'device', 'metric', 'bucket', 'observation_count'] THEN
    RAISE EXCEPTION 'Experience counter shape or security changed';
  END IF;
  passes := passes + 1;

  INSERT INTO auth.users (id, email) VALUES
    (admin_id, 'experience-admin@test.invalid'), (visitor_id, 'experience-visitor@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (admin_id, 'experience-admin@test.invalid'), (visitor_id, 'experience-visitor@test.invalid');
  PERFORM public.grant_admin_role(admin_id, 'Marketplace experience regression admin');

  SET LOCAL ROLE service_role;
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  BEGIN
    PERFORM public.get_admin_marketplace_experience(visitor_id, today, today);
    RAISE EXCEPTION 'Non-admin accessed experience';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.revoke_admin_role(admin_id, 'Marketplace experience revocation regression');
  BEGIN
    PERFORM public.get_admin_marketplace_experience(admin_id, today, today);
    RAISE EXCEPTION 'Revoked admin accessed experience';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.grant_admin_role(admin_id, 'Marketplace experience restore regression admin');
  passes := passes + 1;

  FOR boundary IN SELECT * FROM (VALUES
    (today - 90, today, 'phone'), (today + 1, today, 'phone'),
    (today, today + 1, 'phone'), (NULL, today, 'phone'), (today, NULL, 'phone'),
    ('-infinity'::date, today, 'phone'), (today, 'infinity'::date, 'phone'),
    (today, today, 'mobile'), (today, today, 'all')
  ) AS invalid_input(start_day, end_day, device) LOOP
    BEGIN
      PERFORM public.get_admin_marketplace_experience(admin_id, boundary.start_day, boundary.end_day, boundary.device);
      RAISE EXCEPTION 'Invalid report arguments accepted: %', boundary;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  report := public.get_admin_marketplace_experience(admin_id, today, today);
  IF report IS DISTINCT FROM '{"rows":[],"daily":[]}'::jsonb THEN
    RAISE EXCEPTION 'Empty experience report returned observations: %', report;
  END IF;
  passes := passes + 1;

  PERFORM public.record_marketplace_experience('home', 'phone', 'lcp', 'good');
  PERFORM public.record_marketplace_experience('home', 'phone', 'lcp', 'good');
  PERFORM public.record_marketplace_experience('home', 'desktop', 'lcp', 'poor');
  PERFORM public.record_marketplace_experience('rentals', 'tablet', 'inp', 'needs_improvement');
  PERFORM public.record_marketplace_experience('tenant_guide', 'unknown', 'cls', 'poor');
  PERFORM public.record_marketplace_experience('local_search', 'phone', 'script_error', 'observed');
  PERFORM public.record_marketplace_experience('sign_in', 'desktop', 'promise_rejection', 'observed');

  FOR invalid_observation IN SELECT * FROM (VALUES
    ('/dashboard/private-id', 'phone', 'lcp', 'good'),
    ('home', 'Mozilla/120.0', 'lcp', 'good'),
    ('home', 'phone', 'onLoad', 'observed'),
    ('home', 'phone', 'lcp', '5210'),
    ('home', 'phone', 'lcp', 'observed'),
    ('home', 'phone', 'script_error', 'poor'),
    ('home', 'phone', 'promise_rejection', 'Private runtime error string'),
    (NULL, 'phone', 'lcp', 'good'), ('home', NULL, 'lcp', 'good'),
    ('home', 'phone', NULL, 'good'), ('home', 'phone', 'lcp', NULL)
  ) AS invalid_input(surface, device, metric, bucket) LOOP
    BEGIN
      PERFORM public.record_marketplace_experience(invalid_observation.surface,
        invalid_observation.device, invalid_observation.metric, invalid_observation.bucket);
      RAISE EXCEPTION 'Invalid observation wrote an aggregate count: %', invalid_observation;
    EXCEPTION WHEN check_violation OR not_null_violation THEN NULL;
    END;
  END LOOP;

  PERFORM public.record_marketplace_signal('home', 'page_view');
  PERFORM public.record_marketplace_signal('home', 'page_view', 'phone');
  PERFORM public.record_marketplace_signal('service_browse', 'search_results', 'desktop');
  PERFORM public.record_marketplace_journey('home', 'page', 'browser', 1);
  PERFORM public.record_marketplace_journey('home', 'active', 'browser', 30);
  PERFORM public.record_marketplace_journey('home', 'active', 'browser', 1);
  PERFORM public.record_marketplace_demand('rentals', 'juja', 'studio', 'custom', 'no_matches');
  PERFORM public.record_marketplace_demand('services', 'juja', 'cleaning', 'any', 'matches');
  PERFORM public.record_marketplace_demand('services', 'narok-county', 'plumbing', 'any', 'unavailable');
  RESET ROLE;

  IF (SELECT sum(observation_count) FROM public.marketplace_experience_daily WHERE day = today) IS DISTINCT FROM 7::numeric
    OR EXISTS (SELECT 1 FROM public.marketplace_experience_daily WHERE day <> today) THEN
    RAISE EXCEPTION 'Values were lost, rejected observations were counted, or the stored day is wrong';
  END IF;
  passes := passes + 1;

  -- Check the outermost included day, the excluded prior day, and lone sources.
  INSERT INTO public.marketplace_signal_daily (day, surface, event_name, event_count) VALUES
    (today - 5, 'services', 'page_view', 12), (today - 89, 'services', 'page_view', 4),
    (today - 90, 'services', 'page_view', 60);
  INSERT INTO public.marketplace_journey_daily (day, surface, kind, bucket, samples, units) VALUES
    (today - 89, 'rentals', 'active', 'installed_web', 3, 49),
    (today - 90, 'rentals', 'active', 'installed_web', 15, 51);
  INSERT INTO public.marketplace_demand_daily (day, market, axis, bucket, outcome, search_count)
  SELECT fixture.day, demand.market, demand.axis, demand.bucket, demand.outcome,
    fixture.multiplier * demand.search_count
  FROM public.marketplace_demand_daily AS demand
  CROSS JOIN (VALUES (today - 89, 2), (today - 90, 4)) AS fixture(day, multiplier)
  WHERE demand.day = today;
  INSERT INTO public.marketplace_experience_daily (day, surface, device, metric, bucket, observation_count) VALUES
    (today - 3, 'local_search', 'phone', 'script_error', 'observed', 2),
    (today - 89, 'home', 'desktop', 'lcp', 'poor', 4),
    (today - 90, 'home', 'desktop', 'lcp', 'poor', 20);

  SET LOCAL ROLE service_role;
  full_daily := jsonb_build_array(
    jsonb_build_object('day', today - 89, 'baseline', 4, 'journey', 3, 'demand', 6, 'experience', 4),
    jsonb_build_object('day', today - 5, 'baseline', 12, 'journey', 0, 'demand', 0, 'experience', 0),
    jsonb_build_object('day', today - 3, 'baseline', 0, 'journey', 0, 'demand', 0, 'experience', 2),
    jsonb_build_object('day', today, 'baseline', 3, 'journey', 3, 'demand', 3, 'experience', 7)
  );
  report := public.get_admin_marketplace_experience(admin_id, today - 89, today);
  IF report->'daily' IS DISTINCT FROM full_daily OR report->'rows' IS DISTINCT FROM '[
    {"surface":"home","metric":"lcp","bucket":"good","count":2},
    {"surface":"home","metric":"lcp","bucket":"poor","count":5},
    {"surface":"local_search","metric":"script_error","bucket":"observed","count":3},
    {"surface":"rentals","metric":"inp","bucket":"needs_improvement","count":1},
    {"surface":"sign_in","metric":"promise_rejection","bucket":"observed","count":1},
    {"surface":"tenant_guide","metric":"cls","bucket":"poor","count":1}
  ]'::jsonb OR report::text LIKE '%Private runtime%' OR report::text LIKE '%' || admin_id::text || '%' THEN
    RAISE EXCEPTION 'Unfiltered experience or successful observations by source are inaccurate: %', report;
  END IF;
  passes := passes + 1;

  report := public.get_admin_marketplace_experience(admin_id, today - 89, today, 'phone');
  IF report->'daily' IS DISTINCT FROM full_daily OR report->'rows' IS DISTINCT FROM '[
    {"surface":"home","metric":"lcp","bucket":"good","count":2},
    {"surface":"local_search","metric":"script_error","bucket":"observed","count":3}
  ]'::jsonb THEN
    RAISE EXCEPTION 'Device filter leaked other observations or filtered all-collector health: %', report;
  END IF;
  report := public.get_admin_marketplace_experience(admin_id, today - 5, today - 5, 'unknown');
  IF report->'rows' IS DISTINCT FROM '[]'::jsonb
    OR report->'daily' IS DISTINCT FROM jsonb_build_array(full_daily->1) THEN
    RAISE EXCEPTION 'A baseline-only day disappeared from a filtered report: %', report;
  END IF;
  passes := passes + 1;

  RAISE EXCEPTION 'MARKETPLACE_EXPERIENCE_RESULT pass=% fail=0', passes;
END;
$test$;
