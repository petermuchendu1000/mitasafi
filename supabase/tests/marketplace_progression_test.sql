DO $test$
DECLARE
  routine constant text := 'public.get_admin_marketplace_progression(uuid,date,date)';
  first_day constant date := '2025-06-01';
  first_at constant timestamptz := first_day::timestamp AT TIME ZONE 'Africa/Nairobi';
  second_at constant timestamptz := first_at + interval '24 hours';
  future_at constant timestamptz := statement_timestamp() + interval '1 second';
  today constant date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  admin_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  provider_user_id uuid := gen_random_uuid();
  provider_id uuid;
  service_id uuid;
  service_type_id uuid;
  booking_ids uuid[] := ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 12));
  payment_id uuid;
  listing_id uuid;
  application_id uuid;
  bad_window record;
  fixture record;
  report jsonb;
  passes integer := 0;
BEGIN
  IF has_function_privilege('anon', routine, 'EXECUTE') OR has_function_privilege('authenticated', routine, 'EXECUTE')
    OR NOT has_function_privilege('service_role', routine, 'EXECUTE') THEN
    RAISE EXCEPTION 'Progression report must be service-only';
  END IF;
  INSERT INTO auth.users (id, email) VALUES (admin_id, 'progression-admin@test.invalid'),
    (customer_id, 'progression-customer@test.invalid'), (provider_user_id, 'progression-provider@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES (admin_id, 'progression-admin@test.invalid'),
    (customer_id, 'progression-customer@test.invalid'), (provider_user_id, 'progression-provider@test.invalid');
  PERFORM public.grant_admin_role(admin_id, 'Marketplace progression regression admin');
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.get_admin_marketplace_progression(customer_id, first_day, first_day);
    RAISE EXCEPTION 'Non-admin read progression report';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.revoke_admin_role(admin_id, 'Marketplace progression revocation regression');
  BEGIN
    PERFORM public.get_admin_marketplace_progression(admin_id, first_day, first_day);
    RAISE EXCEPTION 'Revoked admin read progression report';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.grant_admin_role(admin_id, 'Marketplace progression restore regression admin');
  passes := passes + 1;

  FOR bad_window IN SELECT * FROM (VALUES
    (first_day - 90, first_day), (first_day + 1, first_day), (today, today + 1),
    (NULL, today), (today, NULL), ('-infinity'::date, today), (today, 'infinity'::date)
  ) AS rejected(from_day, to_day) LOOP
    BEGIN
      PERFORM public.get_admin_marketplace_progression(admin_id, bad_window.from_day, bad_window.to_day);
      RAISE EXCEPTION 'Invalid time window accepted: %', bad_window;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  report := public.get_admin_marketplace_progression(admin_id, first_day - 89, first_day);
  IF report->'daily' IS DISTINCT FROM '[]'::jsonb
    OR report->'services'->'requested' IS DISTINCT FROM '0'::jsonb
    OR report->'services'->'response_p50_seconds' IS DISTINCT FROM 'null'::jsonb
    OR report->'rentals'->'applied' IS DISTINCT FROM '0'::jsonb
    OR report->'rentals'->'decision_p90_seconds' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Empty report or 90-day boundary is incorrect: %', report;
  END IF;
  RESET ROLE;
  passes := passes + 1;

  INSERT INTO public.service_providers (user_id, business_name, account_status, is_active, is_verified)
  VALUES (provider_user_id, 'Private progression provider', 'active', true, true) RETURNING id INTO provider_id;
  SELECT service.id, service.service_type_id INTO STRICT service_id, service_type_id
  FROM public.services AS service WHERE service.slug = 'standard-house-cleaning';

  -- Load committed and malformed legacy states without running today’s booking
  -- lifecycle. Constraints and foreign keys remain active and fixtures roll back.
  ALTER TABLE public.bookings DISABLE TRIGGER USER;
  FOR fixture IN SELECT * FROM (VALUES
    (1, 'completed', first_at, first_at + interval '10 seconds', NULL, first_at + interval '3 days', first_at + interval '4 days'),
    (2, 'submitted', first_at + interval '1 hour', NULL, first_at - interval '2 hours', 'infinity'::timestamptz, future_at),
    (3, 'cancelled_provider', second_at + interval '3 hours', first_at, second_at + interval '3 hours 300 seconds', NULL, NULL),
    (4, 'requires_followup', second_at + interval '12 hours', NULL, NULL, first_at + interval '4 days', first_at),
    (5, 'submitted', second_at + interval '11 hours', NULL, NULL, NULL, NULL),
    (6, 'scheduled', second_at + interval '10 hours', NULL, second_at + interval '10 hours 240 seconds', NULL, NULL),
    (7, 'submitted', second_at + interval '9 hours', NULL, NULL, NULL, NULL),
    (8, 'submitted', second_at + interval '8 hours', NULL, NULL, NULL, NULL),
    (9, 'submitted', second_at + interval '7 hours', NULL, NULL, NULL, NULL),
    (10, 'draft', first_at + interval '1 hour', NULL, NULL, NULL, NULL),
    (11, 'submitted', first_at - interval '1 microsecond', NULL, NULL, NULL, first_at),
    (12, 'submitted', future_at, NULL, NULL, NULL, NULL)
  ) AS bookings(n, status, requested, opened, responded, started, completed) LOOP
    INSERT INTO public.bookings (id, customer_id, provider_id, service_id, service_type_id, booking_flow_type,
      status, estimated_duration_minutes, pricing_snapshot, agreed_price, quoted_price, scheduled_start,
      requested_at, provider_viewed_at, provider_responded_at, actual_start, completed_at, customer_notes)
    VALUES (booking_ids[fixture.n], customer_id, provider_id, service_id, service_type_id, 'standard',
      fixture.status::public.booking_status, 60, '{"total":1000}', 1000, 1000, first_at + interval '3 days',
      fixture.requested, fixture.opened, fixture.responded, fixture.started, fixture.completed, 'Private progression request');
  END LOOP;
  ALTER TABLE public.bookings ENABLE TRIGGER USER;

  INSERT INTO public.booking_quotes (booking_id, provider_id, quoted_price, status, sent_at, viewed_at, responded_at, description)
  VALUES (booking_ids[1], provider_id, 1000, 'accepted', first_at + interval '60 seconds', NULL, first_at + interval '90 seconds', 'Private progression quote'),
    (booking_ids[2], provider_id, 1000, 'accepted', 'infinity', NULL, 'infinity', NULL),
    (booking_ids[4], provider_id, 1000, 'sent', second_at + interval '12 hours 90 seconds', NULL, NULL, NULL),
    (booking_ids[5], provider_id, 1000, 'sent', second_at + interval '11 hours 45 seconds', NULL, NULL, NULL),
    (booking_ids[7], provider_id, 1000, 'viewed', second_at + interval '9 hours 30 seconds', second_at + interval '9 hours 50 seconds', NULL, NULL),
    (booking_ids[8], provider_id, 1000, 'accepted', second_at + interval '8 hours 45 seconds', second_at + interval '8 hours 44 seconds', second_at + interval '8 hours 44 seconds', NULL);
  INSERT INTO public.booking_status_history (booking_id, changed_by, changed_by_role, from_status, to_status, created_at)
  VALUES (booking_ids[3], provider_user_id, 'provider', 'submitted', 'cancelled_provider', second_at + interval '3 hours 180 seconds'),
    (booking_ids[4], customer_id, 'customer', 'quote_sent', 'quote_accepted', second_at + interval '12 hours 150 seconds'),
    (booking_ids[4], provider_user_id, 'provider', 'quote_pending', 'quote_sent', second_at + interval '12 hours 120 seconds'),
    (booking_ids[4], customer_id, 'customer', 'quote_sent', 'quote_accepted', second_at + interval '11 hours'),
    (booking_ids[2], provider_user_id, 'provider', 'quote_pending', 'quote_sent', future_at);

  -- Reproduce old credited retries and normalized receipt collisions, which
  -- today’s trigger blocks on write. They must still be deduplicated on read.
  ALTER TABLE public.booking_payments DISABLE TRIGGER guard_booking_and_payout_receipt;
  FOR fixture IN SELECT * FROM (VALUES
    (1, 1000::numeric, 'refunded', first_at + interval '4 days', false, true, true, 'PROGRESSIONCLAIM'),
    (1, 1000::numeric, 'completed', first_at - interval '1 minute', false, true, false, NULL),
    (5, 1000::numeric, 'completed', second_at + interval '12 hours', false, true, false, NULL),
    (5, 1000::numeric, 'completed', second_at + interval '20 hours', false, true, false, NULL),
    (6, 1000::numeric, 'completed', second_at + interval '14 hours', false, false, false, NULL),
    (7, 1000::numeric, 'completed', second_at + interval '15 hours', false, true, false, ' progressionduplicate '),
    (8, 1000::numeric, 'completed', second_at + interval '16 hours', true, true, false, NULL),
    (9, 1000::numeric, 'completed', future_at, false, true, false, NULL),
    (11, 1000::numeric, 'completed', first_at, false, true, false, 'PROGRESSIONDUPLICATE')
  ) AS charge(n, amount, status, confirmed, mismatch, credited, claimed, receipt) LOOP
    INSERT INTO public.booking_payments (booking_id, payer_id, provider_id, amount, platform_fee, provider_amount,
      currency, status, confirmed_at, refunded_at, amount_mismatch, payment_method, settlement_verified_by, mpesa_receipt_number)
    VALUES (booking_ids[fixture.n], customer_id, provider_id, fixture.amount, 0, fixture.amount, 'KES',
      fixture.status::public.payment_transaction_status, fixture.confirmed,
      CASE WHEN fixture.status = 'refunded' THEN fixture.confirmed + interval '1 day' END,
      fixture.mismatch, 'mpesa', 'authoritative_query', fixture.receipt) RETURNING id INTO payment_id;
    IF fixture.credited THEN
      INSERT INTO public.provider_wallet_ledger (provider_id, entry_type, amount, balance_after, payment_id)
      VALUES (provider_id, 'credit_payment', fixture.amount, fixture.amount, payment_id);
    END IF;
    IF fixture.claimed THEN
      INSERT INTO public.booking_payment_settlement_claims (booking_id, payment_id) VALUES (booking_ids[fixture.n], payment_id);
    END IF;
  END LOOP;
  ALTER TABLE public.booking_payments ENABLE TRIGGER guard_booking_and_payout_receipt;

  FOR fixture IN SELECT * FROM (VALUES
    ('new', first_at, NULL),
    ('approved', first_at, first_at + interval '150 seconds'),
    ('withdrawn', first_at, first_at + interval '50 seconds'),
    ('reviewing', second_at, NULL),
    ('shortlisted', second_at, NULL),
    ('rejected', second_at, second_at + interval '600 seconds'),
    ('approved', second_at, future_at),
    ('rejected', second_at, first_at),
    ('approved', first_at - interval '1 microsecond', first_at),
    ('new', future_at, NULL)
  ) AS applications(status, created, decided) LOOP
    INSERT INTO public.listings (landlord_id, title, description, property_type, address, area, rent_amount, status)
    VALUES (admin_id, 'Private progression listing', 'Synthetic rental', 'apartment', 'Private progression address', 'Nairobi', 20000, 'active')
    RETURNING id INTO listing_id;
    PERFORM set_config('request.jwt.claim.sub', customer_id::text, true);
    INSERT INTO public.rental_applications (listing_id, full_name, phone)
    VALUES (listing_id, 'Private progression applicant', '+12025550123') RETURNING id INTO application_id;
    PERFORM set_config('request.jwt.claim.sub', '', true);
    UPDATE public.rental_applications SET created_at = fixture.created, status = fixture.status, decided_at = fixture.decided
    WHERE id = application_id;
  END LOOP;

  SET LOCAL ROLE service_role;
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  report := public.get_admin_marketplace_progression(admin_id, first_day, first_day + 1);
  IF report->'services' IS DISTINCT FROM '{
    "requested":9,"opened":1,"responded":5,"quoted":5,"quote_accepted":2,"started":2,"completed":1,"settled":2,
    "current_open":6,"current_completed":1,"current_cancelled":1,"current_attention":1,
    "response_samples":3,"response_p50_seconds":180,"response_p90_seconds":240
  }'::jsonb THEN
    RAISE EXCEPTION 'Service milestones, dispositions, settlement, or percentile is incorrect: %', report->'services';
  END IF;
  passes := passes + 1;
  IF report->'rentals' IS DISTINCT FROM '{
    "applied":8,"new":1,"reviewing":1,"shortlisted":1,"approved":2,"rejected":2,"withdrawn":1,
    "decision_samples":2,"decision_p50_seconds":150,"decision_p90_seconds":600
  }'::jsonb THEN
    RAISE EXCEPTION 'Rental decisions or current-state rollup is incorrect: %', report->'rentals';
  END IF;
  passes := passes + 1;
  IF report->'daily' IS DISTINCT FROM jsonb_build_array(
      jsonb_build_object('day', first_day, 'requested', 2, 'completed', 1, 'applied', 3, 'approved', 1),
      jsonb_build_object('day', first_day + 1, 'requested', 7, 'completed', 0, 'applied', 5, 'approved', 1)
    ) OR report::text ~ 'Private progression|@test.invalid|PROGRESSION' OR report::text LIKE '%' || booking_ids[1]::text || '%'
      OR report::text LIKE '%' || admin_id::text || '%' OR report::text LIKE '%' || provider_id::text || '%' THEN
    RAISE EXCEPTION 'Nairobi cohort days or data projection are incorrect: %', report;
  END IF;
  report := public.get_admin_marketplace_progression(admin_id, first_day, first_day);
  IF report->'services'->'responded' IS DISTINCT FROM '1'::jsonb
    OR report->'services'->'quote_accepted' IS DISTINCT FROM '1'::jsonb
    OR report->'services'->'response_samples' IS DISTINCT FROM '0'::jsonb
    OR report->'services'->'response_p50_seconds' IS DISTINCT FROM 'null'::jsonb
    OR report->'services'->'response_p90_seconds' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'A customer action must prove a reply without claiming a provider timestamp: %', report;
  END IF;
  report := public.get_admin_marketplace_progression(admin_id, today, today);
  IF report->'daily' IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Future submissions entered the current local day: %', report;
  END IF;
  passes := passes + 1;

  RAISE EXCEPTION 'MARKETPLACE_PROGRESSION_RESULT pass=% fail=0', passes;
END;
$test$;
