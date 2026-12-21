-- =============================================================================
-- Find My Home: sale/rent invariants, private leads and intent-aware alerts
-- =============================================================================
-- Fixtures live inside this DO block. The closing RAISE rolls them back after
-- reporting the verdict to scripts/ci/run-sql-suites.mjs.
-- =============================================================================

DO $FMH$
DECLARE
  checks integer := 0;
  v_owner uuid := gen_random_uuid();
  v_applicant uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_stranger uuid := gen_random_uuid();
  v_owner_email text := 'fmh-owner-' || gen_random_uuid()::text || '@test.invalid';
  v_admin_email text := 'fmh-admin-' || gen_random_uuid()::text || '@test.invalid';
  v_stranger_email text := 'fmh-stranger-' || gen_random_uuid()::text || '@test.invalid';
  v_applicant_email text := 'fmh-applicant-' || gen_random_uuid()::text || '@test.invalid';
  v_owner_phone text := '+254799001001';
  v_rent uuid := gen_random_uuid();
  v_sale uuid := gen_random_uuid();
  v_large_sale uuid := gen_random_uuid();
  v_land uuid := gen_random_uuid();
  v_commercial_land uuid := gen_random_uuid();
  v_archived uuid := gen_random_uuid();
  v_paused uuid := gen_random_uuid();
  v_rent_alert uuid;
  v_weekly_rent_alert uuid;
  v_sale_alert uuid;
  v_large_alert uuid;
  v_lead uuid;
  v_property_lead uuid;
  v_rental_application uuid;
  v_listing_inquiry uuid;
  v_inquiry uuid;
  v_phone_variants text[] := ARRAY[
    '0700000995', '700000995', '254700000995', '+254700000995',
    '00254700000995', '+254 700 000 995', '0700 000 995',
    '+254 (700) 000-995', '00 254 700 000 995', '0700-000-995',
    '+254 700 000 995'
  ];
  v_answer jsonb;
  v_request jsonb;
  v_legacy_digest bytea;
  v_count integer;
  v_stage text := 'fixtures';
  v_policy_summary text;
  v_index integer;
  v_email text;
  v_phone text;
BEGIN
  -- The CI auth schema does not provision Supabase's managed confirmation
  -- columns. Alert enrollment uses them as proof of contact ownership.
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text;

  INSERT INTO auth.users (id, email, phone, email_confirmed_at, phone_confirmed_at) VALUES
    (v_owner, v_owner_email, v_owner_phone, statement_timestamp(), statement_timestamp()),
    (v_applicant, v_applicant_email, NULL, statement_timestamp(), NULL),
    (v_admin, v_admin_email, NULL, statement_timestamp(), NULL),
    (v_stranger, v_stranger_email, NULL, statement_timestamp(), NULL);
  INSERT INTO public.profiles (id, email, phone, full_name) VALUES
    (v_owner, v_owner_email, v_owner_phone, 'Journey Owner'),
    (v_applicant, v_applicant_email, NULL, 'Journey Applicant'),
    (v_admin, v_admin_email, NULL, 'Journey Admin'),
    (v_stranger, v_stranger_email, NULL, 'Journey Stranger');
  INSERT INTO public.user_roles (user_id, role, is_active, is_verified)
  VALUES (v_admin, 'admin', true, true);

  INSERT INTO public.listings
    (id, landlord_id, title, description, property_type, address, area, city,
     rent_amount, currency, status, published_at)
  VALUES
    (v_rent, v_owner, 'Legacy rental', 'Existing rental behavior', 'apartment',
     '1 Test Road', 'Kilimani', 'Nairobi', 50000, 'KES', 'active', statement_timestamp()),
    (v_paused, v_owner, 'Paused rental', 'Closed rental behavior', 'apartment',
     '2 Test Road', 'Kilimani', 'Nairobi', 45000, 'KES', 'paused', statement_timestamp());

  INSERT INTO public.listings
    (id, landlord_id, title, description, property_type, address, area, city,
     intent, rent_amount, sale_price, deposit_months, deposit_amount, service_charge,
     rent_negotiable, payment_methods, rent_includes, currency, status, published_at)
  VALUES
    (v_sale, v_owner, 'Family house for sale', 'Sale pricing behavior', 'house',
     '3 Test Road', 'Kilimani', 'Nairobi', 'sale', 999, 50000, 3, 10000, 500,
     true, ARRAY['mpesa'], ARRAY['water'], 'KES', 'active', statement_timestamp()),
    (v_large_sale, v_owner, 'Large budget home', 'Numeric sale pricing', 'house',
     '4 Test Road', 'Nakuru', 'Nakuru', 'sale', 0, 10000000000,
     NULL, NULL, NULL, false, '{}', '{}', 'KES', 'active', statement_timestamp()),
    (v_archived, v_owner, 'Archived sale', 'Archived sales stay private', 'house',
     '5 Test Road', 'Kilimani', 'Nairobi', 'sale', 0, 75000,
     NULL, NULL, NULL, false, '{}', '{}', 'KES', 'archived', statement_timestamp());

  -- Existing rows and omitted intent remain rentals; sale writes derive all
  -- legacy rental pricing fields instead of trusting the client.
  IF NOT EXISTS (SELECT 1 FROM public.listings WHERE id = v_rent
      AND intent = 'rent' AND rent_amount = 50000 AND sale_price IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.listings WHERE id = v_sale
      AND intent = 'sale' AND rent_amount = 0 AND sale_price = 50000
      AND deposit_months IS NULL AND deposit_amount IS NULL AND service_charge IS NULL
      AND rent_negotiable IS FALSE AND payment_methods = '{}'::text[]
      AND rent_includes = '{}'::text[])
    OR NOT EXISTS (SELECT 1 FROM public.listings WHERE id = v_large_sale
      AND sale_price = 10000000000 AND rent_amount = 0)
  THEN RAISE EXCEPTION 'Legacy rent defaults or sale price derivation failed'; END IF;
  checks := checks + 1;

  BEGIN
    INSERT INTO public.listings
      (landlord_id, title, description, property_type, address, area,
       intent, rent_amount, sale_price, status)
    VALUES (v_owner, 'Missing sale price', 'Must not publish', 'house', '6 Test Road',
      'Kilimani', 'sale', 0, NULL, 'active');
    RAISE EXCEPTION 'An active sale without a positive price was accepted';
  EXCEPTION WHEN invalid_parameter_value OR check_violation THEN NULL;
  END;
  checks := checks + 1;

  INSERT INTO public.listings
    (id, landlord_id, title, description, property_type, listing_category,
     address, area, intent, rent_amount, sale_price, bedrooms, bathrooms,
     floor_level, total_floors, year_built, furnishing, parking, parking_spaces, status)
  VALUES
    (v_land, v_owner, 'Residential plot', 'NULL category remains residential', 'land', NULL,
     '7 Test Road', 'Naivasha', 'sale', 999, 2500000, 4, 3,
     '8', 12, 1999, 'fully_furnished', 'garage', 4, 'active'),
    (v_commercial_land, v_owner, 'Commercial plot', 'Commercial land keeps rental support', 'land', 'commercial',
     '8 Test Road', 'Naivasha', 'rent', 5000, NULL, 1, 1,
     NULL, NULL, NULL, 'unfurnished', 'none', 0, 'active');

  IF NOT EXISTS (SELECT 1 FROM public.listings WHERE id = v_land
      AND intent = 'sale' AND rent_amount = 0 AND bedrooms = 0 AND bathrooms = 0
      AND floor_level IS NULL AND total_floors IS NULL AND year_built IS NULL
      AND furnishing = 'unfurnished' AND parking = 'none' AND parking_spaces = 0)
    OR NOT EXISTS (SELECT 1 FROM public.listings WHERE id = v_commercial_land
      AND intent = 'rent' AND rent_amount = 5000 AND sale_price IS NULL)
  THEN RAISE EXCEPTION 'Residential land normalization or commercial land compatibility failed'; END IF;
  checks := checks + 1;

  BEGIN
    INSERT INTO public.listings
      (landlord_id, title, description, property_type, listing_category,
       address, area, intent, rent_amount, status)
    VALUES (v_owner, 'Invalid rental plot', 'Residential land is sale only', 'land', 'residential',
      '9 Test Road', 'Naivasha', 'rent', 1000, 'draft');
    RAISE EXCEPTION 'Residential rental land was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  checks := checks + 1;

  -- The public view exposes sale pricing for visible rows but never leaks an
  -- archived row. The canonical table projection remains readable to search.
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE anon;
  SELECT count(*) INTO v_count FROM public.listings_public
  WHERE id IN (v_sale, v_archived);
  IF v_count <> 1
    OR NOT EXISTS (SELECT 1 FROM public.listings_public WHERE id = v_sale
      AND intent = 'sale' AND sale_price = 50000)
    OR EXISTS (SELECT 1 FROM public.listings_public WHERE id = v_archived)
  THEN RAISE EXCEPTION 'Sale visibility or archived privacy failed'; END IF;
  EXECUTE 'SELECT count(*) FROM (SELECT id, intent, sale_price, rent_amount FROM public.listings) projection'
    INTO v_count;
  RESET ROLE;
  checks := checks + 1;

  -- A real applicant cannot open rental engagement on a sale row; both legacy
  -- inquiry tables also reject inactive rows. Keep the authenticated role
  -- active for every insert so these exercise RLS and column privileges rather
  -- than the migration owner's bypass privileges.
  PERFORM set_config('request.jwt.claim.sub', v_applicant::text, true);
  SET LOCAL ROLE authenticated;
  v_stage := 'negative rental/sale engagement inserts';
  BEGIN
    INSERT INTO public.rental_applications (listing_id, full_name, phone)
    VALUES (v_sale, 'Journey Applicant', '+254700000999');
    RAISE EXCEPTION 'A rental application was accepted for a sale listing';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    INSERT INTO public.listing_inquiries (listing_id, name, phone, message)
    VALUES (v_sale, 'Buyer', '+254700000998', 'Please contact the team');
    RAISE EXCEPTION 'A legacy listing inquiry was accepted for a sale listing';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    INSERT INTO public.listing_inquiries (listing_id, name, phone, message)
    VALUES (v_paused, 'Tenant', '+254700000998', 'Please contact me');
    RAISE EXCEPTION 'A legacy listing inquiry was accepted for a paused listing';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    INSERT INTO public.inquiries (listing_id, landlord_id, name, email, phone, message)
    VALUES (v_sale, v_owner, 'Buyer', 'buyer@test.invalid', '+254700000998', 'Please contact the team');
    RAISE EXCEPTION 'An inquiry was accepted for a sale listing';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    INSERT INTO public.inquiries (listing_id, landlord_id, name, email, phone, message)
    VALUES (v_paused, v_owner, 'Tenant', 'tenant@test.invalid', '+254700000998', 'Please contact me');
    RAISE EXCEPTION 'An inquiry was accepted for a paused listing';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  -- Positive controls: the new guards do not disable legitimate rental leads.
  v_stage := 'positive rental application insert';
  INSERT INTO public.rental_applications (listing_id, full_name, phone)
  VALUES (v_rent, 'Journey Applicant', '+254700000997')
  RETURNING id INTO v_rental_application;
  v_stage := 'positive listing inquiry insert';
  INSERT INTO public.listing_inquiries (listing_id, name, phone, message)
  VALUES (v_rent, 'Tenant', '+254700000997', 'I would like to rent this home')
  RETURNING id INTO v_listing_inquiry;
  v_stage := 'positive legacy inquiry insert';
  INSERT INTO public.inquiries (listing_id, landlord_id, name, email, phone, message)
  VALUES (v_rent, v_owner, 'Tenant', 'tenant@test.invalid', '+254700000997', 'I would like to rent this home')
  RETURNING id INTO v_inquiry;
  IF v_rental_application IS NULL OR v_listing_inquiry IS NULL OR v_inquiry IS NULL THEN
    RAISE EXCEPTION 'A legitimate rental engagement insert failed';
  END IF;
  RESET ROLE;
  checks := checks + 1;

  v_stage := 'owner ordinary response updates';
  -- A landlord can still perform ordinary response work. Repointing that same
  -- row to a sale or paused listing must fail even though the landlord owns
  -- both the old and new listings and has the underlying UPDATE privilege.
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.listing_inquiries
    SET status = 'read', landlord_response = 'I will contact you'
    WHERE id = v_listing_inquiry;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Listing inquiry response fixture did not update one row'; END IF;
  UPDATE public.inquiries
    SET status = 'viewed', landlord_notes = 'Called the tenant'
    WHERE id = v_inquiry;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Inquiry response fixture did not update one row'; END IF;
  UPDATE public.rental_applications
    SET status = 'reviewing', landlord_notes = 'Reviewing application'
    WHERE id = v_rental_application;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Rental application response fixture did not update one row'; END IF;

  BEGIN
    v_stage := 'owner listing-inquiry sale repoint';
    UPDATE public.listing_inquiries SET listing_id = v_sale WHERE id = v_listing_inquiry;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count <> 1 THEN RAISE EXCEPTION 'Listing inquiry sale repoint fixture did not update one row'; END IF;
    RAISE EXCEPTION 'A landlord repointed a listing inquiry to a sale';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    v_stage := 'owner listing-inquiry paused repoint';
    UPDATE public.listing_inquiries SET listing_id = v_paused WHERE id = v_listing_inquiry;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count <> 1 THEN RAISE EXCEPTION 'Listing inquiry paused repoint fixture did not update one row'; END IF;
    RAISE EXCEPTION 'A landlord repointed a listing inquiry to a paused listing';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    v_stage := 'owner legacy-inquiry sale repoint';
    UPDATE public.inquiries SET listing_id = v_sale WHERE id = v_inquiry;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count <> 1 THEN RAISE EXCEPTION 'Inquiry sale repoint fixture did not update one row'; END IF;
    RAISE EXCEPTION 'A landlord repointed an inquiry to a sale';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    v_stage := 'owner legacy-inquiry paused repoint';
    UPDATE public.inquiries SET listing_id = v_paused WHERE id = v_inquiry;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count <> 1 THEN RAISE EXCEPTION 'Inquiry paused repoint fixture did not update one row'; END IF;
    RAISE EXCEPTION 'A landlord repointed an inquiry to a paused listing';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  RESET ROLE;

  IF NOT EXISTS (SELECT 1 FROM public.listing_inquiries WHERE id = v_listing_inquiry
      AND listing_id = v_rent AND status = 'read' AND landlord_response = 'I will contact you')
    OR NOT EXISTS (SELECT 1 FROM public.inquiries WHERE id = v_inquiry
      AND listing_id = v_rent AND status = 'viewed' AND landlord_notes = 'Called the tenant')
    OR NOT EXISTS (SELECT 1 FROM public.rental_applications WHERE id = v_rental_application
      AND listing_id = v_rent AND status = 'reviewing' AND landlord_notes = 'Reviewing application')
  THEN RAISE EXCEPTION 'A rejected repoint changed history or an ordinary response update failed'; END IF;
  checks := checks + 1;

  -- The application guard also covers a maintenance/service-role writer with
  -- no JWT. Its older BEFORE UPDATE trigger deliberately permits that writer,
  -- so this isolates the new listing-intent boundary.
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE service_role;
  v_stage := 'service-role rental-application sale repoint';
  BEGIN
    UPDATE public.rental_applications SET listing_id = v_sale WHERE id = v_rental_application;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count <> 1 THEN RAISE EXCEPTION 'Service-role sale repoint fixture did not update one row'; END IF;
    RAISE EXCEPTION 'A service-role writer repointed an application to a sale';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    v_stage := 'service-role rental-application paused repoint';
    UPDATE public.rental_applications SET listing_id = v_paused WHERE id = v_rental_application;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count <> 1 THEN RAISE EXCEPTION 'Service-role paused repoint fixture did not update one row'; END IF;
    RAISE EXCEPTION 'A service-role writer repointed an application to a paused listing';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.rental_applications WHERE id = v_rental_application
      AND listing_id = v_rent AND status = 'reviewing')
  THEN RAISE EXCEPTION 'A service-role repoint changed rental application history'; END IF;
  checks := checks + 1;

  -- Waitlists remain valid for unavailable rentals, but never for sales. The
  -- current confirmed-delivery path must enqueue rental work, not the legacy
  -- direct notification trigger replaced by repository main.
  BEGIN
    INSERT INTO public.listing_waitlist (listing_id, user_id, email)
    VALUES (v_sale, v_applicant, 'sale-waitlist@test.invalid');
    RAISE EXCEPTION 'A sale listing waitlist entry was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  SET LOCAL ROLE service_role;
  v_answer := public.join_listing_waitlist(v_sale, 'sale-rpc@test.invalid', v_applicant);
  RESET ROLE;
  IF v_answer->>'status' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'The waitlist enrollment RPC accepted a sale listing';
  END IF;
  INSERT INTO public.listing_waitlist
    (listing_id, user_id, email, cycle_id, email_confirmed_at)
  VALUES (v_paused, v_applicant, 'rental-waitlist@test.invalid',
    gen_random_uuid(), statement_timestamp());
  UPDATE public.listings SET status = 'active' WHERE id = v_paused;
  IF NOT EXISTS (SELECT 1 FROM public.listing_waitlist
      WHERE listing_id = v_paused AND email = 'rental-waitlist@test.invalid'
        AND is_active = true AND notified_at IS NULL)
    OR (SELECT count(*) FROM public.listing_waitlist_delivery job
      JOIN public.listing_waitlist entry ON entry.id = job.entry_id
      WHERE entry.listing_id = v_paused
        AND job.kind IN ('available_email','available_in_app')
        AND job.status = 'queued') <> 2
  THEN RAISE EXCEPTION 'Inactive rental waitlist or confirmed activation delivery failed'; END IF;
  checks := checks + 1;

  IF has_table_privilege('anon', 'public.home_journey_leads', 'SELECT')
    OR has_table_privilege('anon', 'public.home_journey_leads', 'INSERT')
    OR has_table_privilege('authenticated', 'public.home_journey_leads', 'SELECT')
    OR has_table_privilege('authenticated', 'public.home_journey_leads', 'INSERT')
    OR has_table_privilege('authenticated', 'public.home_journey_leads', 'UPDATE')
    OR has_table_privilege('service_role', 'public.home_journey_leads', 'SELECT')
    OR has_table_privilege('service_role', 'public.home_journey_leads', 'INSERT')
    OR has_table_privilege('service_role', 'public.home_journey_leads', 'UPDATE')
    OR has_function_privilege('anon', 'public.home_journey_canonical_phone(text)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.home_journey_canonical_phone(text)', 'EXECUTE')
    OR has_function_privilege('service_role', 'public.home_journey_canonical_phone(text)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.submit_home_journey_lead(jsonb)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.submit_home_journey_lead(jsonb)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.list_home_journey_leads(uuid,text,integer,timestamptz,uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.get_home_journey_lead(uuid,uuid)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.submit_home_journey_lead(jsonb)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.list_home_journey_leads(uuid,text,integer,timestamptz,uuid)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.get_home_journey_lead(uuid,uuid)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.update_home_journey_lead(uuid,uuid,text,text,text)', 'EXECUTE')
  THEN RAISE EXCEPTION 'Home journey lead table or RPC privileges are unsafe'; END IF;
  checks := checks + 1;

  SET LOCAL ROLE service_role;
  v_answer := public.submit_home_journey_lead(jsonb_build_object(
    'lead_type', 'search', 'intent', 'rent', 'name', 'Rental Seeker',
    'email', 'rental-seeker@test.invalid',
    'criteria', jsonb_build_object('intent', 'rent', 'location', 'nairobi', 'timeline', 'asap')));
  v_lead := (v_answer->>'id')::uuid;
  v_answer := public.submit_home_journey_lead(jsonb_build_object(
    'lead_type', 'property', 'intent', 'sale', 'listing_id', v_sale,
    'name', 'House Buyer', 'phone', '0700 000 996',
    'criteria', jsonb_build_object('intent', 'sale', 'location', 'nairobi')));
  v_property_lead := (v_answer->>'id')::uuid;
  IF v_lead IS NULL OR v_property_lead IS NULL
    OR public.submit_home_journey_lead('{"lead_type":"property","intent":"sale","listing_id":"not-a-uuid","name":"Bad UUID","email":"bad@test.invalid"}'::jsonb)->>'status' IS DISTINCT FROM 'invalid'
    OR public.submit_home_journey_lead(jsonb_build_object('lead_type', 'search', 'intent', 'rent',
      'name', 'Bare International', 'email', 'bare-international@test.invalid',
      'phone', '14155552671'))->>'status' IS DISTINCT FROM 'invalid'
    OR public.submit_home_journey_lead(jsonb_build_object('lead_type', 'search', 'intent', 'rent',
      'name', 'Invalid International Prefix', 'email', 'invalid-prefix@test.invalid',
      'phone', '+00254712345678'))->>'status' IS DISTINCT FROM 'invalid'
    OR public.submit_home_journey_lead(jsonb_build_object('lead_type', 'search', 'intent', 'rent',
      'name', 'Invalid Phone Formatting', 'email', 'invalid-formatting@test.invalid',
      'phone', E'0712\t345678'))->>'status' IS DISTINCT FROM 'invalid'
    OR public.submit_home_journey_lead(jsonb_build_object('lead_type', 'property', 'intent', 'rent',
      'listing_id', v_sale, 'name', 'Wrong Intent', 'email', 'wrong@test.invalid'))->>'status' IS DISTINCT FROM 'invalid'
    OR public.submit_home_journey_lead(jsonb_build_object('lead_type', 'property', 'intent', 'sale',
      'listing_id', v_archived, 'name', 'Archived Buyer', 'email', 'archived@test.invalid'))->>'status' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'Lead submission validation or creation failed'; END IF;
  RESET ROLE;

  IF NOT EXISTS (SELECT 1 FROM public.home_journey_leads WHERE id = v_lead
      AND lead_type = 'search' AND intent = 'rent' AND listing_id IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.home_journey_leads WHERE id = v_property_lead
      AND lead_type = 'property' AND intent = 'sale' AND listing_id = v_sale
      AND phone = '+254700000996')
  THEN RAISE EXCEPTION 'Submitted lead data was not preserved correctly'; END IF;
  checks := checks + 1;

  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM 1 FROM public.list_home_journey_leads(v_stranger, 'all');
    RAISE EXCEPTION 'A non-admin listed private home journey leads';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.get_home_journey_lead(v_stranger, v_property_lead);
    RAISE EXCEPTION 'A non-admin read a private home journey lead';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.update_home_journey_lead(v_stranger, v_property_lead, 'new', 'closed', NULL);
    RAISE EXCEPTION 'A non-admin updated a private home journey lead';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  SELECT count(*) INTO v_count FROM public.list_home_journey_leads(v_admin, 'all');
  SELECT email, phone INTO v_email, v_phone FROM public.get_home_journey_lead(v_admin, v_property_lead);
  IF v_count < 2 OR v_email IS NOT NULL OR v_phone IS DISTINCT FROM '+254700000996'
    OR public.update_home_journey_lead(v_admin, v_property_lead, 'new', 'in_progress', 'Call the buyer')->>'status' IS DISTINCT FROM 'saved'
    OR public.update_home_journey_lead(v_admin, v_property_lead, 'new', 'closed', NULL)->>'status' IS DISTINCT FROM 'changed'
    OR public.update_home_journey_lead(v_admin, v_property_lead, 'in_progress', 'in_progress', 'Call the buyer')->>'status' IS DISTINCT FROM 'unchanged'
  THEN RAISE EXCEPTION 'Admin lead queue, detail projection or optimistic update failed'; END IF;
  RESET ROLE;

  IF NOT EXISTS (SELECT 1 FROM public.home_journey_leads WHERE id = v_property_lead
      AND status = 'in_progress' AND admin_notes = 'Call the buyer')
    OR (SELECT count(*) FROM public.audit_log WHERE entity_id = v_property_lead
      AND entity_type = 'home_journey_lead' AND action = 'home_journey_lead_updated') <> 1
  THEN RAISE EXCEPTION 'Lead update or its audit event was not recorded exactly once'; END IF;
  checks := checks + 1;

  -- The daily contact limit applies across different email addresses and
  -- equivalent phone formats. New rows store the canonical E.164 key.
  SET LOCAL ROLE service_role;
  FOR v_index IN 1..10 LOOP
    v_answer := public.submit_home_journey_lead(jsonb_build_object(
      'lead_type', 'search', 'intent', 'rent', 'name', 'Rate Limit ' || v_index,
      'email', 'rate-limit-' || v_index || '@test.invalid',
      'phone', v_phone_variants[v_index]));
    IF v_answer->>'status' IS DISTINCT FROM 'created' THEN
      RAISE EXCEPTION 'A lead within the daily contact limit was rejected for variant %', v_index;
    END IF;
  END LOOP;
  v_answer := public.submit_home_journey_lead(jsonb_build_object(
    'lead_type', 'search', 'intent', 'rent', 'name', 'Rate Limit 11',
    'email', 'rate-limit-11@test.invalid', 'phone', v_phone_variants[11]));
  RESET ROLE;
  IF v_answer->>'status' IS DISTINCT FROM 'rate_limited' THEN
    RAISE EXCEPTION 'The shared canonical-phone daily contact limit was not enforced';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.home_journey_leads
      WHERE email = 'rate-limit-1@test.invalid' AND phone = '+254700000995')
    OR NOT EXISTS (SELECT 1 FROM public.home_journey_leads
      WHERE email = 'rate-limit-6@test.invalid' AND phone = '+254700000995')
  THEN RAISE EXCEPTION 'A formatted phone was not stored in canonical form'; END IF;

  -- Simulate a pre-canonicalization row. Counting only the stored text would
  -- see nine matching rows and incorrectly allow this twelfth submission.
  UPDATE public.home_journey_leads SET phone = '0700 000 995'
    WHERE email = 'rate-limit-1@test.invalid';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Legacy phone fixture did not update one row'; END IF;
  SET LOCAL ROLE service_role;
  v_answer := public.submit_home_journey_lead(jsonb_build_object(
    'lead_type', 'search', 'intent', 'rent', 'name', 'Rate Limit 12',
    'email', 'rate-limit-12@test.invalid', 'phone', '254700000995'));
  RESET ROLE;
  IF v_answer->>'status' IS DISTINCT FROM 'rate_limited' THEN
    RAISE EXCEPTION 'A legacy formatted phone escaped the canonical contact limit';
  END IF;
  checks := checks + 1;

  -- Alert enrollment: omitted intent is rent, numeric sale budgets exceed the
  -- old integer range, and a sale request can never consume a legacy rent digest.
  v_request := jsonb_build_object('email', v_owner_email, 'notify_email', true,
    'frequency', 'daily', 'price_min', 40000, 'price_max', 60000, 'source', 'manual');
  SET LOCAL ROLE service_role;
  v_answer := public.create_search_alert(v_request, v_owner);
  v_rent_alert := (v_answer->>'id')::uuid;
  IF v_answer->>'status' IS DISTINCT FROM 'created' OR v_rent_alert IS NULL
    OR NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = v_rent_alert AND intent = 'rent')
  THEN RAISE EXCEPTION 'Legacy alert enrollment did not default to rent'; END IF;
  RESET ROLE;
  checks := checks + 1;

  SELECT sha256(convert_to(jsonb_build_array(
    alert.user_id, alert.email, alert.phone, alert.notify_email, alert.notify_sms,
    alert.frequency, alert.name, alert.areas, alert.property_types,
    alert.bedrooms_min, alert.bedrooms_max, alert.price_min::integer, alert.price_max::integer,
    alert.verified_only, alert.available_now, alert.source, alert.source_listing_id,
    alert.search_query, alert.has_tour, alert.browse_filters)::text, 'UTF8'))
  INTO v_legacy_digest FROM public.search_alerts alert WHERE alert.id = v_rent_alert;
  UPDATE public.search_alerts SET enrollment_digest = v_legacy_digest WHERE id = v_rent_alert;
  SET LOCAL ROLE service_role;
  v_answer := public.create_search_alert(v_request, v_owner);
  IF v_answer->>'status' IS DISTINCT FROM 'duplicate'
    OR v_answer->>'id' IS DISTINCT FROM v_rent_alert::text
    OR NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = v_rent_alert
      AND enrollment_digest IS DISTINCT FROM v_legacy_digest)
  THEN RAISE EXCEPTION 'A legacy rental digest was not deduplicated and upgraded'; END IF;
  RESET ROLE;
  checks := checks + 1;

  v_request := v_request || jsonb_build_object('frequency', 'weekly');
  SET LOCAL ROLE service_role;
  v_answer := public.create_search_alert(v_request, v_owner);
  v_weekly_rent_alert := (v_answer->>'id')::uuid;
  RESET ROLE;
  SELECT sha256(convert_to(jsonb_build_array(
    alert.user_id, alert.email, alert.phone, alert.notify_email, alert.notify_sms,
    alert.frequency, alert.name, alert.areas, alert.property_types,
    alert.bedrooms_min, alert.bedrooms_max, alert.price_min::integer, alert.price_max::integer,
    alert.verified_only, alert.available_now, alert.source, alert.source_listing_id,
    alert.search_query, alert.has_tour, alert.browse_filters)::text, 'UTF8'))
  INTO v_legacy_digest FROM public.search_alerts alert WHERE alert.id = v_weekly_rent_alert;
  UPDATE public.search_alerts SET enrollment_digest = v_legacy_digest WHERE id = v_weekly_rent_alert;
  SET LOCAL ROLE service_role;
  v_answer := public.create_search_alert(v_request || '{"intent":"sale"}'::jsonb, v_owner);
  v_sale_alert := (v_answer->>'id')::uuid;
  IF v_answer->>'status' IS DISTINCT FROM 'created' OR v_sale_alert IS NULL
    OR v_sale_alert = v_weekly_rent_alert
    OR NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = v_sale_alert AND intent = 'sale')
  THEN RAISE EXCEPTION 'A sale alert consumed a legacy rental identity'; END IF;

  v_answer := public.create_search_alert(v_request || jsonb_build_object(
    'intent', 'sale', 'source', 'find_my_home',
    'price_min', 8000000000, 'price_max', 12000000000), v_owner);
  v_large_alert := (v_answer->>'id')::uuid;
  IF v_answer->>'status' IS DISTINCT FROM 'created' OR v_large_alert IS NULL
    OR NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = v_large_alert
      AND intent = 'sale' AND price_min = 8000000000 AND price_max = 12000000000)
  THEN RAISE EXCEPTION 'A large numeric sale alert budget was truncated or rejected'; END IF;
  RESET ROLE;
  checks := checks + 1;

  -- Matching selects both the intent and its price column. The large sale match
  -- proves that the database path does not reintroduce an integer cast.
  IF NOT EXISTS (SELECT 1 FROM public.match_listing_to_alerts(v_rent) WHERE alert_id = v_rent_alert)
    OR EXISTS (SELECT 1 FROM public.match_listing_to_alerts(v_rent) WHERE alert_id = v_sale_alert)
    OR NOT EXISTS (SELECT 1 FROM public.match_listing_to_alerts(v_sale) WHERE alert_id = v_sale_alert)
    OR EXISTS (SELECT 1 FROM public.match_listing_to_alerts(v_sale) WHERE alert_id IN (v_rent_alert, v_weekly_rent_alert))
    OR NOT EXISTS (SELECT 1 FROM public.match_listing_to_alerts(v_large_sale) WHERE alert_id = v_large_alert)
  THEN RAISE EXCEPTION 'Alert matching leaked intent or used the wrong price column'; END IF;
  checks := checks + 1;

  -- The established export envelope keeps its legacy rental_alerts key. Sale
  -- rows carry intent and exact numeric bounds rather than passing through an
  -- integer or floating-point cast. Replacement must not widen EXECUTE back to
  -- client roles or PUBLIC (which anon and authenticated inherit).
  IF has_function_privilege('anon', 'public.account_export_customer(uuid,timestamptz,timestamptz)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.account_export_customer(uuid,timestamptz,timestamptz)', 'EXECUTE')
    OR has_function_privilege('service_role', 'public.account_export_customer(uuid,timestamptz,timestamptz)', 'EXECUTE')
  THEN RAISE EXCEPTION 'Account export replacement widened function privileges'; END IF;
  v_answer := public.account_export_customer(v_owner, NULL, NULL);
  IF jsonb_typeof(v_answer->'rental_alerts') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The legacy rental_alerts export envelope was not preserved';
  END IF;
  IF NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_answer->'rental_alerts') AS exported(value)
      WHERE exported.value->>'id' = v_large_alert::text
        AND exported.value->>'intent' = 'sale'
        AND (exported.value->>'price_min')::numeric = 8000000000::numeric
        AND (exported.value->>'price_max')::numeric = 12000000000::numeric
    )
    OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_answer->'rental_alerts') AS exported(value)
      WHERE exported.value->>'id' = v_rent_alert::text
        AND exported.value->>'intent' = 'rent'
        AND (exported.value->>'price_max')::numeric = 60000::numeric
    )
  THEN RAISE EXCEPTION 'Account export lost alert intent or exact sale price bounds'; END IF;
  checks := checks + 1;

  -- Historical rental engagement remains manageable after its listing becomes
  -- inactive. The guard fires for INSERT or UPDATE OF listing_id, not for
  -- ordinary status and response updates on an existing historical row.
  UPDATE public.listings SET status = 'archived' WHERE id = v_rent;
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  SET LOCAL ROLE authenticated;
  v_stage := 'historical listing-inquiry update';
  UPDATE public.listing_inquiries
    SET status = 'closed', landlord_response = 'Historical response'
    WHERE id = v_listing_inquiry;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Historical listing inquiry update was blocked'; END IF;
  v_stage := 'historical legacy-inquiry update';
  UPDATE public.inquiries
    SET status = 'archived', landlord_notes = 'Historical note'
    WHERE id = v_inquiry;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Historical inquiry update was blocked'; END IF;
  v_stage := 'historical rental-application update';
  UPDATE public.rental_applications
    SET status = 'rejected', landlord_notes = 'Historical decision'
    WHERE id = v_rental_application;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Historical rental application update was blocked'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.listing_inquiries WHERE id = v_listing_inquiry
      AND listing_id = v_rent AND status = 'closed' AND landlord_response = 'Historical response')
    OR NOT EXISTS (SELECT 1 FROM public.inquiries WHERE id = v_inquiry
      AND listing_id = v_rent AND status = 'archived' AND landlord_notes = 'Historical note')
    OR NOT EXISTS (SELECT 1 FROM public.rental_applications WHERE id = v_rental_application
      AND listing_id = v_rent AND status = 'rejected' AND landlord_notes = 'Historical decision')
  THEN RAISE EXCEPTION 'Historical rental engagement was not preserved'; END IF;
  checks := checks + 1;

  RAISE EXCEPTION 'FIND_MY_HOME_RESULT pass=% fail=0', checks;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'FIND_MY_HOME_RESULT pass=%' THEN
    RAISE;
  END IF;
  SELECT string_agg(policyname || ':' || cmd || ':roles=' || roles::text || ':using=' || coalesce(qual, '') || ':check=' || coalesce(with_check, ''), ' | ')
    INTO v_policy_summary
    FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'listing_inquiries';
  RAISE EXCEPTION 'Find My Home diagnostic stage [%]: %; listing_inquiries policies: %',
    v_stage, SQLERRM, coalesce(v_policy_summary, 'none');
END;
$FMH$;
