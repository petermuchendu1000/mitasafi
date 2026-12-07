DO $test$
DECLARE
  routine constant text := 'public.get_provider_marketplace_analytics(uuid,date,date)';
  touch_routine constant text := 'public.record_provider_marketplace_touch(uuid,text)';
  first_day constant date := '2025-06-01';
  first_at constant timestamptz := first_day::timestamp AT TIME ZONE 'Africa/Nairobi';
  next_at constant timestamptz := first_at + interval '1 day';
  today constant date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  future_at constant timestamptz := statement_timestamp() + interval '1 microsecond';
  owner_id uuid := gen_random_uuid();
  other_owner_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  empty_owner_id uuid := gen_random_uuid();
  provider_id uuid;
  other_provider_id uuid;
  empty_provider_id uuid;
  service_id uuid;
  service_type_id uuid;
  booking_ids uuid[] := ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 8));
  payment_id uuid;
  fixture record;
  role_name text;
  report jsonb;
  passes integer := 0;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF has_table_privilege(role_name, 'public.provider_marketplace_touch_daily', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      OR has_function_privilege(role_name, routine, 'EXECUTE') IS DISTINCT FROM (role_name = 'service_role')
      OR has_function_privilege(role_name, touch_routine, 'EXECUTE') IS DISTINCT FROM (role_name = 'service_role') THEN
      RAISE EXCEPTION 'Incorrect provider analytics privileges for %', role_name;
    END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.provider_marketplace_touch_daily'::regclass)
    OR (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute
      WHERE attrelid = 'public.provider_marketplace_touch_daily'::regclass AND attnum > 0 AND NOT attisdropped)
      IS DISTINCT FROM ARRAY['provider_id', 'day', 'metric', 'touch_count'] THEN
    RAISE EXCEPTION 'Provider reach must have RLS and no visitor data';
  END IF;
  passes := passes + 1;

  INSERT INTO auth.users (id, email) VALUES (owner_id, 'provider-report-owner@test.invalid'),
    (other_owner_id, 'provider-report-other@test.invalid'), (customer_id, 'provider-report-customer@test.invalid'),
    (empty_owner_id, 'provider-report-empty@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES (owner_id, 'provider-report-owner@test.invalid'),
    (other_owner_id, 'provider-report-other@test.invalid'), (customer_id, 'provider-report-customer@test.invalid'),
    (empty_owner_id, 'provider-report-empty@test.invalid');
  INSERT INTO public.user_roles (user_id, role, is_active) VALUES
    (owner_id, 'service_provider', true), (other_owner_id, 'service_provider', true), (empty_owner_id, 'service_provider', true);
  INSERT INTO public.service_providers (user_id, business_name, is_active, account_status, phone)
    VALUES (owner_id, 'Synthetic report provider', true, 'active', '+12025550123') RETURNING id INTO provider_id;
  INSERT INTO public.service_providers (user_id, business_name, is_active, account_status)
    VALUES (other_owner_id, 'Synthetic other report provider', true, 'active') RETURNING id INTO other_provider_id;
  INSERT INTO public.service_providers (user_id, business_name, is_active, account_status)
    VALUES (empty_owner_id, 'Synthetic empty report provider', false, 'deactivated') RETURNING id INTO empty_provider_id;
  SELECT service.id, service.service_type_id INTO STRICT service_id, service_type_id FROM public.services AS service
  WHERE service.slug = 'standard-house-cleaning';
  INSERT INTO public.provider_services (provider_id, service_id, is_active, capacity_scope)
    VALUES (provider_id, service_id, true, 'per_service'), (other_provider_id, service_id, false, 'per_service');

  SET LOCAL ROLE service_role;
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  BEGIN
    PERFORM public.get_provider_marketplace_analytics(customer_id, first_day, first_day);
    RAISE EXCEPTION 'A customer accessed provider analytics';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.get_provider_marketplace_analytics(provider_id, first_day, first_day);
    RAISE EXCEPTION 'A provider row ID was accepted as an account actor';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  UPDATE public.user_roles SET is_active = false WHERE user_id = empty_owner_id AND role = 'service_provider';
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.get_provider_marketplace_analytics(empty_owner_id, first_day, first_day);
    RAISE EXCEPTION 'Inactive provider role accessed analytics';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  UPDATE public.user_roles SET is_active = true WHERE user_id = empty_owner_id AND role = 'service_provider';
  SET LOCAL ROLE service_role;
  FOR fixture IN SELECT * FROM (VALUES
    (first_day - 180, first_day), (first_day + 1, first_day), (today, today + 1),
    (NULL, today), ('-infinity'::date, today), (today, 'infinity'::date)
  ) AS invalid_window(from_day, to_day) LOOP
    BEGIN
      PERFORM public.get_provider_marketplace_analytics(owner_id, fixture.from_day, fixture.to_day);
      RAISE EXCEPTION 'Invalid provider report date window accepted: %', fixture;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  report := public.get_provider_marketplace_analytics(empty_owner_id, first_day - 179, first_day);
  IF report->'daily' IS DISTINCT FROM '[]'::jsonb OR report->'services' IS DISTINCT FROM '[]'::jsonb
    OR report->'social' IS DISTINCT FROM '[]'::jsonb OR report->'totals'->'requests' IS DISTINCT FROM '0'::jsonb
    OR report->'totals'->'response_p50_seconds' IS DISTINCT FROM 'null'::jsonb OR report->'reviews'->'average' IS DISTINCT FROM 'null'::jsonb
    OR report->'reach' IS DISTINCT FROM '{"profile_view":0,"service_view":0,"request_form_open":0,"call_intent":0,"whatsapp_intent":0}'::jsonb THEN
    RAISE EXCEPTION 'A provider with a paused public profile must receive a legitimate empty report: %', report;
  END IF;
  passes := passes + 1;

  IF NOT public.record_provider_marketplace_touch(provider_id, 'profile_view')
    OR NOT public.record_provider_marketplace_touch(provider_id, 'profile_view')
    OR NOT public.record_provider_marketplace_touch(provider_id, 'service_view')
    OR NOT public.record_provider_marketplace_touch(provider_id, 'request_form_open')
    OR NOT public.record_provider_marketplace_touch(provider_id, 'call_intent')
    OR NOT public.record_provider_marketplace_touch(provider_id, 'whatsapp_intent')
    OR NOT public.record_provider_marketplace_touch(other_provider_id, 'profile_view')
    OR public.record_provider_marketplace_touch(other_provider_id, 'service_view')
    OR public.record_provider_marketplace_touch(other_provider_id, 'request_form_open')
    OR public.record_provider_marketplace_touch(other_provider_id, 'call_intent')
    OR public.record_provider_marketplace_touch(other_provider_id, 'whatsapp_intent')
    OR public.record_provider_marketplace_touch(empty_provider_id, 'profile_view')
    OR public.record_provider_marketplace_touch(gen_random_uuid(), 'profile_view') THEN
    RAISE EXCEPTION 'Provider touch availability or public service/contact gate is wrong';
  END IF;
  BEGIN
    PERFORM public.record_provider_marketplace_touch(provider_id, 'visitor:secret');
    RAISE EXCEPTION 'Unapproved touch metric was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  RESET ROLE;
  IF (SELECT sum(touch_count) FROM public.provider_marketplace_touch_daily AS touch WHERE touch.day = today) IS DISTINCT FROM 7::numeric
    OR EXISTS (SELECT 1 FROM public.provider_marketplace_touch_daily AS touch WHERE touch.day <> today) THEN
    RAISE EXCEPTION 'Touch increments were lost, double-counted, or assigned to the wrong day';
  END IF;
  passes := passes + 1;

  -- Synthetic source records span the cohort edges and plausible legacy inconsistencies.
  ALTER TABLE public.bookings DISABLE TRIGGER USER;
  FOR fixture IN SELECT * FROM (VALUES
    (1, true,  'completed', first_at, first_at + interval '120 seconds', next_at + interval '1 hour'),
    (2, true,  'submitted', first_at + interval '1 hour', NULL, NULL),
    (3, true,  'submitted', first_at + interval '2 hours', NULL, NULL),
    (4, true,  'disputed',  next_at, NULL, next_at + interval '3 days'),
    (5, true,  'completed', first_at - interval '1 microsecond', NULL, first_at),
    (6, false, 'completed', first_at, first_at + interval '10 seconds', first_at + interval '1 hour'),
    (7, true,  'draft',     first_at, first_at, first_at),
    (8, true,  'submitted', future_at, NULL, future_at)
  ) AS work(n, is_owner, status, requested, responded, completed) LOOP
    INSERT INTO public.bookings (id, customer_id, provider_id, service_id, service_type_id, booking_flow_type,
      status, estimated_duration_minutes, pricing_snapshot, agreed_price, scheduled_start, requested_at,
      provider_responded_at, actual_start, actual_end, completed_at, customer_notes)
    VALUES (booking_ids[fixture.n], customer_id, CASE WHEN fixture.is_owner THEN provider_id ELSE other_provider_id END,
      service_id, service_type_id, 'standard', fixture.status::public.booking_status, 60, '{"total":1000}', 1000,
      first_at, fixture.requested, fixture.responded, fixture.completed - interval '1 minute', fixture.completed,
      fixture.completed, 'Private provider analytics request');
  END LOOP;
  ALTER TABLE public.bookings ENABLE TRIGGER USER;
  INSERT INTO public.booking_quotes (booking_id, provider_id, quoted_price, status, sent_at, viewed_at)
  VALUES (booking_ids[2], provider_id, 1000, 'sent', first_at + interval '1 hour 20 seconds', NULL),
    (booking_ids[3], provider_id, 1000, 'viewed', first_at + interval '2 hours 20 seconds', first_at + interval '2 hours 30 seconds');
  INSERT INTO public.booking_status_history (booking_id, changed_by, changed_by_role, from_status, to_status, created_at)
    VALUES (booking_ids[4], owner_id, 'provider', 'quote_pending', 'quote_sent', next_at + interval '240 seconds');

  ALTER TABLE public.booking_payments DISABLE TRIGGER guard_booking_and_payout_receipt;
  FOR fixture IN SELECT * FROM (VALUES
    (1, true, 'refunded', first_at + interval '4 days', 1000, 100, false, true, true, 'OWNCLAIM'),
    (1, true, 'completed', first_at + interval '1 hour', 2000, 200, false, true, false, NULL),
    (2, true, 'completed', first_at + interval '3 hours', 3000, 300, false, true, false, ' DUPLICATEX '),
    (3, true, 'completed', first_at + interval '3 hours', 4000, 400, true, true, false, NULL),
    (4, true, 'completed', next_at + interval '1 hour', 6000, 600, false, false, false, NULL),
    (5, true, 'completed', first_at, 1755, 155, false, true, false, NULL),
    (6, false, 'completed', first_at + interval '2 hours', 5000, 500, false, true, false, 'DUPLICATEX')
  ) AS charge(n, is_owner, status, paid_at, amount, fee, mismatch, credited, claimed, receipt) LOOP
    INSERT INTO public.booking_payments (booking_id, payer_id, provider_id, amount, platform_fee, provider_amount,
      currency, status, confirmed_at, refunded_at, amount_mismatch, payment_method, settlement_verified_by, mpesa_receipt_number)
    VALUES (booking_ids[fixture.n], customer_id, CASE WHEN fixture.is_owner THEN provider_id ELSE other_provider_id END,
      fixture.amount, fixture.fee, fixture.amount - fixture.fee, 'KES', fixture.status::public.payment_transaction_status,
      fixture.paid_at, CASE WHEN fixture.status = 'refunded' THEN fixture.paid_at + interval '2 days' END,
      fixture.mismatch, 'mpesa', 'authoritative_query', fixture.receipt) RETURNING id INTO payment_id;
    IF fixture.credited THEN
      INSERT INTO public.provider_wallet_ledger (provider_id, entry_type, amount, balance_after, payment_id)
      VALUES (CASE WHEN fixture.is_owner THEN provider_id ELSE other_provider_id END, 'credit_payment',
        fixture.amount - fixture.fee, fixture.amount - fixture.fee, payment_id);
    END IF;
    IF fixture.claimed THEN
      INSERT INTO public.booking_payment_settlement_claims (booking_id, payment_id) VALUES (booking_ids[fixture.n], payment_id);
    END IF;
  END LOOP;
  ALTER TABLE public.booking_payments ENABLE TRIGGER guard_booking_and_payout_receipt;

  INSERT INTO public.provider_payouts (provider_id, amount, currency, status, requested_at, processed_at) VALUES
    (provider_id, 700, 'KES', 'completed', first_at - interval '1 day', first_at),
    (provider_id, 800, 'KES', 'failed', first_at - interval '1 day', first_at),
    (provider_id, 900, 'KES', 'completed', next_at, first_at),
    (other_provider_id, 1200, 'KES', 'completed', first_at - interval '1 day', first_at);
  INSERT INTO public.reviews (booking_id, reviewer_id, provider_id, service_id, rating, quality_rating,
    communication_rating, is_hidden, created_at, review_text) VALUES
    (booking_ids[1], customer_id, provider_id, service_id, '5', '4', '5', false, first_at, 'Private review commentary'),
    (booking_ids[2], customer_id, provider_id, service_id, '1', '1', NULL, true, first_at, 'Hidden review commentary'),
    (booking_ids[5], customer_id, provider_id, service_id, '3', NULL, '4', false, next_at, NULL),
    (booking_ids[6], customer_id, other_provider_id, service_id, '1', '1', NULL, false, first_at, NULL);
  INSERT INTO public.social_link_clicks (provider_id, platform, destination_url, clicked_at) VALUES
    (provider_id, 'website', 'https://example.invalid/private', first_at),
    (provider_id, 'instagram', 'https://example.invalid/private', next_at),
    (provider_id, 'unexpected-platform', 'https://example.invalid/private', next_at),
    (other_provider_id, 'website', 'https://example.invalid/other', first_at);
  INSERT INTO public.provider_marketplace_touch_daily (provider_id, day, metric, touch_count) VALUES
    (provider_id, first_day, 'profile_view', 19), (provider_id, first_day, 'call_intent', 3),
    (provider_id, first_day + 1, 'service_view', 9), (provider_id, first_day + 1, 'request_form_open', 8),
    (other_provider_id, first_day, 'profile_view', 30);

  SET LOCAL ROLE service_role;
  report := public.get_provider_marketplace_analytics(owner_id, first_day, first_day + 1);
  IF report->'totals' IS DISTINCT FROM '{
    "requests":4,"responded":3,"response_samples":2,"response_p50_seconds":120,"response_p90_seconds":240,
    "cohort_completed":2,"cohort_current_completed":1,"cohort_open":2,"cohort_attention":1,"cohort_cancelled":0,
    "completed_jobs":2,"settled_payments":1,"gross_kes":1755,"platform_fees_kes":155,"provider_credit_kes":1600,
    "completed_payouts":1,"paid_out_kes":700,"social_clicks":2
  }'::jsonb THEN
    RAISE EXCEPTION 'Incorrect provider request, completion, settlement or payout totals: %', report->'totals';
  END IF;
  IF report->'reach' IS DISTINCT FROM '{"profile_view":19,"service_view":9,"request_form_open":8,"call_intent":3,"whatsapp_intent":0}'::jsonb
    OR report->'daily'->0->'reach' IS DISTINCT FROM '{"profile_view":19,"service_view":0,"request_form_open":0,"call_intent":3,"whatsapp_intent":0}'::jsonb
    OR report->'daily'->1->'reach' IS DISTINCT FROM '{"profile_view":0,"service_view":9,"request_form_open":8,"call_intent":0,"whatsapp_intent":0}'::jsonb
    OR report->'daily'->0->>'day' IS DISTINCT FROM first_day::text OR report->'daily'->0->'requests' IS DISTINCT FROM '3'::jsonb
    OR report->'daily'->1->'completed_jobs' IS DISTINCT FROM '1'::jsonb OR jsonb_array_length(report->'daily') <> 2
    OR report->'services'->0->>'service_id' IS DISTINCT FROM service_id::text
    OR report->'services'->0->'cohort_completed' IS DISTINCT FROM '2'::jsonb
    OR report->'reviews'->'count' IS DISTINCT FROM '2'::jsonb OR report->'reviews'->'average' IS DISTINCT FROM '4'::jsonb
    OR report->'reviews'->'dimensions' IS DISTINCT FROM '[{"dimension":"communication","count":2,"average":4.5},{"dimension":"quality","count":1,"average":4}]'::jsonb
    OR report->'social' IS DISTINCT FROM '[{"platform":"instagram","count":1},{"platform":"website","count":1}]'::jsonb
    OR report::text ~ 'Private|example.invalid|@test.invalid' OR report::text LIKE '%' || provider_id::text || '%'
    OR report::text LIKE '%' || other_provider_id::text || '%' OR report::text LIKE '%' || customer_id::text || '%' THEN
    RAISE EXCEPTION 'Incorrect daily, reach, service, reviews, social or aggregate projection: %', report;
  END IF;
  passes := passes + 1;

  report := public.get_provider_marketplace_analytics(owner_id, first_day, first_day + 6);
  IF report->'totals'->'settled_payments' IS DISTINCT FROM '2'::jsonb
    OR report->'totals'->'gross_kes' IS DISTINCT FROM '2755'::jsonb THEN
    RAISE EXCEPTION 'Canonical refunded capture or date anchor is incorrect: %', report;
  END IF;
  report := public.get_provider_marketplace_analytics(other_owner_id, first_day, first_day + 1);
  IF report->'totals'->'requests' IS DISTINCT FROM '1'::jsonb OR report->'totals'->'gross_kes' IS DISTINCT FROM '5000'::jsonb
    OR report->'reach'->'profile_view' IS DISTINCT FROM '30'::jsonb OR report->'reviews'->'average' IS DISTINCT FROM '1'::jsonb THEN
    RAISE EXCEPTION 'Another provider did not receive its distinct report: %', report;
  END IF;
  report := public.get_provider_marketplace_analytics(owner_id, today, today);
  IF report->'totals'->'requests' IS DISTINCT FROM '0'::jsonb OR report->'totals'->'completed_jobs' IS DISTINCT FROM '0'::jsonb
    OR report->'reach'->'profile_view' IS DISTINCT FROM '2'::jsonb THEN
    RAISE EXCEPTION 'Future business records leaked or current reach disappeared: %', report;
  END IF;
  passes := passes + 1;

  RAISE EXCEPTION 'PROVIDER_MARKETPLACE_ANALYTICS_RESULT pass=% fail=0', passes;
END;
$test$;
