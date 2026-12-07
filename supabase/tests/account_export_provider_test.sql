DO $$
DECLARE
  subject uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  customer uuid := gen_random_uuid();
  provider uuid;
  other_provider uuid;
  category uuid;
  service_type uuid;
  service uuid;
  location uuid;
  start_at constant timestamptz := '2026-01-12T21:00:00Z';
  until_at constant timestamptz := '2026-01-13T21:00:00Z';
  first_job uuid;
  second_job uuid;
  other_job uuid;
  export jsonb;
  aggregate_order uuid[];
  pass integer := 0;
BEGIN
  IF has_function_privilege('anon', 'public.account_export_provider(uuid,timestamptz,timestamptz)', 'execute')
    OR has_function_privilege('authenticated', 'public.account_export_provider(uuid,timestamptz,timestamptz)', 'execute')
    OR has_function_privilege('service_role', 'public.account_export_provider(uuid,timestamptz,timestamptz)', 'execute') THEN
    RAISE EXCEPTION 'The provider export helper is externally callable';
  END IF;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES
    (subject, 'export-provider-subject@test.invalid'), (other_owner, 'different-provider@test.invalid'),
    (customer, 'private-provider-customer@test.invalid');
  INSERT INTO public.profiles (id,email) VALUES
    (subject, 'export-provider-subject@test.invalid'), (other_owner, 'different-provider@test.invalid'),
    (customer, 'private-provider-customer@test.invalid');
  INSERT INTO public.user_roles (user_id, role, is_active) VALUES
    (subject, 'service_provider', true), (other_owner, 'service_provider', true), (customer, 'tenant', true);
  INSERT INTO public.service_providers (user_id, business_name, phone, email, profile_photo_url, tax_id, primary_location)
    VALUES (subject, 'My services', '+254711333444', 'export-provider-subject@test.invalid',
      'https://private-storage.test/provider', 'SECRET-TAX-REFERENCE', 'Secret precise address') RETURNING id INTO provider;
  INSERT INTO public.service_providers (user_id, business_name, phone)
    VALUES (other_owner, 'Other business', '+254722333444') RETURNING id INTO other_provider;
  INSERT INTO public.service_categories (slug, name, display_order)
    VALUES ('provider-export-fixture', 'Provider export fixture', 9999) RETURNING id INTO category;
  INSERT INTO public.service_types (code, name, booking_flow)
    VALUES ('provider_export_fixture', 'Provider export fixture', 'standard') RETURNING id INTO service_type;
  INSERT INTO public.services (category_id, service_type_id, slug, name)
    VALUES (category, service_type, 'provider-export-fixture', 'Provider export fixture') RETURNING id INTO service;
  INSERT INTO public.locations (user_id, address_line1, access_notes)
    VALUES (customer, 'Secret customer address', 'Secret customer access') RETURNING id INTO location;
  INSERT INTO public.provider_services (provider_id, service_id, is_active, capacity_scope, custom_pricing, created_at)
    VALUES (provider, service, true, 'per_service', '{"type":"fixed","amount":1500,"image_urls":["https://private-storage.test/price"],"description":"Secret service note"}', start_at - interval '1 month'),
           (other_provider, service, true, 'per_service', '{"type":"fixed","amount":9001}', start_at);
  INSERT INTO public.provider_service_areas (provider_id, service_id, area_type, area_name)
    VALUES (provider, service, 'county', 'Kiambu'), (other_provider, service, 'county', 'Other area');
  -- Production retains this deprecated table as read-only. Seed legacy rows
  -- for this rolled-back fixture and restore the guard before reading them.
  ALTER TABLE public.provider_availability DISABLE TRIGGER block_deprecated_availability_writes;
  INSERT INTO public.provider_availability (provider_id, day_of_week, start_time, end_time)
    VALUES (provider, 2, '09:00', '17:00'), (other_provider, 4, '10:00', '14:00');
  ALTER TABLE public.provider_availability ENABLE TRIGGER block_deprecated_availability_writes;
  INSERT INTO public.provider_availability_intervals (provider_id, available_from, available_to, recurrence_rule, is_exception)
    VALUES (provider, start_at - interval '1 month', start_at - interval '1 month' + interval '2 hours', 'FREQ=WEEKLY;BYDAY=MO', false),
           (provider, start_at - interval '5 minutes', start_at + interval '5 minutes', NULL, true),
           (provider, until_at, until_at + interval '10 minutes', 'Secret schedule note', true),
           (other_provider, start_at, start_at + interval '1 hour', NULL, false);

  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, service_location_id, created_at, customer_notes, provider_notes, metadata, payment_ref)
  VALUES (customer, provider, service, service_type, 'standard', 'submitted', location,
    start_at - interval '1 second', 'Secret customer note', 'Secret provider note', '{"private_payload":true}', 'SECRET-PAYMENT-REF');
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, service_location_id, created_at, customer_notes, provider_notes, metadata, payment_ref)
  VALUES (customer, provider, service, service_type, 'standard', 'submitted', location,
    start_at, 'Secret customer note', 'Secret provider note', '{"private_payload":true}', 'SECRET-RANGED-REF')
  RETURNING id INTO first_job;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, service_location_id, created_at)
  VALUES (customer, provider, service, service_type, 'standard', 'submitted', location, start_at)
  RETURNING id INTO second_job;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, service_location_id, created_at)
  VALUES (customer, provider, service, service_type, 'standard', 'submitted', location, until_at);
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, service_location_id, created_at)
  VALUES (customer, other_provider, service, service_type, 'standard', 'submitted', location, start_at)
  RETURNING id INTO other_job;

  INSERT INTO public.booking_quotes (booking_id, provider_id, quoted_price, status, created_at, description, customer_response, breakdown)
    VALUES (first_job, provider, 1500, 'sent', start_at, 'Secret quote note', 'Secret response note', '{"private_payload":true}'),
           (other_job, other_provider, 9001, 'sent', start_at, 'Secret other quote', NULL, NULL);
  INSERT INTO public.booking_payments (booking_id, payer_id, provider_id, amount, platform_fee, provider_amount, created_at, mpesa_phone, mpesa_checkout_request_id, idempotency_key)
    VALUES (first_job, customer, provider, 1500, 150, 1350, start_at, 'SECRET-MPESA-PHONE', 'SECRET-CHECKOUT', 'SECRET-IDEMPOTENCY'),
           (other_job, customer, other_provider, 9001, 100, 8901, start_at, 'SECRET-MPESA-OTHER-PHONE', 'SECRET-CHECKOUT-OTHER', 'SECRET-IDEMPOTENCY-OTHER');
  INSERT INTO public.provider_payouts (provider_id, amount, requested_at, mpesa_phone, bank_account, reference)
    VALUES (provider, 400, start_at, 'SECRET-PAYOUT-PHONE', 'SECRET-BANK', 'SECRET-INTERNAL-REFERENCE'),
           (provider, 700, until_at, NULL, NULL, NULL), (other_provider, 9001, start_at, NULL, NULL, NULL);

  export := public.account_export_provider(subject, start_at, until_at);
  IF export->'profile'->>'business_name' IS DISTINCT FROM 'My services' OR
     export->'profile'->>'email' IS DISTINCT FROM 'export-provider-subject@test.invalid' OR
     export->'services'->0->>'price_amount_kes' IS DISTINCT FROM '1500' OR
     export->'service_areas'->0->>'area_name' IS DISTINCT FROM 'Kiambu' OR
     export->'weekly_availability'->0->>'day_of_week' IS DISTINCT FROM '2' OR
     jsonb_array_length(export->'availability_intervals') <> 2 OR
     export->'availability_intervals'->0->>'recurrence_rule' IS DISTINCT FROM 'FREQ=WEEKLY;BYDAY=MO' OR
     jsonb_array_length(export->'services') <> 1 OR jsonb_array_length(export->'service_areas') <> 1 OR
     jsonb_array_length(export->'weekly_availability') <> 1 THEN
    RAISE EXCEPTION 'Provider configuration was filtered by activity range, left out or mixed across accounts';
  END IF;
  pass := pass + 1;

  SELECT array_agg((item->>'id')::uuid ORDER BY position) INTO aggregate_order
  FROM jsonb_array_elements(export->'bookings') WITH ORDINALITY AS entries(item, position);
  IF aggregate_order IS DISTINCT FROM ARRAY[least(first_job, second_job), greatest(first_job, second_job)]
    OR jsonb_array_length(export->'quotes') <> 1 OR export->'quotes'->0->>'quoted_price' IS DISTINCT FROM '1500.00'
    OR jsonb_array_length(export->'earnings') <> 1 OR export->'earnings'->0->>'provider_amount' IS DISTINCT FROM '1350.00'
    OR jsonb_array_length(export->'payouts') <> 1 OR export->'payouts'->0->>'amount' IS DISTINCT FROM '400.00' THEN
    RAISE EXCEPTION 'Provider activity boundaries, deterministic sort, record ownership or financial amounts disagree';
  END IF;
  pass := pass + 1;

  IF export::text ~* 'secret|private_payload|private-storage|different-provider'
    OR position(customer::text IN export::text) > 0 OR position(other_owner::text IN export::text) > 0
    OR position(location::text IN export::text) > 0 OR position(other_provider::text IN export::text) > 0
    OR position(other_job::text IN export::text) > 0 THEN
    RAISE EXCEPTION 'A third-party identity, address, free text, hidden payload or sensitive financial reference was exported';
  END IF;
  pass := pass + 1;

  export := public.account_export_provider(subject, NULL, NULL);
  IF jsonb_array_length(export->'bookings') <> 4 OR jsonb_array_length(export->'payouts') <> 2
    OR jsonb_array_length(export->'availability_intervals') <> 3
    OR export->'availability_intervals'->2->>'recurrence_rule' IS NOT NULL THEN
    RAISE EXCEPTION 'Complete provider download omitted owned history or exposed a malformed schedule';
  END IF;
  export := public.account_export_provider(customer, NULL, NULL);
  IF export IS DISTINCT FROM '{"profile":null,"services":[],"service_areas":[],"weekly_availability":[],"availability_intervals":[],"bookings":[],"quotes":[],"earnings":[],"payouts":[]}'::jsonb THEN
    RAISE EXCEPTION 'An account without a provider profile obtained provider data';
  END IF;
  pass := pass + 1;

  INSERT INTO public.provider_payouts (provider_id, amount, requested_at)
    SELECT provider, 1, start_at - interval '1 month' FROM generate_series(1, 2000);
  BEGIN
    PERFORM public.account_export_provider(subject, NULL, NULL);
    RAISE EXCEPTION 'Too many provider records were silently truncated';
  EXCEPTION WHEN program_limit_exceeded THEN NULL;
  END;
  export := public.account_export_provider(subject, start_at, until_at);
  IF jsonb_array_length(export->'payouts') <> 1 THEN
    RAISE EXCEPTION 'A narrower provider export could not recover from the record cap';
  END IF;
  pass := pass + 1;

  RAISE EXCEPTION 'ACCOUNT_EXPORT_PROVIDER_RESULT pass=% fail=0', pass;
END;
$$;
