DO $$
DECLARE
  routine constant text := 'public.get_admin_platform_analytics(uuid,date,date)';
  start_day constant date := '2024-06-04';
  start_time constant timestamptz := '2024-06-03 21:00:00+00';
  cutoff constant timestamptz := '2024-06-06 21:00:00+00';
  eat_today constant date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  future_today constant timestamptz := statement_timestamp() + interval '1 microsecond';
  admin_user uuid := gen_random_uuid();
  customer_user uuid := gen_random_uuid();
  provider_user uuid := gen_random_uuid();
  unlisted_user uuid := gen_random_uuid();
  inactive_user uuid := gen_random_uuid();
  provider_record uuid;
  inactive_provider uuid;
  service_record uuid;
  type_record uuid;
  category_record uuid;
  payment_record uuid;
  chosen uuid;
  payment_booking uuid;
  legacy_booking uuid;
  separate_booking uuid;
  mismatch_booking uuid;
  other_method_booking uuid;
  duplicate_receipt_booking uuid;
  duplicate_original_booking uuid;
  sample record;
  period jsonb;
  pass integer := 0;
BEGIN
  IF has_function_privilege('anon', routine, 'EXECUTE') OR has_function_privilege('authenticated', routine, 'EXECUTE')
    OR NOT has_function_privilege('service_role', routine, 'EXECUTE') THEN
    RAISE EXCEPTION 'Direct audit analytics permissions differ from service-only contract';
  END IF;
  INSERT INTO auth.users (id, email) VALUES (admin_user, 'analytics-admin@test.invalid'),
    (customer_user, 'analytics-customer@test.invalid'), (provider_user, 'analytics-provider@test.invalid'),
    (unlisted_user, 'analytics-unlisted@test.invalid'), (inactive_user, 'analytics-inactive@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES (admin_user, 'analytics-admin@test.invalid'),
    (customer_user, 'analytics-customer@test.invalid'), (provider_user, 'analytics-provider@test.invalid'),
    (unlisted_user, 'analytics-unlisted@test.invalid'), (inactive_user, 'analytics-inactive@test.invalid');
  PERFORM public.grant_admin_role(admin_user, 'Admin platform analytics regression');

  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.get_admin_platform_analytics(admin_user, start_day, start_day);
    RAISE EXCEPTION 'Client read aggregate analytics using an admin ID';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.get_admin_platform_analytics(customer_user, start_day, start_day);
    RAISE EXCEPTION 'Service RPC accepted non-admin actor';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.revoke_admin_role(admin_user, 'Admin revocation regression');
  BEGIN
    PERFORM public.get_admin_platform_analytics(admin_user, start_day, start_day);
    RAISE EXCEPTION 'Service RPC accepted revoked admin actor';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.grant_admin_role(admin_user, 'Restore analytics regression admin');
  pass := pass + 1;

  BEGIN
    PERFORM public.get_admin_platform_analytics(admin_user, start_day, start_day + 366);
    RAISE EXCEPTION 'Unbounded analytics date range accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.get_admin_platform_analytics(admin_user, start_day, start_day - 1);
    RAISE EXCEPTION 'Reversed analytics date range accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.get_admin_platform_analytics(admin_user,
      (now() AT TIME ZONE 'Africa/Nairobi')::date + 1, (now() AT TIME ZONE 'Africa/Nairobi')::date + 1);
    RAISE EXCEPTION 'Future analytics date accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  pass := pass + 1;

  SELECT id, category_id, service_type_id INTO STRICT service_record, category_record, type_record
  FROM public.services WHERE slug = 'standard-house-cleaning';
  INSERT INTO public.service_providers (user_id, business_name, account_status, is_active, is_verified)
  VALUES (provider_user, 'Analytics test listed', 'active', true, false) RETURNING id INTO provider_record;
  INSERT INTO public.service_providers (user_id, business_name, account_status, is_active)
  VALUES (unlisted_user, 'Analytics test without listings', 'active', true);
  INSERT INTO public.service_providers (user_id, business_name, account_status, is_active)
  VALUES (inactive_user, 'Analytics test unavailable', 'active', false) RETURNING id INTO inactive_provider;
  INSERT INTO public.provider_services (provider_id, service_id, is_active, capacity_scope)
  VALUES (provider_record, service_record, true, 'per_service'), (inactive_provider, service_record, true, 'per_service');
  period := public.get_admin_platform_analytics(admin_user, start_day, start_day);
  IF period->'totals' IS DISTINCT FROM '{"requests":0,"completed":0,"currentActiveProviders":1,"settledPayments":0,"grossKes":0}'::jsonb
    OR period->'series' IS DISTINCT FROM '[{"start":"2024-06-04","end":"2024-06-04","requests":0,"completed":0,"settledPayments":0,"grossKes":0}]'::jsonb
    OR period->'categories' IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Empty window or point-in-time published provider count incorrect: %', period;
  END IF;
  pass := pass + 1;

  -- A future-dated source row must not enter the report for the current day.
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status,
    requested_at, completed_at)
  VALUES (customer_user, provider_record, service_record, type_record, 'standard', 'submitted', future_today, future_today);
  period := public.get_admin_platform_analytics(admin_user, eat_today, eat_today);
  IF (period->'totals'->>'requests')::integer <> 0 OR (period->'totals'->>'completed')::integer <> 0 THEN
    RAISE EXCEPTION 'Analytics counted a booking event scheduled after the current time: %', period;
  END IF;
  pass := pass + 1;

  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status,
    agreed_price, estimated_duration_minutes, pricing_snapshot, requested_at, completed_at)
  VALUES
    (customer_user, provider_record, service_record, type_record, 'standard', 'submitted', 1000, 60,
      '{"total":1000}', start_time, NULL),
    (customer_user, provider_record, service_record, type_record, 'standard', 'submitted', 1000, 60,
      '{"total":1000}', start_time - interval '1 microsecond', start_time),
    (customer_user, provider_record, service_record, type_record, 'standard', 'submitted', 1000, 60,
      '{"total":1000}', cutoff, cutoff),
    (customer_user, provider_record, service_record, type_record, 'standard', 'submitted', 1000, 60,
      '{"total":1000}', cutoff - interval '1 microsecond', cutoff - interval '1 microsecond');
  -- Fixture status updates below use IDs selected by exact synthetic event times.
  UPDATE public.bookings SET status = 'cancelled_customer', cancellation_reason = 'Synthetic cancellation'
  WHERE customer_id = customer_user AND requested_at = start_time;
  UPDATE public.service_providers SET is_verified = true WHERE id = provider_record;
  UPDATE public.bookings SET status = 'confirmed'
  WHERE customer_id = customer_user AND requested_at = cutoff - interval '1 microsecond';
  UPDATE public.bookings SET status = 'in_progress'
  WHERE customer_id = customer_user AND requested_at = cutoff - interval '1 microsecond';
  UPDATE public.bookings SET status = 'completed', actual_start = cutoff - interval '1 hour',
    actual_end = cutoff - interval '1 microsecond'
  WHERE customer_id = customer_user AND requested_at = cutoff - interval '1 microsecond';

  -- Make nearly all requests tied by count and span more than eight categories.
  -- A single blank legacy label belongs to the uncatalogued bucket.
  RESET ROLE;
  FOR sample IN SELECT DISTINCT ON (service.category_id) service.id, service.category_id, service.service_type_id, service_type.booking_flow
    FROM public.service_catalog_public AS service
    JOIN public.service_types AS service_type ON service_type.id = service.service_type_id
    WHERE service.category_id <> category_record AND service_type.booking_flow = 'standard'
    ORDER BY service.category_id, service.id LIMIT 9 LOOP
    INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status, requested_at)
    VALUES (customer_user, provider_record, sample.id, sample.service_type_id, sample.booking_flow, 'submitted', start_time + interval '2 hours');
    IF chosen IS NULL THEN chosen := sample.category_id; END IF;
  END LOOP;
  IF chosen IS NULL THEN RAISE EXCEPTION 'No category fixtures could be created'; END IF;
  UPDATE public.service_categories SET name = '' WHERE id = chosen;

  -- Historically credited payments without a booking claim are counted once at
  -- the original confirmed time. A claim overrides duplicate attempts as well.
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
  VALUES (customer_user, provider_record, service_record, type_record, 'standard', 'submitted') RETURNING id INTO payment_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
  VALUES (customer_user, provider_record, service_record, type_record, 'standard', 'submitted') RETURNING id INTO legacy_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
  VALUES (customer_user, provider_record, service_record, type_record, 'standard', 'submitted') RETURNING id INTO separate_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
  VALUES (customer_user, provider_record, service_record, type_record, 'standard', 'submitted') RETURNING id INTO mismatch_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
  VALUES (customer_user, provider_record, service_record, type_record, 'standard', 'submitted') RETURNING id INTO other_method_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
  VALUES (customer_user, provider_record, service_record, type_record, 'standard', 'submitted') RETURNING id INTO duplicate_receipt_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
  VALUES (customer_user, provider_record, service_record, type_record, 'standard', 'submitted') RETURNING id INTO duplicate_original_booking;

  INSERT INTO public.booking_payments (booking_id, payer_id, provider_id, amount, platform_fee, provider_amount, currency,
    status, confirmed_at, refunded_at, amount_mismatch, payment_method, settlement_verified_by)
  VALUES (payment_booking, customer_user, provider_record, 175.75, 25.75, 150, 'KES', 'refunded', start_time + interval '10 minutes',
    cutoff + interval '1 day', false, 'mpesa', 'manual_reconciliation') RETURNING id INTO payment_record;
  INSERT INTO public.provider_wallet_ledger (provider_id, entry_type, amount, balance_after, payment_id)
  VALUES (provider_record, 'credit_payment', 150, 150, payment_record);
  INSERT INTO public.booking_payment_settlement_claims (booking_id, payment_id) VALUES (payment_booking, payment_record);

  FOR sample IN SELECT * FROM (VALUES
    (payment_booking, 300::numeric, 'completed', 'KES', 'mpesa', start_time + interval '20 minutes', false, true, NULL),
    (legacy_booking, 100::numeric, 'completed', 'KES', 'mpesa', start_time - interval '1 microsecond', false, true, NULL),
    (legacy_booking, 100::numeric, 'completed', 'KES', 'mpesa', start_time + interval '30 minutes', false, true, NULL),
    (separate_booking, 250::numeric, 'pending', 'KES', 'mpesa', start_time + interval '40 minutes', false, false, NULL),
    (separate_booking, 350::numeric, 'failed', 'KES', 'mpesa', start_time + interval '50 minutes', false, false, NULL),
    (separate_booking, 450::numeric, 'completed', 'KES', 'mpesa', start_time + interval '60 minutes', false, false, NULL),
    (separate_booking, 550::numeric, 'completed', 'KES', 'mpesa', cutoff, false, true, NULL),
    (other_method_booking, 650::numeric, 'completed', 'KES', 'card', start_time + interval '1 minute', false, true, NULL),
    (mismatch_booking, 750::numeric, 'completed', 'KES', 'mpesa', start_time + interval '1 minute', true, true, NULL),
    (mismatch_booking, 125::numeric, 'completed', 'KES', 'mpesa', cutoff + interval '1 minute', false, true, NULL),
    (duplicate_original_booking, 50::numeric, 'completed', 'KES', 'mpesa', start_time - interval '1 minute', false, true, 'QA25AN1234'),
    (duplicate_receipt_booking, 50::numeric, 'completed', 'KES', 'mpesa', start_time + interval '1 minute', false, true, ' qa25an1234 ')
  ) AS fixture(booking_id, amount, status, currency, method, occurred_at, mismatch, credited, receipt) LOOP
    INSERT INTO public.booking_payments (booking_id, payer_id, provider_id, amount, platform_fee, provider_amount, currency,
      status, confirmed_at, amount_mismatch, payment_method, settlement_verified_by, mpesa_receipt_number)
    VALUES (sample.booking_id, customer_user, provider_record, sample.amount, 0, sample.amount, sample.currency,
      sample.status::public.payment_transaction_status, sample.occurred_at, sample.mismatch,
      sample.method::public.payment_method_type, 'authoritative_query', sample.receipt) RETURNING id INTO payment_record;
    IF sample.credited THEN
      INSERT INTO public.provider_wallet_ledger (provider_id, entry_type, amount, balance_after, payment_id)
      VALUES (provider_record, 'credit_payment', sample.amount, sample.amount, payment_record);
    END IF;
  END LOOP;

  SET LOCAL ROLE service_role;
  SET LOCAL TIME ZONE 'America/Los_Angeles';
  period := public.get_admin_platform_analytics(admin_user, start_day, start_day + 2);
  IF period->'totals' IS DISTINCT FROM '{"requests":11,"completed":2,"currentActiveProviders":1,"settledPayments":1,"grossKes":175.75}'::jsonb
    OR period->'statusMix' IS DISTINCT FROM '{"inProgress":9,"completed":1,"cancelled":1,"needsAttention":0}'::jsonb
    OR period->'series'->0 IS DISTINCT FROM '{"start":"2024-06-04","end":"2024-06-04","requests":10,"completed":1,"settledPayments":1,"grossKes":175.75}'::jsonb
    OR period->'series'->1 IS DISTINCT FROM '{"start":"2024-06-05","end":"2024-06-05","requests":0,"completed":0,"settledPayments":0,"grossKes":0}'::jsonb
    OR period->'series'->2 IS DISTINCT FROM '{"start":"2024-06-06","end":"2024-06-06","requests":1,"completed":1,"settledPayments":0,"grossKes":0}'::jsonb THEN
    RAISE EXCEPTION 'Requests, work completions, refund history, gross or EAT day bins are incorrect: %', period;
  END IF;
  pass := pass + 1;

  IF jsonb_array_length(period->'categories') <> 8 OR (period->>'otherCategoryRequests')::integer <> 1
    OR (period->>'unknownCategoryRequests')::integer <> 1
    OR period->'categories'->0->>'id' IS DISTINCT FROM category_record::text
    OR period::text LIKE '%analytics-%' OR period::text LIKE '%' || customer_user::text || '%'
    OR period::text LIKE '%' || provider_record::text || '%' THEN
    RAISE EXCEPTION 'Category breakdown lost requests or the projection exposed private information: %', period;
  END IF;
  pass := pass + 1;

  period := public.get_admin_platform_analytics(admin_user, start_day, start_day + 31);
  IF period->>'granularity' IS DISTINCT FROM 'week' OR jsonb_array_length(period->'series') <> 5
    OR period->'series'->0->>'start' <> '2024-06-04' OR period->'series'->0->>'end' <> '2024-06-10'
    OR period->'series'->4->>'start' <> '2024-07-02' OR period->'series'->4->>'end' <> '2024-07-05'
    OR (period->'totals'->>'grossKes')::numeric <> 850.75 OR (period->'totals'->>'settledPayments')::integer <> 3 THEN
    RAISE EXCEPTION 'Weekly edges or gross payment filtering incorrect: %', period;
  END IF;
  pass := pass + 1;

  PERFORM public.erase_account(provider_user, 'Admin analytics erasure fixture');
  period := public.get_admin_platform_analytics(admin_user, start_day, start_day + 2);
  IF period->'totals' IS DISTINCT FROM '{"requests":11,"completed":2,"currentActiveProviders":0,"settledPayments":1,"grossKes":175.75}'::jsonb THEN
    RAISE EXCEPTION 'Erasure removed retained anonymous financial aggregates or counted an erased listing: %', period;
  END IF;
  pass := pass + 1;

  RESET ROLE;
  RAISE EXCEPTION 'ADMIN_PLATFORM_ANALYTICS_RESULT pass=% fail=0', pass;
END;
$$;
