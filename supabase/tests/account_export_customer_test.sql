DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  landlord_id uuid := gen_random_uuid();
  provider_profile_id uuid := gen_random_uuid();
  listing_id uuid;
  category_id uuid;
  service_type_id uuid;
  service_id uuid;
  provider_id uuid;
  own_booking uuid;
  other_booking uuid;
  building_id uuid;
  unit_id uuid;
  own_tenant uuid;
  other_tenant uuid;
  own_lease uuid;
  other_lease uuid;
  first_search uuid := '57a44fb4-32b4-4324-a26e-329cca6c1f14';
  last_search uuid := 'de40076d-007a-4785-9b52-a123040272a0';
  open_date timestamptz := '2025-02-06T21:00:00Z';
  close_date timestamptz := '2025-02-07T21:00:00Z';
  section text;
  snapshot jsonb;
  bounded jsonb;
  checks int := 0;
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (owner_id, 'customer-export-owner@example.invalid'), (other_id, 'customer-export-other@example.invalid'),
    (landlord_id, 'customer-export-landlord@example.invalid'), (provider_profile_id, 'customer-export-provider@example.invalid');
  INSERT INTO public.profiles (id, email, full_name)
  SELECT id, email, 'Synthetic account' FROM auth.users WHERE id IN (owner_id, other_id, landlord_id, provider_profile_id);

  INSERT INTO public.service_categories (slug, name, display_order)
  VALUES ('customer-export-suite', 'Export Suite Category', 9999) RETURNING id INTO category_id;
  INSERT INTO public.service_types (code, name, booking_flow)
  VALUES ('customer_export_suite', 'Export Suite Type', 'standard') RETURNING id INTO service_type_id;
  INSERT INTO public.services (category_id, service_type_id, slug, name)
  VALUES (category_id, service_type_id, 'customer-export-suite', 'Export Suite Service') RETURNING id INTO service_id;
  INSERT INTO public.service_providers (user_id, business_name, phone, email, is_active, account_status)
  VALUES (provider_profile_id, 'Confidential export fixture name', '+254711000002', 'private-export-contact@example.invalid', true, 'active')
  RETURNING id INTO provider_id;
  INSERT INTO public.listings (landlord_id, title, description, property_type, address, area, rent_amount, status)
  VALUES (landlord_id, 'Confidential export fixture title', 'Confidential export fixture description', 'apartment',
    'Confidential export fixture address', 'Kilimani', 28000, 'active') RETURNING id INTO listing_id;

  INSERT INTO public.saved_listings (user_id, listing_id, created_at, notes) VALUES
    (owner_id, listing_id, open_date, 'Confidential export fixture rental note'),
    (other_id, listing_id, open_date, 'Confidential export fixture other rental note');
  INSERT INTO public.saved_providers (user_id, provider_id, created_at, notes) VALUES
    (owner_id, provider_id, open_date, 'Confidential export fixture provider note'),
    (other_id, provider_id, open_date, 'Confidential export fixture other provider note');
  INSERT INTO public.search_alerts (user_id, email, name, bedrooms_min, created_at) VALUES
    (owner_id, 'private-export-contact@example.invalid', 'Confidential export fixture alert name', 2, open_date),
    (other_id, 'customer-export-other@example.invalid', 'Confidential export fixture other alert name', 8, open_date),
    (NULL, 'customer-export-owner@example.invalid', 'Unlinked alert', 9, open_date);
  INSERT INTO public.search_queries (id, user_id, query, results_count, created_at) VALUES
    (first_search, owner_id, 'Confidential export fixture search A', 1, open_date),
    (last_search, owner_id, 'Confidential export fixture search B', 2, open_date),
    (gen_random_uuid(), other_id, 'Confidential export fixture other search', 491, open_date),
    (gen_random_uuid(), owner_id, 'Confidential export fixture exact upper search', 492, close_date),
    (gen_random_uuid(), owner_id, 'Confidential export fixture before lower search', 493, open_date - interval '1 microsecond');
  INSERT INTO public.listing_waitlist (user_id, listing_id, email, phone, created_at) VALUES
    (owner_id, listing_id, 'customer-export-owner@example.invalid', '+254711000002', open_date),
    (other_id, listing_id, 'customer-export-other@example.invalid', '+254711000002', open_date);
  INSERT INTO public.inquiries (user_id, landlord_id, listing_id, name, phone, email, message, created_at) VALUES
    (owner_id, landlord_id, listing_id, 'Confidential export fixture sender', '+254711000002', 'private-export-contact@example.invalid', 'Confidential export fixture message', open_date),
    (other_id, landlord_id, listing_id, 'Confidential export fixture other sender', '+254711000002', 'private-export-contact@example.invalid', 'Confidential export fixture other message', open_date);
  INSERT INTO public.listing_inquiries (user_id, listing_id, name, phone, message, landlord_response, created_at) VALUES
    (owner_id, listing_id, 'Confidential export fixture listing sender', '+254711000002', 'Confidential export fixture listing message', 'Confidential export fixture response', open_date),
    (NULL, listing_id, 'Confidential export fixture anonymous sender', '+254711000002', 'Confidential export fixture anonymous message', 'Confidential export fixture response', open_date);

  INSERT INTO public.locations (user_id, address_line1, access_notes, is_saved, latitude, longitude, created_at) VALUES
    (owner_id, 'Confidential export fixture saved address', 'Confidential export fixture gate code', true, -1.23, 36.4, open_date),
    (owner_id, 'Confidential export fixture booking address', 'Confidential export fixture gate code', false, -1.24, 36.4, open_date),
    (other_id, 'Confidential export fixture other address', 'Confidential export fixture gate code', true, -1.25, 36.4, open_date);
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type,
    status, estimated_duration_minutes, agreed_price, customer_notes, provider_notes, created_at)
  VALUES (owner_id, provider_id, service_id, service_type_id, 'standard', 'submitted', 60, 3300,
    'Confidential export fixture customer notes', 'Confidential export fixture provider notes', open_date) RETURNING id INTO own_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type,
    status, estimated_duration_minutes, agreed_price, created_at)
  VALUES (other_id, provider_id, service_id, service_type_id, 'standard', 'submitted', 60, 4200,
    open_date) RETURNING id INTO other_booking;
  INSERT INTO public.booking_payments (booking_id, payer_id, provider_id, amount, platform_fee, provider_amount,
    mpesa_phone, mpesa_receipt_number, created_at)
  VALUES (own_booking, owner_id, provider_id, 3300, 300, 3000, '254711000002', 'QL12AB34CD', open_date),
    (other_booking, other_id, provider_id, 4200, 400, 3800, '254711000002', 'QL12AB34CE', open_date);
  INSERT INTO public.reviews (booking_id, reviewer_id, provider_id, service_id, rating, review_text, provider_response, created_at)
  VALUES (own_booking, owner_id, provider_id, service_id, '4', 'Confidential export fixture review', 'Confidential export fixture reply', open_date),
    (other_booking, other_id, provider_id, service_id, '2', 'Confidential export fixture other review', NULL, open_date);
  INSERT INTO public.booking_disputes (booking_id, reported_by, reported_by_role, dispute_type, description, evidence_urls, created_at)
  VALUES (own_booking, owner_id, 'customer', 'quality', 'Confidential export fixture dispute', '["https://private-export-attachment.example.invalid/issue"]', open_date);

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  INSERT INTO public.rental_applications (listing_id, full_name, phone, monthly_income, message)
  VALUES (listing_id, 'Confidential export fixture applicant', '+254711000002', 35000, 'Confidential export fixture application message');
  PERFORM set_config('request.jwt.claim.sub', other_id::text, true);
  INSERT INTO public.rental_applications (listing_id, full_name, phone, monthly_income, message)
  VALUES (listing_id, 'Confidential export fixture other applicant', '+254711000002', 65000, 'Confidential export fixture other application');
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO public.buildings (landlord_id, name, address, area, building_type)
  VALUES (landlord_id, 'Confidential export fixture property', 'Confidential export fixture house number', 'Kilimani', 'apartment') RETURNING id INTO building_id;
  INSERT INTO public.units (landlord_id, building_id, unit_number, unit_type, monthly_rent)
  VALUES (landlord_id, building_id, 'Confidential export fixture unit ID', '1br', 28000) RETURNING id INTO unit_id;
  INSERT INTO public.tenants (created_by, full_name, phone, user_id)
  VALUES (landlord_id, 'Confidential export fixture tenant', '+254711000002', owner_id) RETURNING id INTO own_tenant;
  INSERT INTO public.tenants (created_by, full_name, phone, user_id, email)
  VALUES (landlord_id, 'Confidential export fixture other tenant', '+254711000003', other_id, 'customer-export-owner@example.invalid') RETURNING id INTO other_tenant;
  INSERT INTO public.leases (unit_id, tenant_id, landlord_id, start_date, monthly_rent, lease_document_url, created_at)
  VALUES (unit_id, own_tenant, landlord_id, '2025-02-07', 28000, 'https://private-export-attachment.example.invalid', open_date) RETURNING id INTO own_lease;
  INSERT INTO public.leases (unit_id, tenant_id, landlord_id, start_date, monthly_rent, created_at)
  VALUES (unit_id, other_tenant, landlord_id, '2025-02-07', 48000, open_date) RETURNING id INTO other_lease;
  INSERT INTO public.payments (lease_id, amount, status, payment_type, payment_date, payment_method, mpesa_phone, mpesa_receipt, created_at) VALUES
    (own_lease, 28000, 'confirmed', 'rent', '2025-02-07', 'mpesa', '+254711000002', 'Confidential export fixture rent receipt', open_date),
    (other_lease, 48000, 'confirmed', 'rent', '2025-02-07', 'mpesa', '+254711000002', 'Confidential export fixture other rent receipt', open_date);
  INSERT INTO public.maintenance_requests (unit_id, tenant_id, landlord_id, title, category, description, assigned_phone, created_at) VALUES
    (unit_id, own_tenant, landlord_id, 'Confidential export fixture repair', 'plumbing', 'Confidential export fixture repair description', '+254711000002', open_date),
    (unit_id, other_tenant, landlord_id, 'Confidential export fixture other repair', 'electrical', 'Confidential export fixture repair description', '+254711000002', open_date);

  snapshot := public.account_export_customer(owner_id, NULL, NULL);
  FOREACH section IN ARRAY ARRAY['saved_rentals', 'saved_providers', 'rental_alerts', 'rental_waitlist',
    'saved_service_locations', 'service_bookings', 'service_payments', 'service_reviews', 'service_disputes',
    'rental_applications', 'tenancies', 'rent_payments', 'maintenance_requests'] LOOP
    IF jsonb_array_length(snapshot->section) IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'Export must include exactly one owned fixture in %', section;
    END IF;
    checks := checks + 1;
  END LOOP;
  IF jsonb_array_length(snapshot->'rental_inquiries') IS DISTINCT FROM 2
    OR jsonb_array_length(snapshot->'search_activity') IS DISTINCT FROM 4 THEN
    RAISE EXCEPTION 'Combined inquiries or all-date searches included unmatched subjects or skipped owned rows';
  END IF;
  checks := checks + 1;

  IF snapshot#>>'{tenancies,0,id}' <> own_lease::text OR snapshot#>>'{rent_payments,0,lease_id}' <> own_lease::text
    OR snapshot#>>'{maintenance_requests,0,category}' <> 'plumbing' OR snapshot#>>'{rental_applications,0,monthly_income}' <> '35000.00'
    OR snapshot#>>'{service_payments,0,booking_id}' <> own_booking::text OR snapshot#>>'{service_reviews,0,rating}' <> '4'
    OR snapshot#>>'{rental_alerts,0,bedrooms_min}' <> '2' THEN
    RAISE EXCEPTION 'Safe tenant, customer or alert fields do not match the subject’s own records';
  END IF;
  checks := checks + 1;

  IF snapshot::text ~ 'Confidential export fixture|example.invalid|254711000002|QL12AB34C|private-export-attachment|verification_token'
    OR snapshot::text LIKE '%' || other_booking::text || '%'
    OR snapshot::text LIKE '%' || other_lease::text || '%'
    OR snapshot::text LIKE '%' || landlord_id::text || '%'
    OR snapshot::text LIKE '%' || provider_profile_id::text || '%' THEN
    RAISE EXCEPTION 'Export exposed credentials, operational data, free text or another person’s identity';
  END IF;
  checks := checks + 1;

  bounded := public.account_export_customer(owner_id, open_date, close_date);
  IF jsonb_array_length(bounded->'search_activity') IS DISTINCT FROM 2
    OR bounded#>>'{search_activity,0,id}' <> last_search::text OR bounded#>>'{search_activity,1,id}' <> first_search::text THEN
    RAISE EXCEPTION 'Export dates must be inclusive/exclusive, with a stable ID tie-breaker';
  END IF;
  checks := checks + 1;

  FOR section IN SELECT jsonb_object_keys(snapshot) LOOP
    IF public.account_export_customer(gen_random_uuid(), NULL, NULL)->section IS DISTINCT FROM '[]'::jsonb THEN
      RAISE EXCEPTION 'An account without history should receive an empty array for %', section;
    END IF;
  END LOOP;
  checks := checks + 1;

  IF has_function_privilege('anon', 'public.account_export_customer(uuid,timestamptz,timestamptz)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.account_export_customer(uuid,timestamptz,timestamptz)', 'EXECUTE')
    OR has_function_privilege('service_role', 'public.account_export_customer(uuid,timestamptz,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Export projection can be called outside its dispatcher';
  END IF;
  checks := checks + 1;

  INSERT INTO public.search_queries (user_id, query, results_count, created_at)
  SELECT owner_id, 'history fixture', 0, open_date FROM generate_series(1, 1998);
  IF jsonb_array_length(public.account_export_customer(owner_id, open_date, close_date)->'search_activity') IS DISTINCT FROM 2000 THEN
    RAISE EXCEPTION 'Export rejected the documented maximum or silently clipped rows';
  END IF;
  checks := checks + 1;

  INSERT INTO public.search_queries (user_id, query, results_count, created_at)
  VALUES (owner_id, 'one row over the limit', 0, open_date);
  BEGIN
    PERFORM public.account_export_customer(owner_id, open_date, close_date);
    RAISE EXCEPTION 'Export silently truncated history beyond 2,000 rows';
  EXCEPTION WHEN program_limit_exceeded THEN
    checks := checks + 1;
  END;

  RAISE EXCEPTION 'ACCOUNT_EXPORT_CUSTOMER_RESULT pass=% fail=0', checks;
END;
$test$;
