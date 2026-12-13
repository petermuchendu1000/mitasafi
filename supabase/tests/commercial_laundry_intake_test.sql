DO $test$
DECLARE
  customer uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  provider_user uuid := gen_random_uuid();
  fixture_provider uuid;
  seeded_offer uuid;
  household_offer uuid;
  foreign_site uuid;
  first_booking uuid;
  overlapping_booking uuid;
  new_site uuid;
  ordinary_booking uuid;
  intake_key uuid := gen_random_uuid();
  quote_id uuid;
  original_version uuid;
  revised_version uuid;
  booking_version timestamptz;
  schedule_outcome text;
  first_pickup timestamptz := date_trunc('hour', now()) + interval '2 days';
  inline_site constant jsonb := '{"address_line1":"Synthetic business site","location_type":"office","city":"Nairobi",
    "area":"Kilimani","is_saved":true,"label":"Fixture business","access_notes":"Synthetic access code"}';
  requirements constant text := E'<b>Separate textiles</b>\nKeep test loads labelled.';
  response jsonb;
  offer record;
  fn text;
  total integer;
  pass integer := 0;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.create_commercial_laundry_request(uuid,uuid,uuid,uuid,jsonb,text,text,numeric,text,timestamptz,timestamptz,timestamptz,timestamptz)',
    'public.read_commercial_laundry_request(uuid,uuid)'
  ] LOOP
    IF has_function_privilege('anon', fn, 'EXECUTE')
      OR has_function_privilege('authenticated', fn, 'EXECUTE')
      OR NOT has_function_privilege('service_role', fn, 'EXECUTE')
    THEN RAISE EXCEPTION 'Incorrect execute grant on %', fn;
    END IF;
  END LOOP;
  IF has_schema_privilege('authenticated', 'commercial_laundry_private', 'USAGE')
    OR has_schema_privilege('service_role', 'commercial_laundry_private', 'USAGE')
    OR has_table_privilege('authenticated', 'commercial_laundry_private.requests', 'SELECT')
    OR has_table_privilege('service_role', 'commercial_laundry_private.requests', 'UPDATE')
  THEN RAISE EXCEPTION 'Private requirements can be read or modified outside verified operations';
  END IF;
  pass := pass + 1;

  INSERT INTO auth.users(id, email) VALUES
    (customer, 'commercial-customer@fixture.invalid'), (stranger, 'commercial-stranger@fixture.invalid'),
    (provider_user, 'commercial-provider@fixture.invalid');
  INSERT INTO public.profiles(id, email, full_name) VALUES
    (customer, 'commercial-customer@fixture.invalid', 'Fixture Customer'),
    (stranger, 'commercial-stranger@fixture.invalid', 'Other Customer'),
    (provider_user, 'commercial-provider@fixture.invalid', 'Fixture Provider');
  INSERT INTO public.service_providers(user_id, business_name, is_active, is_verified)
    VALUES (provider_user, 'Commercial Laundry Fixture', true, true) RETURNING id INTO fixture_provider;
  INSERT INTO public.provider_services(provider_id, service_id, is_active, capacity_scope, concurrent_units)
    SELECT fixture_provider, s.id, true, 'per_service', 1 FROM public.services AS s
    WHERE s.slug IN ('hospitality-linen-laundry', 'restaurant-linen-laundry', 'salon-and-gym-towel-laundry',
      'workwear-and-uniform-laundry', 'recurring-household-laundry-collection');
  GET DIAGNOSTICS total = ROW_COUNT;
  IF total <> 5 THEN RAISE EXCEPTION 'The seeded services changed'; END IF;
  SELECT ps.id INTO STRICT seeded_offer
    FROM public.provider_services AS ps JOIN public.services AS s ON s.id = ps.service_id
    WHERE ps.provider_id = fixture_provider AND s.slug = 'hospitality-linen-laundry';
  SELECT ps.id INTO STRICT household_offer
    FROM public.provider_services AS ps JOIN public.services AS s ON s.id = ps.service_id
    WHERE ps.provider_id = fixture_provider AND s.slug = 'recurring-household-laundry-collection';
  INSERT INTO public.locations(user_id, address_line1, area, city, country, is_saved)
    VALUES (stranger, 'Foreign business site', 'Kilimani', 'Nairobi', 'Kenya', true) RETURNING id INTO foreign_site;

  UPDATE public.service_capabilities AS capability SET min_booking_notice_hours = 2
  FROM public.provider_services AS ps WHERE ps.id = seeded_offer AND ps.service_id = capability.service_id;
  SET LOCAL ROLE service_role;
  IF public.create_commercial_laundry_request(customer, seeded_offer, gen_random_uuid(), foreign_site, NULL,
      requirements, 'trial', 5, 'kg', first_pickup, first_pickup + interval '1 hour', first_pickup + interval '1 day',
      first_pickup + interval '25 hours')->>'outcome' IS DISTINCT FROM 'not_available'
    OR public.create_commercial_laundry_request(customer, household_offer, gen_random_uuid(), NULL, inline_site,
      requirements, 'daily', 5, 'kg', first_pickup, first_pickup + interval '1 hour', first_pickup + interval '1 day',
      first_pickup + interval '25 hours')->>'outcome' IS DISTINCT FROM 'not_available'
    OR public.create_commercial_laundry_request(provider_user, seeded_offer, gen_random_uuid(), NULL, inline_site,
      requirements, 'daily', 5, 'kg', first_pickup, first_pickup + interval '1 hour', first_pickup + interval '1 day',
      first_pickup + interval '25 hours')->>'outcome' IS DISTINCT FROM 'not_available'
  THEN RAISE EXCEPTION 'An unowned site, out-of-scope service, or self-booking passed'; END IF;
  IF public.create_commercial_laundry_request(customer, seeded_offer, gen_random_uuid(), NULL, inline_site,
      requirements, 'daily', 5.5, 'pieces', first_pickup, first_pickup + interval '1 hour', first_pickup + interval '1 day',
      first_pickup + interval '25 hours')->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.create_commercial_laundry_request(customer, seeded_offer, gen_random_uuid(), NULL, inline_site,
      requirements, 'unknown', 5, 'kg', first_pickup, first_pickup + interval '1 hour', first_pickup + interval '1 day',
      first_pickup + interval '25 hours')->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.create_commercial_laundry_request(customer, seeded_offer, gen_random_uuid(), NULL, inline_site,
      requirements, 'weekly', 'NaN', 'kg', first_pickup, first_pickup + interval '1 hour', first_pickup + interval '1 day',
      first_pickup + interval '25 hours')->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.create_commercial_laundry_request(customer, seeded_offer, gen_random_uuid(), NULL, inline_site,
      requirements, 'weekly', 5, 'kg', 'infinity', first_pickup + interval '1 hour', first_pickup + interval '1 day',
      first_pickup + interval '25 hours')->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.create_commercial_laundry_request(customer, seeded_offer, gen_random_uuid(), NULL, inline_site,
      requirements, 'weekly', 5, 'kg', first_pickup, first_pickup + interval '1 hour', first_pickup + interval '30 minutes',
      first_pickup + interval '25 hours')->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.create_commercial_laundry_request(customer, seeded_offer, gen_random_uuid(), NULL, inline_site,
      requirements, 'weekly', 5, 'kg', now() + interval '1 hour', now() + interval '2 hours', first_pickup + interval '1 day',
      first_pickup + interval '25 hours')->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.create_commercial_laundry_request(customer, seeded_offer, gen_random_uuid(), NULL, inline_site,
      E' \n\t ', 'weekly', 5, 'kg', first_pickup, first_pickup + interval '1 hour', first_pickup + interval '1 day',
      first_pickup + interval '25 hours')->>'outcome' IS DISTINCT FROM 'invalid'
    OR EXISTS (SELECT 1 FROM public.locations WHERE user_id = customer)
  THEN RAISE EXCEPTION 'Invalid fields or lead time created data'; END IF;
  pass := pass + 1;

  response := public.create_commercial_laundry_request(customer, seeded_offer, intake_key, NULL, inline_site,
    E'  <b>Separate textiles</b>\r\nKeep test loads labelled.  ', 'multiple_weekly', 12.50, 'kg',
    first_pickup, first_pickup + interval '1 hour', first_pickup + interval '1 day', first_pickup + interval '25 hours');
  first_booking := (response->>'booking_id')::uuid;
  IF first_booking IS NULL OR response->>'outcome' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'First-batch request did not create a booking: %', response;
  END IF;
  SELECT b.service_location_id INTO new_site FROM public.bookings AS b WHERE b.id = first_booking;
  IF NOT EXISTS (
    SELECT 1 FROM public.bookings AS b JOIN public.locations AS site ON site.id = b.service_location_id
    WHERE b.id = first_booking AND b.status = 'submitted' AND b.booking_flow_type = 'standard'
      AND b.customer_id = customer AND b.provider_id = fixture_provider
      AND b.metadata->'commercial_laundry_request' = 'true'
      AND b.parent_booking_id IS NULL AND b.is_recurring_instance IS NOT TRUE AND b.scheduled_start IS NULL
      AND b.scheduled_end IS NULL AND b.estimated_busy_from IS NULL AND b.estimated_busy_to IS NULL
      AND b.estimated_duration_minutes = 120
      AND b.agreed_price IS NULL AND b.quoted_price IS NULL AND b.pricing_snapshot IS NULL AND b.customer_notes IS NULL
      AND site.user_id = customer AND site.address_line1 = 'Synthetic business site'
      AND site.location_type = 'office' AND site.is_saved AND site.city = 'Nairobi'
  ) OR EXISTS (SELECT 1 FROM public.booking_recurring_rules WHERE parent_booking_id = first_booking)
    OR EXISTS (SELECT 1 FROM public.booking_payments WHERE booking_id = first_booking)
    OR NOT EXISTS (SELECT 1 FROM public.booking_status_history WHERE booking_id = first_booking AND to_status = 'submitted')
  THEN RAISE EXCEPTION 'Intake is not an owned unpriced, unscheduled standard booking'; END IF;
  pass := pass + 1;

  response := public.create_commercial_laundry_request(customer, seeded_offer, intake_key, NULL, inline_site,
    requirements, 'multiple_weekly', 12.5, 'kg',
    first_pickup, first_pickup + interval '1 hour', first_pickup + interval '1 day', first_pickup + interval '25 hours');
  IF response IS DISTINCT FROM jsonb_build_object('outcome', 'existing', 'booking_id', first_booking)
    OR public.create_commercial_laundry_request(customer, seeded_offer, intake_key, NULL, inline_site,
      requirements, 'weekly', 12.50, 'kg', first_pickup, first_pickup + interval '1 hour', first_pickup + interval '1 day',
      first_pickup + interval '25 hours') IS DISTINCT FROM '{"outcome":"conflict"}'
    OR public.create_commercial_laundry_request(customer, seeded_offer, intake_key, NULL,
      inline_site || '{"address_line1":"Changed business site"}', requirements, 'multiple_weekly', 12.50, 'kg',
      first_pickup, first_pickup + interval '1 hour', first_pickup + interval '1 day',
      first_pickup + interval '25 hours') IS DISTINCT FROM '{"outcome":"conflict"}'
    OR public.create_commercial_laundry_request(stranger, seeded_offer, intake_key, NULL, inline_site,
      requirements, 'multiple_weekly', 12.50, 'kg', first_pickup, first_pickup + interval '1 hour', first_pickup + interval '1 day',
      first_pickup + interval '25 hours') IS DISTINCT FROM '{"outcome":"not_available"}'
    OR (SELECT count(*) FROM public.locations WHERE user_id = customer) <> 1
    OR (SELECT count(*) FROM public.notifications WHERE booking_id = first_booking AND type = 'booking_new') <> 1
    OR NOT EXISTS (SELECT 1 FROM public.notifications AS notice WHERE notice.booking_id = first_booking AND notice.type = 'booking_new'
      AND notice.user_id = provider_user AND notice.action_url = '/dashboard/provider/jobs/' || first_booking::text
      AND notice.in_app IS TRUE AND notice.email IS FALSE AND notice.sms IS FALSE
      AND notice.message NOT LIKE '%Separate textiles%')
  THEN RAISE EXCEPTION 'Retry/ownership protection or provider receipt was broken'; END IF;
  pass := pass + 1;

  response := public.read_commercial_laundry_request(provider_user, first_booking);
  IF response IS DISTINCT FROM public.read_commercial_laundry_request(customer, first_booking)
    OR response IS DISTINCT FROM jsonb_build_object('outcome', 'ok', 'cadence', 'multiple_weekly', 'description', requirements,
      'quantity', 12.50, 'quantity_unit', 'kg', 'pickup_start', first_pickup, 'pickup_end', first_pickup + interval '1 hour',
      'return_start', first_pickup + interval '1 day', 'return_end', first_pickup + interval '25 hours')
    OR public.read_commercial_laundry_request(stranger, first_booking) IS DISTINCT FROM '{"outcome":"not_available"}'
  THEN RAISE EXCEPTION 'Participant detail read returned wrong terms or exposed requirements'; END IF;
  RESET ROLE;
  UPDATE public.service_providers SET account_status = 'suspended' WHERE id = fixture_provider;
  SET LOCAL ROLE service_role;
  IF public.read_commercial_laundry_request(provider_user, first_booking)->>'outcome' IS DISTINCT FROM 'ok'
    OR public.create_commercial_laundry_request(customer, seeded_offer, gen_random_uuid(), new_site, NULL,
      requirements, 'trial', 5, 'pieces', first_pickup, first_pickup + interval '1 hour', first_pickup + interval '1 day',
      first_pickup + interval '25 hours')->>'outcome' IS DISTINCT FROM 'not_available'
  THEN RAISE EXCEPTION 'Suspension did not preserve existing assigned access while blocking new intake'; END IF;
  RESET ROLE;
  UPDATE public.service_providers SET account_status = 'active' WHERE id = fixture_provider;
  pass := pass + 1;

  SET LOCAL ROLE service_role;
  response := public.create_commercial_laundry_request(customer, seeded_offer, gen_random_uuid(), new_site, NULL,
    'Reduced catalog lead', 'trial', 5, 'pieces', now() + interval '3 hours', now() + interval '4 hours',
    first_pickup + interval '1 day', first_pickup + interval '25 hours');
  IF response->>'outcome' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'Catalog lead was incorrectly raised to the household floor: %', response;
  END IF;
  total := 0;
  FOR offer IN
    SELECT ps.id FROM public.provider_services AS ps JOIN public.services AS s ON s.id = ps.service_id
    WHERE ps.provider_id = fixture_provider AND s.slug IN (
      'restaurant-linen-laundry', 'salon-and-gym-towel-laundry', 'workwear-and-uniform-laundry'
    )
  LOOP
    response := public.create_commercial_laundry_request(customer, offer.id, gen_random_uuid(), new_site, NULL,
      'Other catalog offer', 'fortnightly', 5, 'pieces', first_pickup, first_pickup + interval '1 hour',
      first_pickup + interval '1 day', first_pickup + interval '25 hours');
    IF response->>'outcome' IS DISTINCT FROM 'created'
      OR public.read_commercial_laundry_request(customer, (response->>'booking_id')::uuid)->>'quantity_unit'
        IS DISTINCT FROM 'pieces'
    THEN RAISE EXCEPTION 'A seeded commercial offer was not accepted: %', response; END IF;
    total := total + 1;
  END LOOP;
  IF total <> 3 THEN RAISE EXCEPTION 'Expected three other seeded commercial offers'; END IF;
  pass := pass + 1;

  BEGIN
    UPDATE public.bookings SET status = 'confirmed', agreed_price = 1200,
      pricing_snapshot = '{"total":1200,"currency":"KES"}', metadata = '{}' WHERE id = first_booking;
    RAISE EXCEPTION 'The typed booking accepted a forged price without a quote';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'The customer must accept the commercial laundry quote before it can be confirmed.' THEN RAISE; END IF;
  END;
  response := public.send_service_quote(first_booking, provider_user, 1200, '[]', 'Original quotation', 7, false);
  quote_id := (response->'quote'->>'id')::uuid;
  original_version := coalesce((response->'quote'->>'offer_version')::uuid, quote_id);
  IF public.decline_service_booking_quote(first_booking, quote_id, customer, 0, 'Revise the estimate')->>'changed'
    IS DISTINCT FROM 'true'
  THEN RAISE EXCEPTION 'The customer could not decline the first quotation'; END IF;
  response := public.send_service_quote(first_booking, provider_user, 1450, '[]', 'Revised quotation', 7, true);
  revised_version := (response->'quote'->>'offer_version')::uuid;
  IF quote_id IS NULL OR revised_version IS NULL OR original_version = revised_version THEN
    RAISE EXCEPTION 'Quote revisions did not change the accepted version';
  END IF;
  BEGIN
    PERFORM public.accept_service_booking_quote(first_booking, quote_id, customer, original_version);
    RAISE EXCEPTION 'A stale quote was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This quote has changed. Reload to review the latest quote.' THEN RAISE; END IF;
  END;
  IF public.accept_service_booking_quote(first_booking, quote_id, customer, revised_version) <> 1450 THEN
    RAISE EXCEPTION 'The accepted quote did not preserve the reviewed amount';
  END IF;
  BEGIN
    UPDATE public.bookings SET status = 'confirmed', agreed_price = 1200 WHERE id = first_booking;
    RAISE EXCEPTION 'Confirmation accepted an out-of-date amount';
  EXCEPTION WHEN raise_exception OR check_violation THEN
    IF SQLERRM NOT IN ('The customer must accept the commercial laundry quote before it can be confirmed.',
      'Booking confirmation must preserve the accepted quote price.') THEN RAISE; END IF;
  END;
  UPDATE public.bookings SET status = 'confirmed' WHERE id = first_booking;
  IF NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = first_booking AND status = 'confirmed' AND agreed_price = 1450
    AND metadata->'commercial_laundry_request' = 'true' AND scheduled_start IS NULL)
    OR EXISTS (SELECT 1 FROM public.booking_payments WHERE booking_id = first_booking)
  THEN RAISE EXCEPTION 'Normal quote confirmation changed identity, scheduling, price, or billing'; END IF;
  pass := pass + 1;

  response := public.create_commercial_laundry_request(customer, seeded_offer, gen_random_uuid(), new_site, NULL,
    'Second batch with the same preferred times', 'trial', 25, 'pieces', first_pickup, first_pickup + interval '1 hour',
    first_pickup + interval '1 day', first_pickup + interval '25 hours');
  overlapping_booking := (response->>'booking_id')::uuid;
  IF response->>'outcome' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'Preferred windows competed for capacity before scheduling';
  END IF;
  response := public.send_service_quote(overlapping_booking, provider_user, 1300, '[]', 'Second batch quotation', 7, false);
  quote_id := (response->'quote'->>'id')::uuid;
  PERFORM public.accept_service_booking_quote(overlapping_booking, quote_id, customer,
    coalesce((response->'quote'->>'offer_version')::uuid, quote_id));
  UPDATE public.bookings SET status = 'confirmed' WHERE id = overlapping_booking;

  SELECT updated_at INTO booking_version FROM public.bookings WHERE id = first_booking;
  SELECT outcome INTO schedule_outcome FROM public.schedule_provider_booking_visit(provider_user, first_booking,
    first_pickup + interval '15 minutes', booking_version, first_pickup + interval '45 minutes');
  IF schedule_outcome IS DISTINCT FROM 'scheduled'
    OR NOT EXISTS (SELECT 1 FROM public.booking_commitments WHERE booking_id = first_booking AND status = 'active')
    OR (public.read_commercial_laundry_request(customer, first_booking)->>'pickup_start')::timestamptz
      IS DISTINCT FROM first_pickup
  THEN RAISE EXCEPTION 'Ordinary provider scheduling did not commit the visit independently of the preferred window'; END IF;
  SELECT updated_at INTO booking_version FROM public.bookings WHERE id = overlapping_booking;
  SELECT outcome INTO schedule_outcome FROM public.schedule_provider_booking_visit(provider_user, overlapping_booking,
    first_pickup + interval '15 minutes', booking_version, first_pickup + interval '45 minutes');
  IF schedule_outcome IS DISTINCT FROM 'capacity_unavailable'
    OR EXISTS (SELECT 1 FROM public.booking_commitments WHERE booking_id = overlapping_booking)
    OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = overlapping_booking AND status = 'confirmed' AND scheduled_start IS NULL)
    OR EXISTS (SELECT 1 FROM public.booking_payments WHERE booking_id IN (first_booking, overlapping_booking))
  THEN RAISE EXCEPTION 'Attempted overlapping scheduling escaped capacity control, changed the booking or billed'; END IF;
  pass := pass + 1;

  INSERT INTO public.bookings(customer_id, provider_id, service_id, service_type_id, booking_flow_type, status,
    estimated_duration_minutes)
    SELECT customer, fixture_provider, ps.service_id, s.service_type_id, 'standard', 'submitted', 120
    FROM public.provider_services AS ps JOIN public.services AS s ON s.id = ps.service_id WHERE ps.id = seeded_offer
    RETURNING id INTO ordinary_booking;
  UPDATE public.bookings SET status = 'confirmed', agreed_price = 1230,
    pricing_snapshot = '{"total":1230,"currency":"KES"}' WHERE id = ordinary_booking;
  IF NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = ordinary_booking AND status = 'confirmed')
    OR public.read_commercial_laundry_request(provider_user, ordinary_booking) IS DISTINCT FROM '{"outcome":"not_available"}'
  THEN RAISE EXCEPTION 'Legacy untyped booking took on the new quote or detail rules'; END IF;
  pass := pass + 1;

  IF public.request_my_account_erasure(customer) IS DISTINCT FROM 'requested' THEN
    RAISE EXCEPTION 'Could not request erasure through the normal workflow';
  END IF;
  response := public.erase_account(customer, 'Commercial laundry privacy fixture');
  IF response->>'erased_at' IS NULL THEN RAISE EXCEPTION 'Fixture erasure did not complete'; END IF;
  response := public.read_commercial_laundry_request(provider_user, first_booking);
  IF response->>'outcome' IS DISTINCT FROM 'ok' OR response->'description' IS DISTINCT FROM 'null'
    OR response->>'cadence' IS DISTINCT FROM 'multiple_weekly'
    OR public.read_commercial_laundry_request(customer, first_booking) IS DISTINCT FROM '{"outcome":"not_available"}'
    OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = first_booking AND metadata->'commercial_laundry_request' = 'true')
    OR NOT EXISTS (SELECT 1 FROM public.locations WHERE id = new_site AND access_notes IS NULL)
  THEN RAISE EXCEPTION 'Erasure did not remove requirements while preserving the authorized operational record'; END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM commercial_laundry_private.requests WHERE customer_id = customer
    AND (description IS NOT NULL OR request_digest IS NOT NULL))
  THEN RAISE EXCEPTION 'Erasure retained plain requirements or a content fingerprint'; END IF;
  pass := pass + 1;

  RAISE EXCEPTION 'COMMERCIAL_LAUNDRY_INTAKE_RESULT pass=% fail=0', pass;
END
$test$;
