DO $test$
DECLARE
  admin_id uuid := gen_random_uuid();
  visitor_id uuid := gen_random_uuid();
  local_time timestamp := statement_timestamp() AT TIME ZONE 'Africa/Nairobi';
  today date := local_time::date;
  local_hour integer := EXTRACT(HOUR FROM local_time);
  weekday integer := EXTRACT(ISODOW FROM local_time);
  result jsonb;
  boundary date;
  role_name text;
  passes integer := 0;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF has_table_privilege(role_name, 'public.marketplace_signal_hourly', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      OR has_function_privilege(role_name, 'public.record_marketplace_signal(text,text,text)', 'EXECUTE')
        IS DISTINCT FROM (role_name = 'service_role')
      OR has_function_privilege(role_name, 'public.get_admin_marketplace_engagement(uuid,date,date,text,text)', 'EXECUTE')
        IS DISTINCT FROM (role_name = 'service_role') THEN
      RAISE EXCEPTION 'Hourly storage or RPC privileges are incorrect for %', role_name;
    END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.marketplace_signal_hourly'::regclass) THEN
    RAISE EXCEPTION 'Hourly counters must have RLS enabled';
  END IF;
  passes := passes + 1;

  INSERT INTO auth.users (id, email) VALUES
    (admin_id, 'engagement-admin@test.invalid'), (visitor_id, 'engagement-visitor@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (admin_id, 'engagement-admin@test.invalid'), (visitor_id, 'engagement-visitor@test.invalid');
  PERFORM public.grant_admin_role(admin_id, 'Marketplace engagement test admin');

  SET LOCAL ROLE service_role;
  SET LOCAL TIME ZONE 'UTC';
  BEGIN
    PERFORM public.get_admin_marketplace_engagement(visitor_id, today, today, 'all');
    RAISE EXCEPTION 'A non-admin accessed the engagement report';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.revoke_admin_role(admin_id, 'Marketplace engagement revoke test admin');
  BEGIN
    PERFORM public.get_admin_marketplace_engagement(admin_id, today, today, 'all');
    RAISE EXCEPTION 'A revoked admin accessed the engagement report';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.grant_admin_role(admin_id, 'Marketplace engagement restore test admin');
  passes := passes + 1;

  FOREACH boundary IN ARRAY ARRAY[today - 90, today + 1, NULL::date, '-infinity'::date] LOOP
    BEGIN
      PERFORM public.get_admin_marketplace_engagement(admin_id, boundary, today, 'all');
      RAISE EXCEPTION 'Invalid start date was accepted: %', boundary;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  BEGIN
    PERFORM public.get_admin_marketplace_engagement(admin_id, today, today + 1, 'all');
    RAISE EXCEPTION 'Future end date was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.get_admin_marketplace_engagement(admin_id, today, today, 'made_up');
    RAISE EXCEPTION 'Invalid metric was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.get_admin_marketplace_engagement(admin_id, today, today, 'all', 'made_up');
    RAISE EXCEPTION 'Invalid page group was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  passes := passes + 1;

  PERFORM public.record_marketplace_signal('home', 'page_view', 'phone');
  PERFORM public.record_marketplace_signal('home', 'page_view', 'phone');
  PERFORM public.record_marketplace_signal('home', 'page_view', 'desktop');
  PERFORM public.record_marketplace_signal('home', 'page_view');
  PERFORM public.record_marketplace_signal('rental_detail', 'inquiry_open', 'unknown');
  PERFORM public.record_marketplace_signal('service_browse', 'filter_use', 'tablet');
  BEGIN
    PERFORM public.record_marketplace_signal('home', 'page_view', 'invalid-device');
    RAISE EXCEPTION 'Free-form device was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.record_marketplace_signal('home', 'page_view', NULL);
    RAISE EXCEPTION 'Null device was accepted';
  EXCEPTION WHEN not_null_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.record_marketplace_signal('home', 'inquiry_open', 'phone');
    RAISE EXCEPTION 'Invalid page group and event pair was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  RESET ROLE;
  IF (SELECT event_count FROM public.marketplace_signal_daily
      WHERE day = today AND surface = 'home' AND event_name = 'page_view') IS DISTINCT FROM 4::bigint
    OR (SELECT event_count FROM public.marketplace_signal_hourly
      WHERE day = today AND bucket_hour = local_hour AND surface = 'home' AND event_name = 'page_view' AND device = 'phone')
        IS DISTINCT FROM 2::bigint
    OR (SELECT sum(event_count) FROM public.marketplace_signal_hourly WHERE day = today AND bucket_hour = local_hour)
      IS DISTINCT FROM 5::numeric THEN
    RAISE EXCEPTION 'Writer ignored Nairobi time, legacy compatibility, or rollback of a rejected event';
  END IF;
  passes := passes + 1;

  INSERT INTO public.marketplace_signal_daily (day, surface, event_name, event_count) VALUES
    (today - 7, 'home', 'page_view', 7),
    (today - 89, 'rentals', 'search_results', 8),
    (today - 90, 'rentals', 'search_results', 13);
  INSERT INTO public.marketplace_signal_hourly (day, bucket_hour, surface, event_name, device, event_count) VALUES
    (today - 7, 23, 'home', 'page_view', 'tablet', 2),
    (today - 89, 0, 'rentals', 'search_results', 'desktop', 8),
    (today - 90, 23, 'rentals', 'search_results', 'phone', 13);

  SET LOCAL ROLE service_role;
  result := public.get_admin_marketplace_engagement(admin_id, today - 89, today, 'all');
  IF result->'devices' IS DISTINCT FROM '[{"device":"desktop","count":9},{"device":"phone","count":2},{"device":"tablet","count":3},{"device":"unknown","count":1}]'::jsonb
    OR (SELECT sum((row->>'count')::integer) FROM jsonb_array_elements(result->'hourly') AS row) IS DISTINCT FROM 15::bigint
    OR result->'active_days' IS DISTINCT FROM '3'::jsonb OR result->'unsegmented' IS DISTINCT FROM '6'::jsonb
    OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(result) AS key)
      IS DISTINCT FROM ARRAY['active_days', 'devices', 'hourly', 'unsegmented'] THEN
    RAISE EXCEPTION 'Report totals, measured days, coverage, or report shape do not match the period: %', result;
  END IF;
  passes := passes + 1;

  result := public.get_admin_marketplace_engagement(admin_id, today, today, 'all');
  IF result->'hourly' IS DISTINCT FROM jsonb_build_array(jsonb_build_object('weekday', weekday, 'hour', local_hour, 'count', 5))
    OR result->'unsegmented' IS DISTINCT FROM '1'::jsonb THEN
    RAISE EXCEPTION 'Current Nairobi hour or legacy writer coverage is incorrect: %', result;
  END IF;
  result := public.get_admin_marketplace_engagement(admin_id, today - 89, today, 'intentional', 'rentals');
  IF result->'hourly' IS DISTINCT FROM jsonb_build_array(jsonb_build_object(
    'weekday', EXTRACT(ISODOW FROM today - 89)::integer, 'hour', 0, 'count', 8
  )) OR result->'devices' IS DISTINCT FROM '[{"device":"desktop","count":8}]'::jsonb
    OR result->'unsegmented' IS DISTINCT FROM '0'::jsonb THEN
    RAISE EXCEPTION 'Intentional activity filter or inclusive date boundary is incorrect: %', result;
  END IF;
  result := public.get_admin_marketplace_engagement(admin_id, today - 89, today, 'page_view', 'home');
  IF (SELECT sum((row->>'count')::integer) FROM jsonb_array_elements(result->'hourly') AS row) IS DISTINCT FROM 5::bigint
    OR result->'active_days' IS DISTINCT FROM '2'::jsonb OR result->'unsegmented' IS DISTINCT FROM '6'::jsonb THEN
    RAISE EXCEPTION 'Page view filter failed to apply consistently to both sets of counters: %', result;
  END IF;
  result := public.get_admin_marketplace_engagement(admin_id, today - 89, today, 'intentional', 'home');
  IF result IS DISTINCT FROM '{"hourly":[],"devices":[],"active_days":0,"unsegmented":0}'::jsonb THEN
    RAISE EXCEPTION 'Empty segment did not return a zero result: %', result;
  END IF;
  passes := passes + 1;

  RAISE EXCEPTION 'MARKETPLACE_ENGAGEMENT_RESULT pass=% fail=0', passes;
END;
$test$;
