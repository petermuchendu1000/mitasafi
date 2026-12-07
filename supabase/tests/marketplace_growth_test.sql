DO $test$
DECLARE
  admin_id uuid := gen_random_uuid();
  visitor_id uuid := gen_random_uuid();
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  role_name text;
  boundary record;
  invalid_observation record;
  report jsonb;
  passes integer := 0;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF has_table_privilege(role_name, 'public.marketplace_growth_daily', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      OR has_function_privilege(role_name, 'public.record_marketplace_growth(text,text)', 'EXECUTE')
        IS DISTINCT FROM (role_name = 'service_role')
      OR has_function_privilege(role_name, 'public.get_admin_marketplace_growth(uuid,date,date)', 'EXECUTE')
        IS DISTINCT FROM (role_name = 'service_role') THEN
      RAISE EXCEPTION 'Incorrect growth counter or RPC privileges for %', role_name;
    END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.marketplace_growth_daily'::regclass)
    OR (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute
      WHERE attrelid = 'public.marketplace_growth_daily'::regclass AND attnum > 0 AND NOT attisdropped)
      IS DISTINCT FROM ARRAY['day', 'kind', 'bucket', 'observation_count'] THEN
    RAISE EXCEPTION 'Growth counter shape or security changed';
  END IF;
  passes := passes + 1;

  INSERT INTO auth.users (id, email) VALUES
    (admin_id, 'growth-admin@test.invalid'), (visitor_id, 'growth-visitor@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (admin_id, 'growth-admin@test.invalid'), (visitor_id, 'growth-visitor@test.invalid');
  PERFORM public.grant_admin_role(admin_id, 'Marketplace growth regression admin');

  SET LOCAL ROLE service_role;
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  BEGIN
    PERFORM public.get_admin_marketplace_growth(visitor_id, today, today);
    RAISE EXCEPTION 'Non-admin read growth report';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.revoke_admin_role(admin_id, 'Marketplace growth revocation regression');
  BEGIN
    PERFORM public.get_admin_marketplace_growth(admin_id, today, today);
    RAISE EXCEPTION 'Revoked admin read growth report';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.grant_admin_role(admin_id, 'Marketplace growth restore regression admin');
  passes := passes + 1;

  FOR boundary IN SELECT * FROM (VALUES
    (today - 90, today), (today + 1, today), (today, today + 1), (NULL, today), (today, NULL),
    ('-infinity'::date, today), (today, 'infinity'::date), (date '0001-01-01 BC', date '0001-01-01 BC')
  ) AS invalid_input(start_day, end_day) LOOP
    BEGIN
      PERFORM public.get_admin_marketplace_growth(admin_id, boundary.start_day, boundary.end_day);
      RAISE EXCEPTION 'Invalid reporting period accepted: %', boundary;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  report := public.get_admin_marketplace_growth(admin_id, today - 89, today);
  IF report IS DISTINCT FROM '{"rows":[],"daily":[]}'::jsonb THEN
    RAISE EXCEPTION 'Empty growth report returned observations: %', report;
  END IF;
  passes := passes + 1;

  PERFORM public.record_marketplace_growth('entry', 'first_observed');
  PERFORM public.record_marketplace_growth('entry', 'first_observed');
  PERFORM public.record_marketplace_growth('entry', 'returning_browser');
  PERFORM public.record_marketplace_growth('campaign', 'rentals_launch');
  PERFORM public.record_marketplace_growth('campaign', 'marketplace_newsletter');
  PERFORM public.record_marketplace_growth('campaign', 'other_tagged');
  PERFORM public.record_marketplace_growth('onboarding', 'signup_view');
  PERFORM public.record_marketplace_growth('onboarding', 'signup_submit');
  PERFORM public.record_marketplace_growth('onboarding', 'signup_code_sent');
  PERFORM public.record_marketplace_growth('onboarding', 'signup_google_handoff');
  PERFORM public.record_marketplace_growth('onboarding', 'signup_validation_failed');
  PERFORM public.record_marketplace_growth('onboarding', 'signin_success');
  PERFORM public.record_marketplace_growth('onboarding', 'signin_code_sent');
  PERFORM public.record_marketplace_growth('onboarding', 'signin_google_handoff');
  PERFORM public.record_marketplace_growth('onboarding', 'provider_type_saved');

  FOR invalid_observation IN SELECT * FROM (VALUES
    ('profile', 'first_observed'), ('entry', 'other_tagged'), ('entry', 'unique_user'),
    ('campaign', 'https://example.invalid?utm_campaign=private'), ('campaign', 'rentals_launch '),
    ('onboarding', 'unknown_error'), ('onboarding', 'private@example.invalid'), ('onboarding', 'signup_check_email'),
    ('onboarding', 'provider_type:company'), ('onboarding', 'signin_success:user-id'),
    ('onboarding', NULL), (NULL, 'first_observed')
  ) AS invalid_input(kind, bucket) LOOP
    BEGIN
      PERFORM public.record_marketplace_growth(invalid_observation.kind, invalid_observation.bucket);
      RAISE EXCEPTION 'Invalid observation incremented growth counters: %', invalid_observation;
    EXCEPTION WHEN check_violation OR not_null_violation THEN NULL;
    END;
  END LOOP;
  RESET ROLE;

  IF (SELECT sum(observation_count) FROM public.marketplace_growth_daily WHERE day = today) IS DISTINCT FROM 15::numeric
    OR (SELECT count(*) FROM public.marketplace_growth_daily WHERE day = today) IS DISTINCT FROM 14::bigint
    OR EXISTS (SELECT 1 FROM public.marketplace_growth_daily WHERE day <> today) THEN
    RAISE EXCEPTION 'Write collapsed distinct buckets, lost increments, retained an invalid value, or used the wrong calendar day';
  END IF;
  passes := passes + 1;

  INSERT INTO public.marketplace_growth_daily (day, kind, bucket, observation_count) VALUES
    (today - 89, 'entry', 'returning_browser', 7),
    (today - 89, 'campaign', 'services_launch', 5),
    (today - 89, 'onboarding', 'provider_type_validation_failed', 3),
    (today - 8, 'campaign', 'provider_recruitment', 6),
    (today - 8, 'campaign', 'landlord_recruitment', 2),
    (today - 90, 'entry', 'returning_browser', 40),
    (today - 90, 'campaign', 'services_launch', 50),
    (today - 90, 'onboarding', 'provider_type_validation_failed', 60);
  SET LOCAL ROLE service_role;
  report := public.get_admin_marketplace_growth(admin_id, today - 89, today);
  IF report->'daily' IS DISTINCT FROM jsonb_build_array(
      jsonb_build_object('day', today - 89, 'entries', 7, 'campaigns', 5, 'onboarding', 3),
      jsonb_build_object('day', today - 8, 'entries', 0, 'campaigns', 8, 'onboarding', 0),
      jsonb_build_object('day', today, 'entries', 3, 'campaigns', 3, 'onboarding', 9)
    ) OR report->'rows' IS DISTINCT FROM '[
      {"kind":"campaign","bucket":"landlord_recruitment","count":2},
      {"kind":"campaign","bucket":"marketplace_newsletter","count":1},
      {"kind":"campaign","bucket":"other_tagged","count":1},
      {"kind":"campaign","bucket":"provider_recruitment","count":6},
      {"kind":"campaign","bucket":"rentals_launch","count":1},
      {"kind":"campaign","bucket":"services_launch","count":5},
      {"kind":"entry","bucket":"first_observed","count":2},
      {"kind":"entry","bucket":"returning_browser","count":8},
      {"kind":"onboarding","bucket":"provider_type_saved","count":1},
      {"kind":"onboarding","bucket":"provider_type_validation_failed","count":3},
      {"kind":"onboarding","bucket":"signin_code_sent","count":1},
      {"kind":"onboarding","bucket":"signin_google_handoff","count":1},
      {"kind":"onboarding","bucket":"signin_success","count":1},
      {"kind":"onboarding","bucket":"signup_code_sent","count":1},
      {"kind":"onboarding","bucket":"signup_google_handoff","count":1},
      {"kind":"onboarding","bucket":"signup_submit","count":1},
      {"kind":"onboarding","bucket":"signup_validation_failed","count":1},
      {"kind":"onboarding","bucket":"signup_view","count":1}
    ]'::jsonb OR report::text LIKE '%private%' OR report::text LIKE '%' || admin_id::text || '%' THEN
    RAISE EXCEPTION 'Growth report sides disagree, crossed the window, or contain extra data: %', report;
  END IF;
  passes := passes + 1;

  RAISE EXCEPTION 'MARKETPLACE_GROWTH_RESULT pass=% fail=0', passes;
END;
$test$;
