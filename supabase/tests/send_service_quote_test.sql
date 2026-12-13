DO $suite$
DECLARE
  customer_user uuid := gen_random_uuid();
  provider_user uuid := gen_random_uuid();
  other_user uuid := gen_random_uuid();
  assigned_provider uuid;
  catalog_service uuid;
  catalog_type uuid;
  new_booking uuid;
  legacy_booking uuid;
  broken_booking uuid;
  active_quote uuid;
  legacy_quote uuid;
  fresh_version uuid;
  previous_expiry timestamptz := now() + interval '5 days';
  result jsonb;
  pass integer := 0;
BEGIN
  IF has_function_privilege('anon', 'public.send_service_quote(uuid,uuid,numeric,jsonb,text,integer,boolean)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.send_service_quote(uuid,uuid,numeric,jsonb,text,integer,boolean)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.send_service_quote(uuid,uuid,numeric,jsonb,text,integer,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL quote send RPC must be limited to service_role';
  END IF;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES
    (customer_user, 'send-service-quote-customer@test.invalid'),
    (provider_user, 'send-service-quote-provider@test.invalid'),
    (other_user, 'send-service-quote-other@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (customer_user, 'send-service-quote-customer@test.invalid'),
    (provider_user, 'send-service-quote-provider@test.invalid'),
    (other_user, 'send-service-quote-other@test.invalid');
  INSERT INTO public.service_providers (user_id, business_name, is_verified, is_active)
    VALUES (provider_user, 'Quote sender', true, true) RETURNING id INTO assigned_provider;
  SELECT id, service_type_id INTO STRICT catalog_service, catalog_type
    FROM public.services WHERE slug = 'standard-house-cleaning';
  INSERT INTO public.provider_services (provider_id, service_id, is_active, capacity_scope)
    VALUES (assigned_provider, catalog_service, true, 'per_service');

  SET LOCAL ROLE service_role;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, estimated_duration_minutes)
    VALUES (customer_user, assigned_provider, catalog_service, catalog_type, 'standard', 'submitted', 60)
    RETURNING id INTO new_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, estimated_duration_minutes)
    VALUES (customer_user, assigned_provider, catalog_service, catalog_type, 'standard', 'submitted', 60)
    RETURNING id INTO legacy_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, estimated_duration_minutes)
    VALUES (customer_user, assigned_provider, catalog_service, catalog_type, 'standard', 'submitted', 60)
    RETURNING id INTO broken_booking;

  BEGIN
    PERFORM public.send_service_quote(new_booking, other_user, 1400, '[]', 'Test', 7, false);
    RAISE EXCEPTION 'FAIL unrelated actor sent a quote';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Only the assigned provider can send a quote.' THEN RAISE; END IF;
  END;
  pass := pass + 1;

  result := public.send_service_quote(new_booking, provider_user, 1400, '[]', 'Test', 7, false);
  active_quote := (result->'quote'->>'id')::uuid;
  IF result->>'notify' <> 'true' OR active_quote IS NULL
    OR NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = new_booking
      AND b.status = 'quote_sent' AND b.quoted_price = 1400 AND b.pricing_snapshot->>'total' = '1400')
    OR NOT EXISTS (SELECT 1 FROM public.booking_quotes q WHERE q.id = active_quote
      AND q.status = 'sent' AND q.quoted_price = 1400 AND q.description = 'Test')
    OR (SELECT count(*) FROM public.booking_status_history h WHERE h.booking_id = new_booking
      AND h.to_status IN ('quote_pending', 'quote_sent') AND h.changed_by = provider_user) <> 2 THEN
    RAISE EXCEPTION 'FAIL normal send did not commit an actionable quote and provider audit';
  END IF;
  pass := pass + 1;

  result := public.send_service_quote(new_booking, provider_user, 1400, '[]', 'Test', 7, false);
  IF result->>'notify' <> 'false' OR (result->'quote'->>'id')::uuid IS DISTINCT FROM active_quote
    OR (SELECT count(*) FROM public.booking_quotes q WHERE q.booking_id = new_booking) <> 1 THEN
    RAISE EXCEPTION 'FAIL exact retry should reuse the sent quote without another notification';
  END IF;
  pass := pass + 1;

  INSERT INTO public.booking_quotes (booking_id, provider_id, quoted_price, status, description, valid_until)
    VALUES (legacy_booking, assigned_provider, 1600, 'sent', 'Legacy offer', previous_expiry)
    RETURNING id INTO legacy_quote;
  BEGIN
    PERFORM public.send_service_quote(legacy_booking, provider_user, 1650, '[]', 'Legacy offer', 7, false);
    RAISE EXCEPTION 'FAIL mismatched retry changed an older sent quote';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'A quote already exists. Review its terms before sending again.' THEN RAISE; END IF;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = legacy_booking AND b.status = 'submitted') THEN
    RAISE EXCEPTION 'FAIL mismatched retry advanced the older booking';
  END IF;
  pass := pass + 1;

  result := public.send_service_quote(legacy_booking, provider_user, 1600, '[]', 'Legacy offer', 7, false);
  IF result->>'notify' <> 'true' OR (result->'quote'->>'id')::uuid IS DISTINCT FROM legacy_quote
    OR (result->'quote'->>'valid_until')::timestamptz IS DISTINCT FROM previous_expiry
    OR NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = legacy_booking AND b.status = 'quote_sent') THEN
    RAISE EXCEPTION 'FAIL exact legacy split recovery did not preserve the original quote';
  END IF;
  pass := pass + 1;

  PERFORM public.decline_service_booking_quote(new_booking, active_quote, customer_user, 0, 'Please update the scope');
  BEGIN
    PERFORM public.send_service_quote(new_booking, provider_user, 1550, '[]', 'Updated offer', 7, false);
    RAISE EXCEPTION 'FAIL create endpoint revised a rejected quote';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'A quote already exists. Review its terms before sending again.' THEN RAISE; END IF;
  END;
  result := public.send_service_quote(new_booking, provider_user, 1550, '[]', 'Updated offer', 7, true);
  fresh_version := (result->'quote'->>'offer_version')::uuid;
  IF result->>'isRevision' <> 'true' OR result->>'notify' <> 'true'
    OR fresh_version IS NULL OR (result->'quote'->>'id')::uuid IS DISTINCT FROM active_quote
    OR NOT EXISTS (SELECT 1 FROM public.booking_quotes q WHERE q.id = active_quote
      AND q.revision_count = 1 AND q.customer_response IS NULL AND q.quoted_price = 1550) THEN
    RAISE EXCEPTION 'FAIL dashboard revision did not reuse the quote and update its version';
  END IF;
  pass := pass + 1;

  RESET ROLE;
  EXECUTE format('ALTER TABLE public.bookings ADD CONSTRAINT send_quote_fixture_force_failure CHECK (id <> %L::uuid OR status <> ''quote_sent'') NOT VALID', broken_booking);
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.send_service_quote(broken_booking, provider_user, 1800, '[]', 'Rollback test', 7, false);
    RAISE EXCEPTION 'FAIL expected the final booking step to fail';
  EXCEPTION WHEN check_violation THEN
    IF position('send_quote_fixture_force_failure' IN SQLERRM) = 0 THEN RAISE; END IF;
  END;
  IF EXISTS (SELECT 1 FROM public.booking_quotes q WHERE q.booking_id = broken_booking)
    OR NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = broken_booking
      AND b.status = 'submitted' AND b.quoted_price IS NULL) THEN
    RAISE EXCEPTION 'FAIL final-step failure left a partial quote send';
  END IF;
  pass := pass + 1;

  RAISE EXCEPTION 'SEND_SERVICE_QUOTE_RESULT pass=% fail=0', pass;
END
$suite$;
