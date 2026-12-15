DO $test$
DECLARE
  routine constant text := 'public.get_landlord_marketplace_analytics(uuid,date,date,integer)';
  writer constant text := 'public.record_rental_marketplace_touch(uuid,text)';
  today constant date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  first_day constant date := '2025-06-01';
  first_at constant timestamptz := first_day::timestamp AT TIME ZONE 'Africa/Nairobi';
  future_at constant timestamptz := statement_timestamp() + interval '1 second';
  actor_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  applicant_id uuid := gen_random_uuid();
  staff_id uuid := gen_random_uuid();
  active_listing uuid := gen_random_uuid();
  legacy_listing uuid := gen_random_uuid();
  paused_listing uuid := gen_random_uuid();
  other_listing uuid := gen_random_uuid();
  active_building uuid := gen_random_uuid();
  other_building uuid := gen_random_uuid();
  occupied_unit uuid := gen_random_uuid();
  future_unit uuid := gen_random_uuid();
  other_unit uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  active_lease uuid := gen_random_uuid();
  future_lease uuid := gen_random_uuid();
  foreign_unit_lease uuid := gen_random_uuid();
  application_id uuid;
  role_name text;
  scenario record;
  report jsonb;
  report_second jsonb;
  zero_reach constant jsonb := '{"listing_view":0,"save_intent":0,"share_intent":0,"inquiry_form_open":0,"application_form_open":0}';
  passes integer := 0;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF has_table_privilege(role_name, 'public.rental_marketplace_touch_daily', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      OR has_function_privilege(role_name, routine, 'EXECUTE') IS DISTINCT FROM (role_name = 'service_role')
      OR has_function_privilege(role_name, writer, 'EXECUTE') IS DISTINCT FROM (role_name = 'service_role') THEN
      RAISE EXCEPTION 'Incorrect rental analytics grants for %', role_name;
    END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.rental_marketplace_touch_daily'::regclass)
    OR (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute
      WHERE attrelid = 'public.rental_marketplace_touch_daily'::regclass AND attnum > 0 AND NOT attisdropped)
      IS DISTINCT FROM ARRAY['listing_id', 'day', 'metric', 'touch_count'] THEN
    RAISE EXCEPTION 'Rental reach storage contains unexpected fields or lacks RLS';
  END IF;
  passes := passes + 1;

  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users (id, email) VALUES (actor_id, 'analytics-landlord@test.invalid'),
    (other_id, 'analytics-other@test.invalid'), (applicant_id, 'analytics-applicant@test.invalid'),
    (staff_id, 'analytics-staff@test.invalid');
  UPDATE auth.users SET phone = '254715550126', phone_confirmed_at = now() - interval '1 day'
  WHERE id = other_id;
  INSERT INTO public.profiles (id, email) VALUES (actor_id, 'analytics-landlord@test.invalid'),
    (other_id, 'analytics-other@test.invalid'), (applicant_id, 'analytics-applicant@test.invalid'),
    (staff_id, 'analytics-staff@test.invalid');
  INSERT INTO public.user_roles (user_id, role, is_active) VALUES
    (actor_id, 'landlord', true), (other_id, 'landlord', true), (staff_id, 'landlord', false);

  SET LOCAL ROLE service_role;
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  BEGIN
    PERFORM public.get_landlord_marketplace_analytics(staff_id, first_day, first_day);
    RAISE EXCEPTION 'An inactive landlord role accessed analytics';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.get_landlord_marketplace_analytics(applicant_id, first_day, first_day);
    RAISE EXCEPTION 'A renter accessed landlord analytics';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  FOR scenario IN SELECT * FROM (VALUES
    (first_day - 180, first_day, 1), (first_day + 1, first_day, 1), (today, today + 1, 1),
    (NULL, today, 1), (today, 'infinity'::date, 1), (first_day, first_day, 0),
    (first_day, first_day, NULL), (first_day, first_day, 1000001)
  ) AS invalid_report(from_day, to_day, page) LOOP
    BEGIN
      PERFORM public.get_landlord_marketplace_analytics(actor_id, scenario.from_day, scenario.to_day, scenario.page);
      RAISE EXCEPTION 'Invalid report window or listing page was accepted: %', scenario;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  report := public.get_landlord_marketplace_analytics(actor_id, first_day - 179, first_day);
  IF report->'daily' IS DISTINCT FROM '[]'::jsonb OR report->'listings' IS DISTINCT FROM '[]'::jsonb
    OR report->'portfolio'->'units' IS DISTINCT FROM '0'::jsonb
    OR report->'totals'->'decision_p50_seconds' IS DISTINCT FROM 'null'::jsonb
    OR report->'reach' IS DISTINCT FROM zero_reach OR report->'page' IS DISTINCT FROM '1'::jsonb THEN
    RAISE EXCEPTION 'A new landlord did not receive a valid empty report: %', report;
  END IF;
  RESET ROLE;
  passes := passes + 1;

  INSERT INTO public.buildings (id, landlord_id, name, building_type, address, area) VALUES
    (active_building, actor_id, 'Main building', 'apartment', 'Private location East', 'Nairobi'),
    (other_building, other_id, 'Other landlord building', 'apartment', 'Private location West', 'Nairobi');
  INSERT INTO public.property_staff (landlord_id, full_name, phone, email, staff_role, all_properties)
    VALUES (actor_id, 'Report fixture collaborator', '+254715550126', 'analytics-other@test.invalid', 'manager', true);
  INSERT INTO public.units (id, landlord_id, building_id, unit_number, unit_type, monthly_rent, status, currency) VALUES
    (occupied_unit, actor_id, active_building, '001', '1br', 10000, 'occupied', 'KES'),
    (future_unit, actor_id, active_building, '002', '1br', 10000, 'vacant', 'USD'),
    (gen_random_uuid(), actor_id, NULL, '003', '1br', 10000, 'maintenance', 'KES'),
    (other_unit, other_id, other_building, '001', '1br', 19000, 'occupied', 'KES');
  INSERT INTO public.tenants (id, created_by, full_name, phone) VALUES
    (tenant_id, actor_id, 'Private rental tenant', '+12025550123');
  INSERT INTO public.leases (id, landlord_id, unit_id, tenant_id, start_date, end_date, monthly_rent, status) VALUES
    (active_lease, actor_id, occupied_unit, tenant_id, first_day - 20, today + 30, 10000, 'active'),
    (future_lease, actor_id, future_unit, tenant_id, first_day, NULL, 10000, 'pending_signature'),
    (foreign_unit_lease, actor_id, other_unit, tenant_id, first_day - 20, today + 5, 30000, 'draft');
  INSERT INTO public.payments (lease_id, amount, payment_type, payment_date, payment_method, status, notes) VALUES
    (active_lease, 10000.25, 'rent', first_day, 'cash', 'confirmed', 'Private payment note'),
    (active_lease, 4321.12, 'rent', first_day + 1, 'mpesa', 'confirmed', NULL),
    (active_lease, 20000, 'rent', first_day - 1, 'cash', 'confirmed', NULL),
    (active_lease, 30000, 'rent', first_day, 'cash', 'pending', NULL),
    (active_lease, 40000, 'rent', first_day, 'cash', 'reversed', NULL),
    (active_lease, 50000, 'deposit', first_day, 'cash', 'confirmed', NULL),
    (active_lease, 60000, 'service_charge', first_day, 'cash', 'confirmed', NULL),
    (foreign_unit_lease, 70000, 'rent', first_day, 'cash', 'confirmed', NULL),
    (future_lease, 80000, 'rent', first_day, 'cash', 'confirmed', NULL);

  INSERT INTO public.listings (id, landlord_id, title, description, property_type, address, area, rent_amount, status, available_now, published_at) VALUES
    (active_listing, actor_id, 'First rental', 'Private listing detail', 'apartment', 'Private location East', 'Nairobi', 10000, 'active', false, first_at),
    (legacy_listing, actor_id, 'Legacy rental', 'Private listing detail', 'apartment', 'Private location East', 'Nairobi', 11200, 'active', true, NULL),
    (paused_listing, actor_id, 'Paused rental', 'Private listing detail', 'apartment', 'Private location East', 'Nairobi', 12600, 'paused', false, first_at),
    (other_listing, other_id, 'Different landlord rental', 'Private listing detail', 'house', 'Private location West', 'Nairobi', 30000, 'active', true, first_at);
  INSERT INTO public.listings (landlord_id, title, description, property_type, address, area, rent_amount, status)
    SELECT actor_id, 'Unpublished rental ' || fixture, 'Unpublished', 'apartment', 'Private location East', 'Nairobi', 10000, 'draft'
    FROM generate_series(1, 18) AS fixture;
  INSERT INTO public.inquiries (landlord_id, user_id, listing_id, name, phone, created_at) VALUES
    (actor_id, applicant_id, active_listing, 'Private renter name', '+12025550124', first_at),
    (actor_id, applicant_id, active_listing, 'Private renter name', '+12025550124', first_at - interval '1 microsecond'),
    (actor_id, applicant_id, active_listing, 'Private renter name', '+12025550124', future_at),
    (actor_id, applicant_id, active_listing, 'Legacy incorrect owner', '+12025550124', first_at),
    (other_id, applicant_id, other_listing, 'Different renter', '+12025550124', first_at);
  -- The row above is here to prove the figures still hold when an old inquiry
  -- names an owner its listing never had. Since
  -- 20261215000000_inquiry_attribution_integrity.sql a row like that can no
  -- longer be inserted, so it is made the way the real ones were: written
  -- first, pointed at the wrong owner afterwards.
  UPDATE public.inquiries SET landlord_id = other_id
   WHERE name = 'Legacy incorrect owner';
  INSERT INTO public.listing_inquiries (listing_id, user_id, name, phone, message, created_at) VALUES
    (active_listing, applicant_id, 'Private renter name', '+12025550124', 'Private legacy inquiry', first_at + interval '24 hours'),
    (legacy_listing, applicant_id, 'Private renter name', '+12025550124', 'Private legacy inquiry', first_at),
    (other_listing, applicant_id, 'Different renter', '+12025550124', 'Private legacy inquiry', first_at);
  FOR scenario IN SELECT * FROM (VALUES
    (active_listing, actor_id, 'approved', first_at, first_at + interval '90 seconds'),
    (legacy_listing, actor_id, 'rejected', first_at + interval '25 hours', first_at + interval '25 hours 300 seconds'),
    (other_listing, other_id, 'new', first_at, NULL)
  ) AS applications(listing, owner, status, created, decided) LOOP
    PERFORM set_config('request.jwt.claim.sub', applicant_id::text, true);
    INSERT INTO public.rental_applications (listing_id, full_name, phone) VALUES
      (scenario.listing, 'Private rental applicant', '+12025550124') RETURNING id INTO application_id;
    PERFORM set_config('request.jwt.claim.sub', '', true);
    UPDATE public.rental_applications SET status = scenario.status, decided_at = scenario.decided, created_at = scenario.created
    WHERE id = application_id AND landlord_id = scenario.owner;
    IF NOT FOUND THEN RAISE EXCEPTION 'The rental intake did not derive the listing owner'; END IF;
  END LOOP;
  INSERT INTO public.rental_marketplace_touch_daily (listing_id, day, metric, touch_count) VALUES
    (active_listing, first_day, 'listing_view', 11), (active_listing, first_day, 'inquiry_form_open', 3),
    (active_listing, first_day + 1, 'application_form_open', 4), (legacy_listing, first_day + 1, 'listing_view', 5),
    (paused_listing, first_day, 'save_intent', 1), (other_listing, first_day, 'listing_view', 100);

  SET LOCAL ROLE service_role;
  IF NOT public.record_rental_marketplace_touch(active_listing, 'listing_view')
    OR NOT public.record_rental_marketplace_touch(active_listing, 'listing_view')
    OR NOT public.record_rental_marketplace_touch(legacy_listing, 'save_intent')
    OR NOT public.record_rental_marketplace_touch(active_listing, 'share_intent')
    OR public.record_rental_marketplace_touch(paused_listing, 'listing_view')
    OR public.record_rental_marketplace_touch(gen_random_uuid(), 'listing_view') THEN
    RAISE EXCEPTION 'Active, upcoming, legacy or paused listing write rules are wrong';
  END IF;
  BEGIN
    PERFORM public.record_rental_marketplace_touch(active_listing, 'uid:private_data');
    RAISE EXCEPTION 'An unknown listing activity was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  report := public.get_landlord_marketplace_analytics(actor_id, today, today);
  IF report->'totals'->'inquiries' IS DISTINCT FROM '0'::jsonb
    OR report->'reach' IS DISTINCT FROM '{"listing_view":2,"save_intent":1,"share_intent":1,"inquiry_form_open":0,"application_form_open":0}'::jsonb
    OR report->'daily'->0->>'day' IS DISTINCT FROM today::text THEN
    RAISE EXCEPTION 'Future intake or Nairobi reach write counts are inaccurate: %', report;
  END IF;
  passes := passes + 1;

  report := public.get_landlord_marketplace_analytics(actor_id, first_day, first_day + 1);
  IF report->'totals' IS DISTINCT FROM '{
    "inquiries":3,"applications":2,"new":0,"reviewing":0,"shortlisted":0,"approved":1,"rejected":1,"withdrawn":0,
    "decision_samples":2,"decision_p50_seconds":90,"decision_p90_seconds":300,"rent_payments":2,"rent_received_kes":14321.37
  }'::jsonb OR report->'portfolio' IS DISTINCT FROM '{
    "buildings":1,"listings":21,"active_listings":2,"units":3,"occupied":1,"vacant":1,"other":1,"active_leases":2,"expiring_30_days":1
  }'::jsonb OR report->'reach' IS DISTINCT FROM '{
    "listing_view":16,"save_intent":1,"share_intent":0,"inquiry_form_open":3,"application_form_open":4
  }'::jsonb THEN
    RAISE EXCEPTION 'Rent, application, inquiry, portfolio or reach period totals are inaccurate: %', report;
  END IF;
  IF report->'daily' IS DISTINCT FROM jsonb_build_array(
      jsonb_build_object('day', first_day, 'inquiries', 2, 'applications', 1, 'rent_payments', 1, 'rent_received_kes', 10000.25,
        'reach', zero_reach || '{"listing_view":11,"save_intent":1,"inquiry_form_open":3}'::jsonb),
      jsonb_build_object('day', first_day + 1, 'inquiries', 1, 'applications', 1, 'rent_payments', 1, 'rent_received_kes', 4321.12,
        'reach', zero_reach || '{"listing_view":5,"application_form_open":4}'::jsonb)
    ) OR report->'listings'->0->>'id' IS DISTINCT FROM active_listing::text
    OR report->'listings'->0->'approved' IS DISTINCT FROM '1'::jsonb
    OR report->'listings'->0->'reach'->'application_form_open' IS DISTINCT FROM '4'::jsonb
    OR report->'listings'->1->>'id' IS DISTINCT FROM legacy_listing::text
    OR report->'listing_total' IS DISTINCT FROM '21'::jsonb OR jsonb_array_length(report->'listings') <> 20
    OR report::text ~ 'Private|@test.invalid' OR report::text LIKE '%' || other_listing::text || '%'
    OR report::text LIKE '%' || tenant_id::text || '%' OR report::text LIKE '%' || applicant_id::text || '%' THEN
    RAISE EXCEPTION 'Nairobi dates, listing rank, paging or public projection is inaccurate: %', report;
  END IF;
  report_second := public.get_landlord_marketplace_analytics(actor_id, first_day, first_day + 1, 2);
  IF jsonb_array_length(report_second->'listings') <> 1
    OR report_second->'page' IS DISTINCT FROM '2'::jsonb
    OR (report - 'listings' - 'page') IS DISTINCT FROM (report_second - 'listings' - 'page')
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(report->'listings') AS listing
      WHERE listing->>'id' = report_second->'listings'->0->>'id') THEN
    RAISE EXCEPTION 'The second listing page repeated rows or changed portfolio totals: %', report_second;
  END IF;
  report_second := public.get_landlord_marketplace_analytics(actor_id, first_day, first_day + 1, 3);
  IF report_second->'listings' IS DISTINCT FROM '[]'::jsonb OR report_second->'listing_total' IS DISTINCT FROM '21'::jsonb THEN
    RAISE EXCEPTION 'Out of range listing page must be empty: %', report_second;
  END IF;
  report := public.get_landlord_marketplace_analytics(other_id, first_day, first_day + 1);
  IF report->'totals'->'inquiries' IS DISTINCT FROM '2'::jsonb OR report->'totals'->'applications' IS DISTINCT FROM '1'::jsonb
    OR report->'totals'->'rent_payments' IS DISTINCT FROM '0'::jsonb OR report->'reach'->'listing_view' IS DISTINCT FROM '100'::jsonb
    OR report->'listings'->0->>'id' IS DISTINCT FROM other_listing::text THEN
    RAISE EXCEPTION 'Another landlord did not receive their own distinct analytics: %', report;
  END IF;
  passes := passes + 1;

  RAISE EXCEPTION 'LANDLORD_MARKETPLACE_ANALYTICS_RESULT pass=% fail=0', passes;
END;
$test$;
