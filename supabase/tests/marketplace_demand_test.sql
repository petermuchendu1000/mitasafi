DO $test$
DECLARE
  admin_id uuid := gen_random_uuid();
  visitor_id uuid := gen_random_uuid();
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  role_name text;
  breakdown text;
  boundary record;
  invalid_search record;
  report jsonb;
  bucket_sums jsonb;
  expected_totals jsonb := '{"matches":6,"no_matches":2,"unavailable":1}';
  passes integer := 0;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF has_table_privilege(role_name, 'public.marketplace_demand_daily', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      OR has_function_privilege(role_name, 'public.marketplace_demand_valid_bucket(text,text,text)', 'EXECUTE')
      OR has_function_privilege(role_name, 'public.record_marketplace_demand(text,text,text,text,text)', 'EXECUTE')
        IS DISTINCT FROM (role_name = 'service_role')
      OR has_function_privilege(role_name, 'public.get_admin_marketplace_demand(uuid,date,date,text,text)', 'EXECUTE')
        IS DISTINCT FROM (role_name = 'service_role') THEN
      RAISE EXCEPTION 'Demand table or RPC privileges are incorrect for %', role_name;
    END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.marketplace_demand_daily'::regclass)
    OR (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute
      WHERE attrelid = 'public.marketplace_demand_daily'::regclass AND attnum > 0 AND NOT attisdropped)
      IS DISTINCT FROM ARRAY['day', 'market', 'axis', 'bucket', 'outcome', 'search_count'] THEN
    RAISE EXCEPTION 'Demand storage has an unexpected column or lacks RLS';
  END IF;
  passes := passes + 1;

  INSERT INTO auth.users (id, email) VALUES
    (admin_id, 'demand-admin@test.invalid'), (visitor_id, 'demand-visitor@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (admin_id, 'demand-admin@test.invalid'), (visitor_id, 'demand-visitor@test.invalid');
  PERFORM public.grant_admin_role(admin_id, 'Marketplace demand regression admin');

  SET LOCAL ROLE service_role;
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  BEGIN
    PERFORM public.get_admin_marketplace_demand(visitor_id, today, today, 'rentals', 'area');
    RAISE EXCEPTION 'Non-admin accessed the demand report';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.revoke_admin_role(admin_id, 'Marketplace demand revocation regression');
  BEGIN
    PERFORM public.get_admin_marketplace_demand(admin_id, today, today, 'rentals', 'area');
    RAISE EXCEPTION 'Revoked admin accessed the demand report';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.grant_admin_role(admin_id, 'Marketplace demand restore regression admin');
  passes := passes + 1;

  FOR boundary IN SELECT * FROM (VALUES
    (today - 90, today, 'rentals', 'area'), (today + 1, today, 'rentals', 'area'),
    (today, today + 1, 'rentals', 'area'), (NULL, today, 'rentals', 'area'),
    (today, NULL, 'rentals', 'area'), ('-infinity'::date, today, 'rentals', 'area'),
    (today, 'infinity'::date, 'rentals', 'area'), (today, today, 'market', 'area'),
    (today, today, NULL, 'area'), (today, today, 'rentals', NULL),
    (today, today, 'rentals', 'total'), (today, today, 'rentals', 'private')
  ) AS invalid_period(start_day, end_day, market, axis) LOOP
    BEGIN
      PERFORM public.get_admin_marketplace_demand(admin_id, boundary.start_day, boundary.end_day, boundary.market, boundary.axis);
      RAISE EXCEPTION 'Invalid report arguments accepted: %', boundary;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  report := public.get_admin_marketplace_demand(admin_id, today, today, 'services', 'area_category');
  IF report IS DISTINCT FROM '{"totals":{"matches":0,"no_matches":0,"unavailable":0},"rows":[],"daily":[]}'::jsonb THEN
    RAISE EXCEPTION 'An empty selected period did not return zero totals: %', report;
  END IF;
  passes := passes + 1;

  PERFORM public.record_marketplace_demand('services', 'juja', 'cleaning', 'under_5k', 'matches');
  PERFORM public.record_marketplace_demand('services', 'juja', 'cleaning', 'under_5k', 'matches');
  PERFORM public.record_marketplace_demand('services', 'juja', 'cleaning', '5k_to_15k', 'no_matches');
  PERFORM public.record_marketplace_demand('services', 'multiple', 'pets', 'any', 'no_matches');
  PERFORM public.record_marketplace_demand('services', 'narok-county', 'property-maintenance', '150k_plus', 'unavailable');
  PERFORM public.record_marketplace_demand('rentals', 'south-b', 'bedsitter', 'under_20k', 'matches');
  PERFORM public.record_marketplace_demand('rentals', 'ruiru', 'studio', '20k_to_40k', 'no_matches');
  PERFORM public.record_marketplace_demand('rentals', 'any', 'villa', '150k_plus', 'unavailable');

  FOR invalid_search IN SELECT * FROM (VALUES
    ('user', 'juja', 'cleaning', 'under_5k', 'matches'),
    ('services', 'PRIVATE-ROAD-123', 'cleaning', 'under_5k', 'matches'),
    ('services', 'juja:thika', 'cleaning', 'under_5k', 'matches'),
    ('services', 'juja', 'cleaning:plumbing', 'under_5k', 'matches'),
    ('services', 'juja', 'bedsitter', 'under_5k', 'matches'),
    ('rentals', 'juja', 'cleaning', 'under_5k', 'matches'),
    ('services', 'juja', 'cleaning', 'custom-123', 'matches'),
    ('rentals', 'juja', 'bedsitter', '2450-5670', 'matches'),
    ('services', 'juja', 'cleaning', 'under_5k', 'timeout'),
    ('services', 'juja', 'cleaning', 'under_5k', NULL),
    ('services', NULL, 'cleaning', 'under_5k', 'matches'),
    ('services', 'juja', NULL, 'under_5k', 'matches'),
    ('services', 'juja', 'cleaning', NULL, 'matches'),
    (NULL, 'juja', 'cleaning', 'under_5k', 'matches')
  ) AS invalid_search_input(market, area, category, budget, outcome) LOOP
    BEGIN
      PERFORM public.record_marketplace_demand(invalid_search.market, invalid_search.area,
        invalid_search.category, invalid_search.budget, invalid_search.outcome);
      RAISE EXCEPTION 'Rejected search wrote aggregate counts: %', invalid_search;
    EXCEPTION WHEN check_violation OR not_null_violation THEN NULL;
    END;
  END LOOP;
  RESET ROLE;
  IF (SELECT sum(search_count) FROM public.marketplace_demand_daily WHERE day = today) IS DISTINCT FROM 40::numeric
    OR EXISTS (SELECT 1 FROM public.marketplace_demand_daily WHERE day <> today)
    OR (SELECT count(DISTINCT axis) FROM public.marketplace_demand_daily WHERE market = 'services') IS DISTINCT FROM 5::bigint
    OR (SELECT sum(search_count) FROM public.marketplace_demand_daily WHERE market = 'services' AND axis = 'total') IS DISTINCT FROM 5::numeric THEN
    RAISE EXCEPTION 'Writers did not use Nairobi day or commit exactly five dimensions per legitimate search';
  END IF;
  passes := passes + 1;

  -- Seed consistent history for the oldest supported day and the day before it.
  INSERT INTO public.marketplace_demand_daily (day, market, axis, bucket, outcome, search_count)
  SELECT fixture.day, demand.market, demand.axis, demand.bucket, demand.outcome, fixture.total
  FROM public.marketplace_demand_daily AS demand
  CROSS JOIN (VALUES (today - 89, 4), (today - 90, 13)) AS fixture(day, total)
  WHERE demand.day = today AND demand.market = 'services' AND demand.outcome = 'matches';

  SET LOCAL ROLE service_role;
  FOREACH breakdown IN ARRAY ARRAY['area', 'category', 'budget', 'area_category'] LOOP
    report := public.get_admin_marketplace_demand(admin_id, today - 89, today, 'services', breakdown);
    SELECT jsonb_build_object('matches', sum((row->>'matches')::integer),
      'no_matches', sum((row->>'no_matches')::integer), 'unavailable', sum((row->>'unavailable')::integer))
    INTO bucket_sums FROM jsonb_array_elements(report->'rows') AS row;
    IF report->'totals' IS DISTINCT FROM expected_totals OR bucket_sums IS DISTINCT FROM expected_totals
      OR report->'daily' IS DISTINCT FROM jsonb_build_array(
        jsonb_build_object('day', today - 89, 'matches', 4, 'no_matches', 0, 'unavailable', 0),
        jsonb_build_object('day', today, 'matches', 2, 'no_matches', 2, 'unavailable', 1)
      ) THEN
      RAISE EXCEPTION 'Breakdown totals or sparse inclusive daily series disagree for %: %', breakdown, report;
    END IF;
  END LOOP;
  passes := passes + 1;

  IF report->'rows' IS DISTINCT FROM '[
    {"bucket":"juja:cleaning","matches":6,"no_matches":1,"unavailable":0},
    {"bucket":"multiple:pets","matches":0,"no_matches":1,"unavailable":0},
    {"bucket":"narok-county:property-maintenance","matches":0,"no_matches":0,"unavailable":1}
  ]'::jsonb OR report::text LIKE '%PRIVATE%' OR report::text LIKE '%' || admin_id::text || '%' THEN
    RAISE EXCEPTION 'The area/category series exposed unexpected fields or buckets: %', report;
  END IF;
  report := public.get_admin_marketplace_demand(admin_id, today, today, 'rentals', 'budget');
  IF report->'totals' IS DISTINCT FROM '{"matches":1,"no_matches":1,"unavailable":1}'::jsonb
    OR report->'rows' IS DISTINCT FROM '[
      {"bucket":"150k_plus","matches":0,"no_matches":0,"unavailable":1},
      {"bucket":"20k_to_40k","matches":0,"no_matches":1,"unavailable":0},
      {"bucket":"under_20k","matches":1,"no_matches":0,"unavailable":0}
    ]'::jsonb THEN
    RAISE EXCEPTION 'Rental native budget ranges or market isolation are wrong: %', report;
  END IF;
  passes := passes + 1;

  RAISE EXCEPTION 'MARKETPLACE_DEMAND_RESULT pass=% fail=0', passes;
END;
$test$;
