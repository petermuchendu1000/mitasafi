DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_user_id uuid := gen_random_uuid();
  technician_id uuid := gen_random_uuid();
  target_provider uuid;
  catalog_service uuid;
  offer_id uuid;
  foreign_address uuid;
  first_booking uuid;
  series_id uuid;
  child_booking uuid;
  nonce uuid := gen_random_uuid();
  pickup_start timestamptz := date_trunc('hour', now() + interval '2 days 4 hours');
  pickup_end timestamptz := pickup_start + interval '2 hours';
  return_start timestamptz := pickup_start + interval '1 day 5 hours';
  return_end timestamptz := return_start + interval '2 hours';
  address jsonb := '{"address_line1":"Fixture home","area":"Kilimani","city":"Nairobi","is_saved":true}';
  response jsonb;
  quote_result jsonb;
  quote_id uuid;
  quote_version uuid;
  checked_name text;
  replay record;
  pass integer := 0;
BEGIN
  FOREACH checked_name IN ARRAY ARRAY[
    'public.create_weekly_household_laundry(uuid,uuid,uuid,uuid,text,numeric,integer,timestamptz,timestamptz,timestamptz,timestamptz,boolean,jsonb)',
    'public.set_weekly_household_laundry_pause(uuid,uuid,boolean)',
    'public.generate_due_weekly_household_laundry(integer)',
    'public.read_weekly_household_laundry(uuid,uuid)',
    'public.read_weekly_household_laundry_booking(uuid,uuid)',
    'public.weekly_household_laundry_account_active(uuid)'
  ] LOOP
    IF has_function_privilege('anon', checked_name, 'EXECUTE')
      OR has_function_privilege('authenticated', checked_name, 'EXECUTE')
      OR NOT has_function_privilege('service_role', checked_name, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL invalid weekly laundry permissions for %', checked_name;
    END IF;
  END LOOP;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES (owner_id, 'weekly-laundry-owner@fixture.invalid'),
    (other_user_id, 'weekly-laundry-other@fixture.invalid'), (technician_id, 'weekly-laundry-provider@fixture.invalid');
  INSERT INTO public.profiles (id, email, full_name) VALUES
    (owner_id, 'weekly-laundry-owner@fixture.invalid', 'Fixture Customer'),
    (other_user_id, 'weekly-laundry-other@fixture.invalid', 'Unrelated Customer'),
    (technician_id, 'weekly-laundry-provider@fixture.invalid', 'Fixture Provider');

  SELECT s.id INTO STRICT catalog_service FROM public.services s WHERE s.slug = 'recurring-household-laundry-collection';
  INSERT INTO public.service_providers (user_id, business_name, is_active, is_verified)
    VALUES (technician_id, 'Household Laundry Fixture', true, true) RETURNING id INTO target_provider;
  INSERT INTO public.provider_services (provider_id, service_id, is_active, capacity_scope, concurrent_units)
    VALUES (target_provider, catalog_service, true, 'per_service', 2) RETURNING id INTO offer_id;
  INSERT INTO public.locations (user_id, address_line1, area, city, country, is_saved)
    VALUES (other_user_id, 'Foreign address', 'Kilimani', 'Nairobi', 'Kenya', true) RETURNING id INTO foreign_address;

  SET LOCAL ROLE service_role;
  response := public.create_weekly_household_laundry(
    owner_id, offer_id, gen_random_uuid(), foreign_address, 'Household clothes', 12.50, 6,
    pickup_start, pickup_end, return_start, return_end, true
  );
  IF response->>'outcome' IS DISTINCT FROM 'invalid_request' THEN
    RAISE EXCEPTION 'FAIL accepted another customer''s address: %', response;
  END IF;
  response := public.create_weekly_household_laundry(
    owner_id, offer_id, gen_random_uuid(), NULL, 'Household clothes', 12.50, 6,
    pickup_start, pickup_end, return_start, return_end, false, address
  );
  IF response->>'outcome' IS DISTINCT FROM 'invalid_request' THEN
    RAISE EXCEPTION 'FAIL weekly requests did not require acknowledgement: %', response;
  END IF;
  response := public.create_weekly_household_laundry(
    owner_id, offer_id, gen_random_uuid(), NULL, 'Household clothes', 12.50, 6,
    pickup_start, pickup_end, pickup_end, return_end, true, address
  );
  IF response->>'outcome' IS DISTINCT FROM 'invalid_request'
    OR EXISTS (SELECT 1 FROM public.locations l WHERE l.user_id = owner_id) THEN
    RAISE EXCEPTION 'FAIL overlapping pickup and return created an address or request';
  END IF;
  pass := pass + 1;

  response := public.create_weekly_household_laundry(
    owner_id, offer_id, nonce, NULL, 'Household clothes', 12.50, 6,
    pickup_start, pickup_end, return_start, return_end, true, address
  );
  first_booking := (response->>'booking_id')::uuid;
  series_id := (response->>'series_id')::uuid;
  IF response->>'outcome' IS DISTINCT FROM 'created' OR first_booking IS NULL OR series_id IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM public.bookings b JOIN public.booking_delivery_details d ON d.booking_id = b.id
      JOIN public.locations l ON l.id = b.service_location_id
      WHERE b.id = first_booking AND b.status = 'submitted' AND b.booking_flow_type = 'standard'
        AND b.recurrence_sequence = 1 AND NOT b.is_recurring_instance
        AND b.agreed_price IS NULL AND b.pricing_snapshot IS NULL
        AND l.user_id = owner_id AND l.address_line1 = 'Fixture home'
        AND d.pickup_location_id = l.id AND d.dropoff_location_id = l.id
        AND d.delivery_type = 'pickup_and_return' AND d.quantity = 12.50 AND d.unit = 'kg'
        AND d.pickup_time_window_start = pickup_start AND d.dropoff_time_window_start = return_start
    ) OR NOT EXISTS (
      SELECT 1 FROM public.booking_recurring_rules r WHERE r.id = series_id AND r.parent_booking_id = first_booking
        AND r.total_generated = 1 AND r.customer_acknowledged_risk
        AND r.weekly_laundry_next_sequence = 2 AND r.weekly_laundry_count = 6
        AND r.starts_at = (pickup_start AT TIME ZONE 'Africa/Nairobi')::date AND r.ends_at = r.starts_at + 35
        AND r.day_of_week = extract(dow FROM r.starts_at)
        AND r.next_run_at = pickup_start + interval '168 hours' - interval '72 hours'
    ) OR (SELECT count(*) FROM public.notifications n WHERE n.booking_id = first_booking
      AND n.user_id = technician_id AND n.type = 'booking_new' AND n.in_app
      AND NOT n.email AND NOT n.sms) <> 1
  THEN RAISE EXCEPTION 'FAIL first owned weekly booking, delivery, rule or in-app receipt: %', response;
  END IF;
  pass := pass + 1;

  BEGIN
    UPDATE public.booking_delivery_details SET delivery_type = 'one_way' WHERE booking_id = first_booking;
    RAISE EXCEPTION 'FAIL same-address one-way delivery was allowed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  response := public.create_weekly_household_laundry(
    owner_id, offer_id, nonce, NULL, ' Household clothes ', 12.5000, 6,
    pickup_start, pickup_end, return_start, return_end, true, address
  );
  IF response->>'outcome' IS DISTINCT FROM 'existing' OR (response->>'booking_id')::uuid IS DISTINCT FROM first_booking
    OR (SELECT count(*) FROM public.locations l WHERE l.user_id = owner_id) <> 1
    OR (SELECT count(*) FROM public.notifications n WHERE n.booking_id = first_booking
      AND n.type = 'booking_new') <> 1
  THEN RAISE EXCEPTION 'FAIL acknowledgement retry duplicated the first booking, address or notice';
  END IF;
  FOR replay IN SELECT * FROM (VALUES
    (address || '{"address_line1":"Different home"}', pickup_start, 12.50, 6, true),
    (address, pickup_start + interval '1 hour', 12.50, 6, true),
    (address, pickup_start, 14.75, 6, true),
    (address, pickup_start, 12.50, 8, true),
    (address, pickup_start, 12.50, 6, false)
  ) AS cases(location_data, first_pickup, kilos, pickup_count, acknowledged)
  LOOP
    response := public.create_weekly_household_laundry(
      owner_id, offer_id, nonce, NULL, 'Household clothes', replay.kilos, replay.pickup_count,
      replay.first_pickup, pickup_end, return_start, return_end, replay.acknowledged, replay.location_data
    );
    IF response IS DISTINCT FROM '{"outcome":"conflict"}' THEN
      RAISE EXCEPTION 'FAIL changed weekly enrollment silently reused accepted terms: %', response;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.locations l WHERE l.user_id = owner_id) <> 1
    OR (SELECT count(*) FROM public.bookings b WHERE b.customer_id = owner_id) <> 1
  THEN RAISE EXCEPTION 'FAIL changed-key conflicts wrote a duplicate location or booking';
  END IF;

  response := public.create_weekly_household_laundry(
    other_user_id, offer_id, nonce, foreign_address, 'Household clothes', 12.50, 6,
    pickup_start, pickup_end, return_start, return_end, true
  );
  IF response->>'outcome' IS DISTINCT FROM 'not_available' OR response ? 'booking_id'
    OR public.read_weekly_household_laundry(other_user_id, first_booking) <> '[]'::jsonb
    OR public.read_weekly_household_laundry(technician_id, first_booking) <> '[]'::jsonb
    OR public.read_weekly_household_laundry_booking(other_user_id, first_booking) IS NOT NULL
    OR public.read_weekly_household_laundry_booking(technician_id, first_booking)->>'occurrence' IS DISTINCT FROM '1'
    OR public.set_weekly_household_laundry_pause(other_user_id, series_id, true)->>'outcome' IS DISTINCT FROM 'not_found'
  THEN RAISE EXCEPTION 'FAIL foreign viewer could inspect or pause a weekly plan';
  END IF;
  pass := pass + 1;

  UPDATE public.provider_services SET concurrent_units = 1 WHERE id = offer_id;
  response := public.create_weekly_household_laundry(
    owner_id, offer_id, gen_random_uuid(), NULL, 'Household clothes', 12.50, 6,
    pickup_start, pickup_end, return_start, return_end, true,
    '{"address_line1":"Rejected capacity fixture","city":"Nairobi"}'::jsonb
  );
  IF response->>'outcome' IS DISTINCT FROM 'capacity_unavailable'
    OR EXISTS (SELECT 1 FROM public.locations l WHERE l.user_id = owner_id
      AND l.address_line1 = 'Rejected capacity fixture')
    OR (SELECT count(*) FROM public.bookings b WHERE b.customer_id = owner_id) <> 1
  THEN RAISE EXCEPTION 'FAIL capacity rejection left a booking or its provisional address: %', response;
  END IF;
  UPDATE public.provider_services SET concurrent_units = 2 WHERE id = offer_id;
  pass := pass + 1;

  SET LOCAL TIME ZONE 'America/New_York';
  IF public.weekly_household_laundry_slot('2027-03-10 08:00:00+03', 2)
    IS DISTINCT FROM '2027-03-17 08:00:00+03'::timestamptz
  THEN RAISE EXCEPTION 'FAIL weekly pickup moved in East Africa Time across remote daylight saving';
  END IF;
  SET LOCAL TIME ZONE 'UTC';
  UPDATE public.booking_recurring_rules SET next_run_at = now() - interval '1 minute'
    WHERE id = series_id;
  response := public.generate_due_weekly_household_laundry(25);
  IF response->>'processed' IS DISTINCT FROM '0' OR public.read_weekly_household_laundry(owner_id, first_booking)
    ->0->>'state' IS DISTINCT FROM 'waiting_for_first_visit'
  THEN RAISE EXCEPTION 'FAIL worker booked future requests before the first approved visit: %', response;
  END IF;
  BEGIN
    UPDATE public.bookings SET status = 'confirmed', agreed_price = 1200,
      pricing_snapshot = '{"total":1200,"currency":"KES"}' WHERE id = first_booking;
    RAISE EXCEPTION 'FAIL a provider price bypassed required per-visit customer approval';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'The customer must accept this visit''s quote before it can be confirmed.' THEN RAISE; END IF;
  END;
  quote_result := public.send_service_quote(first_booking, technician_id, 1200, '[]'::jsonb,
    'Household clothes pickup and return', 7, false);
  quote_id := (quote_result->'quote'->>'id')::uuid;
  quote_version := coalesce((quote_result->'quote'->>'offer_version')::uuid, quote_id);
  PERFORM public.accept_service_booking_quote(first_booking, quote_id, owner_id, quote_version);
  UPDATE public.bookings SET status = 'confirmed' WHERE id = first_booking;
  pass := pass + 1;

  response := public.generate_due_weekly_household_laundry(25);
  SELECT b.id INTO STRICT child_booking FROM public.bookings b
    WHERE b.parent_booking_id = first_booking AND b.recurrence_sequence = 2;
  IF response->>'generated' IS DISTINCT FROM '1' OR response->>'processed' IS DISTINCT FROM '1'
    OR NOT EXISTS (SELECT 1 FROM public.bookings b JOIN public.booking_delivery_details d ON d.booking_id = b.id
      WHERE b.id = child_booking AND b.status = 'submitted' AND b.is_recurring_instance
        AND b.customer_id = owner_id AND b.provider_id = target_provider
        AND b.agreed_price IS NULL AND b.quoted_price IS NULL AND b.pricing_snapshot IS NULL
        AND d.pickup_time_window_start = pickup_start + interval '168 hours'
        AND d.dropoff_time_window_start = return_start + interval '168 hours')
    OR EXISTS (SELECT 1 FROM public.booking_payments WHERE booking_id IN (first_booking, child_booking))
    OR (SELECT count(*) FROM public.notifications n WHERE n.booking_id = child_booking AND n.type = 'booking_new') <> 1
    OR public.read_weekly_household_laundry(owner_id, child_booking)->0->'occurrences'->1->>'booking_id' IS DISTINCT FROM child_booking::text
  THEN RAISE EXCEPTION 'FAIL normal child did not preserve ownership and local windows, or copied price/payment: %', response;
  END IF;
  response := public.generate_due_weekly_household_laundry(25);
  IF response->>'processed' IS DISTINCT FROM '0' OR (SELECT count(*) FROM public.bookings b WHERE b.parent_booking_id = first_booking) <> 1
  THEN RAISE EXCEPTION 'FAIL worker duplicate created another occurrence';
  END IF;
  pass := pass + 1;

  IF public.set_weekly_household_laundry_pause(owner_id, series_id, true)->>'outcome' IS DISTINCT FROM 'paused' THEN
    RAISE EXCEPTION 'FAIL owner could not pause the series';
  END IF;
  UPDATE public.booking_recurring_rules SET next_run_at = now() - interval '1 minute' WHERE id = series_id;
  response := public.generate_due_weekly_household_laundry(25);
  IF response->>'processed' IS DISTINCT FROM '0' OR NOT EXISTS (
    SELECT 1 FROM public.bookings b WHERE b.id = child_booking AND b.status = 'submitted'
  ) THEN RAISE EXCEPTION 'FAIL pause processed a new request or touched an existing visit';
  END IF;

  -- Shift the fixture calendar to simulate intervening weeks without granting
  -- the real worker any caller-controlled clock.
  UPDATE public.booking_delivery_details SET
    pickup_time_window_start = pickup_time_window_start - interval '504 hours',
    pickup_time_window_end = pickup_time_window_end - interval '504 hours',
    dropoff_time_window_start = dropoff_time_window_start - interval '504 hours',
    dropoff_time_window_end = dropoff_time_window_end - interval '504 hours'
    WHERE booking_id = first_booking;
  UPDATE public.booking_recurring_rules SET starts_at = starts_at - 21, ends_at = ends_at - 21
    WHERE id = series_id;
  IF public.set_weekly_household_laundry_pause(owner_id, series_id, false)->>'outcome' IS DISTINCT FROM 'resumed' THEN
    RAISE EXCEPTION 'FAIL owner could not resume a series with future slots';
  END IF;
  response := public.generate_due_weekly_household_laundry(25);
  IF response->>'generated' IS DISTINCT FROM '1'
    OR EXISTS (SELECT 1 FROM public.bookings b WHERE b.parent_booking_id = first_booking AND b.recurrence_sequence = 3)
    OR NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.parent_booking_id = first_booking AND b.recurrence_sequence = 4)
    OR public.read_weekly_household_laundry(owner_id, first_booking)->0->>'skipped_count' IS DISTINCT FROM '1'
  THEN RAISE EXCEPTION 'FAIL resuming caught up elapsed visits or lost the next weekly occurrence: %', response;
  END IF;
  pass := pass + 1;

  UPDATE public.service_providers SET account_status = 'suspended' WHERE id = target_provider;
  UPDATE public.booking_recurring_rules SET next_run_at = now() - interval '1 minute' WHERE id = series_id;
  response := public.generate_due_weekly_household_laundry(25);
  IF response->>'skipped' IS DISTINCT FROM '1' OR response->>'generated' IS DISTINCT FROM '0'
    OR EXISTS (SELECT 1 FROM public.bookings b WHERE b.parent_booking_id = first_booking AND b.recurrence_sequence = 5)
    OR public.read_weekly_household_laundry(owner_id, first_booking)->0->>'last_skip_reason' IS DISTINCT FROM 'offer_unavailable'
    OR (SELECT count(*) FROM public.notifications n WHERE n.booking_id = first_booking
      AND n.type = 'weekly_laundry_unavailable' AND n.user_id = owner_id AND n.in_app
      AND NOT n.email AND NOT n.sms) <> 1
  THEN RAISE EXCEPTION 'FAIL suspended provider received a new request or owner missed the skip: %', response;
  END IF;
  response := public.generate_due_weekly_household_laundry(25);
  IF response->>'processed' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'FAIL handled unavailable slot repeatedly'; END IF;
  pass := pass + 1;

  RESET ROLE;
  -- These fields exist in Supabase Auth and are absent from the minimal CI stub.
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS banned_until timestamptz,
    ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
  UPDATE auth.users SET banned_until = now() + interval '1 day' WHERE id = owner_id;
  IF public.weekly_household_laundry_account_active(owner_id) THEN
    RAISE EXCEPTION 'FAIL a disabled account was still active';
  END IF;
  UPDATE auth.users SET banned_until = NULL, deleted_at = now() WHERE id = owner_id;
  IF public.weekly_household_laundry_account_active(owner_id) THEN
    RAISE EXCEPTION 'FAIL a soft-deleted account was still active';
  END IF;
  UPDATE auth.users SET deleted_at = NULL WHERE id = owner_id;

  SET LOCAL ROLE service_role;
  IF public.request_my_account_erasure(owner_id) IS DISTINCT FROM 'requested' THEN
    RAISE EXCEPTION 'FAIL could not submit the ordinary erasure request';
  END IF;
  UPDATE public.booking_recurring_rules SET next_run_at = now() - interval '1 minute' WHERE id = series_id;
  response := public.generate_due_weekly_household_laundry(25);
  IF response->>'generated' IS DISTINCT FROM '0' OR response->>'skipped' IS DISTINCT FROM '1'
    OR EXISTS (SELECT 1 FROM public.bookings b WHERE b.parent_booking_id = first_booking AND b.recurrence_sequence = 6)
    OR public.read_weekly_household_laundry(owner_id, first_booking)->0->>'state' IS DISTINCT FROM 'finished'
    OR (SELECT count(*) FROM public.notifications n WHERE n.booking_id = first_booking
      AND n.type = 'weekly_laundry_unavailable') <> 1
  THEN RAISE EXCEPTION 'FAIL a deletion-requested owner still started a new visit or received a skip message';
  END IF;
  response := public.erase_account(owner_id, 'Weekly laundry regression fixture');
  IF response->>'erased_at' IS NULL OR public.weekly_household_laundry_account_active(owner_id)
    OR NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = first_booking)
    OR NOT EXISTS (SELECT 1 FROM public.booking_recurring_rules r WHERE r.id = series_id AND r.is_active IS FALSE)
  THEN RAISE EXCEPTION 'FAIL a tombstoned account was active or historical booking lost';
  END IF;
  pass := pass + 1;

  RESET ROLE;
  RAISE EXCEPTION 'WEEKLY_HOUSEHOLD_LAUNDRY_RESULT pass=% fail=0', pass;
END
$test$;
