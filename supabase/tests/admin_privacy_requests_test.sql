DO $$
DECLARE
  admin_id uuid := gen_random_uuid();
  subject_id uuid := gen_random_uuid();
  legacy_id uuid := gen_random_uuid();
  bad_id uuid := gen_random_uuid();
  no_request_id uuid := gen_random_uuid();
  date_text text := '2026-01-02T10:00:00.123456+03:00';
  account_email text := 'privacy-requests-subject.test@test.invalid';
  request_reference text := 'PR-' || subject_id::text;
  test_category uuid;
  test_type uuid;
  test_service uuid;
  test_provider uuid;
  test_location uuid;
  test_booking uuid;
  requested text;
  result jsonb;
  forecast jsonb;
  receipt jsonb;
  outcome text;
  pass integer := 0;
BEGIN
  IF has_function_privilege('anon', 'public.request_my_account_erasure(uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.request_my_account_erasure(uuid)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.request_my_account_erasure(uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.admin_privacy_case(uuid,uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.complete_admin_privacy_request(uuid,uuid,text,text,text)', 'EXECUTE')
    OR has_function_privilege('service_role', 'public.erase_account_internal(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'An unauthorized caller can access privacy operations';
  END IF;
  pass := pass + 1;

  INSERT INTO auth.users (id,email) VALUES (admin_id,'privacy-admin@test.invalid'),
    (subject_id,account_email), (legacy_id,'privacy-legacy@test.invalid'),
    (bad_id,'privacy-malformed@test.invalid'), (no_request_id,'privacy-none@test.invalid');
  INSERT INTO public.profiles (id,email,metadata) VALUES (admin_id,'privacy-admin@test.invalid',jsonb_build_object('deletion_requested_at', date_text)),
    (subject_id,account_email,'{"existing_preference":true}'::jsonb),
    (legacy_id,'privacy-legacy@test.invalid',jsonb_build_object('deletion_requested_at', date_text)),
    (bad_id,'privacy-malformed@test.invalid','{"deletion_requested_at":"corrupt"}'::jsonb),
    (no_request_id,'privacy-none@test.invalid','{}'::jsonb);
  PERFORM public.grant_admin_role(admin_id, 'Privacy test admin');

  PERFORM set_config('request.jwt.claim.sub', subject_id::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.profiles SET metadata = jsonb_build_object('display', 'allowed', 'deletion_requested_at', date_text,
    'erased_at', date_text, 'erasure_reason', 'invented') WHERE id = subject_id;
  RESET ROLE;
  IF (SELECT metadata FROM public.profiles WHERE id = subject_id) <> '{"display":"allowed"}'::jsonb THEN
    RAISE EXCEPTION 'Client metadata write changed reserved privacy markers';
  END IF;
  pass := pass + 1;

  SET LOCAL ROLE service_role;
  outcome := public.request_my_account_erasure(subject_id);
  SELECT metadata->>'deletion_requested_at' INTO requested FROM public.profiles WHERE id = subject_id;
  IF outcome IS DISTINCT FROM 'requested' OR requested IS NULL OR requested NOT LIKE '%Z'
    OR requested::timestamptz < statement_timestamp() - interval '1 second' THEN
    RAISE EXCEPTION 'Signed-in server intake did not stamp an authoritative timestamp';
  END IF;
  IF public.request_my_account_erasure(subject_id) IS DISTINCT FROM 'already_requested'
    OR public.request_my_account_erasure(gen_random_uuid()) IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'Intake did not distinguish prior and missing requests';
  END IF;
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  UPDATE public.profiles SET metadata = '{"display":"second"}'::jsonb WHERE id = subject_id;
  RESET ROLE;
  IF (SELECT metadata FROM public.profiles WHERE id = subject_id) <> jsonb_build_object('display', 'second', 'deletion_requested_at', requested) THEN
    RAISE EXCEPTION 'A client could remove or replace an existing request';
  END IF;
  pass := pass + 1;

  IF public.admin_privacy_request_date(date_text) IS DISTINCT FROM '2026-01-02 07:00:00.123456+00'::timestamptz
     OR public.admin_privacy_request_date('2026-02-30T10:00:00Z') IS NOT NULL
     OR public.admin_privacy_request_date('2026-01-02') IS NOT NULL
     OR public.admin_privacy_request_date('9999-01-02T10:00:00Z') IS NOT NULL THEN
    RAISE EXCEPTION 'Privacy case parser accepted an impossible or ambiguous timestamp';
  END IF;
  pass := pass + 1;

  -- Give this synthetic request a fixed historical date so the separate
  -- checked-at statement time is deterministic inside the rollback fixture.
  UPDATE public.profiles SET metadata = jsonb_set(metadata, '{deletion_requested_at}', to_jsonb(date_text)) WHERE id = subject_id;
  INSERT INTO public.locations (user_id,address_line1,access_notes)
    VALUES (subject_id,'Private Test Address','Private test note');
  INSERT INTO public.notifications (user_id,user_role,type,title,message)
    VALUES (subject_id,'tenant','account_update','Test notice','Test notification');
  INSERT INTO public.user_roles (user_id, role, is_active) VALUES (legacy_id, 'service_provider', true), (no_request_id, 'tenant', true);
  INSERT INTO public.service_categories (slug, name, display_order)
    VALUES ('privacy-retention-test', 'Privacy retention test', 9999) RETURNING id INTO test_category;
  INSERT INTO public.service_types (code, name, booking_flow)
    VALUES ('privacy_retention_test', 'Privacy retention test', 'standard') RETURNING id INTO test_type;
  INSERT INTO public.services (category_id, service_type_id, slug, name)
    VALUES (test_category, test_type, 'privacy-retention-test', 'Privacy retention test') RETURNING id INTO test_service;
  INSERT INTO public.service_providers (user_id, business_name, phone, email, is_active, account_status)
    VALUES (legacy_id, 'Privacy retention provider', '+254711000002', 'privacy-legacy@test.invalid', true, 'active') RETURNING id INTO test_provider;
  INSERT INTO public.locations (user_id, address_line1) VALUES (no_request_id, 'Client address') RETURNING id INTO test_location;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status,
    service_location_id, estimated_duration_minutes, pricing_snapshot, agreed_price)
    VALUES (no_request_id, test_provider, test_service, test_type, 'standard', 'submitted', test_location, 120,
      '{"source":"privacy_suite"}'::jsonb, 3500) RETURNING id INTO test_booking;
  INSERT INTO public.booking_payments (booking_id, payer_id, provider_id, amount, platform_fee, provider_amount)
    VALUES (test_booking, no_request_id, test_provider, 3500, 350, 3150);
  INSERT INTO public.reviews (booking_id, reviewer_id, provider_id, service_id, rating)
    VALUES (test_booking, no_request_id, test_provider, test_service, '5'::public.review_rating);
  INSERT INTO public.booking_disputes (booking_id, reported_by, reported_by_role, dispute_type, description)
    VALUES (test_booking, no_request_id, 'customer', 'quality', 'Privacy retention test');
  INSERT INTO public.booking_media (booking_id, uploaded_by, uploaded_by_role, media_type, media_url, stage)
    VALUES (test_booking, no_request_id, 'customer', 'photo', 'https://example.invalid/test.jpg', 'before');
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.admin_privacy_case(subject_id, legacy_id);
    RAISE EXCEPTION 'A regular user could retrieve a different account’s erasure case';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.complete_admin_privacy_request(subject_id, legacy_id, date_text, 'ERASE', 'PR-' || legacy_id::text);
    RAISE EXCEPTION 'A regular user could erase a different account';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF public.admin_privacy_case(admin_id, no_request_id) IS NOT NULL OR
     public.complete_admin_privacy_request(admin_id, no_request_id, date_text, 'ERASE', 'PR-' || no_request_id::text) IS DISTINCT FROM 'not_found' THEN
    RAISE EXCEPTION 'Dashboard operators could open or erase profiles without a request';
  END IF;
  pass := pass + 1;

  result := public.admin_privacy_case(admin_id, bad_id);
  IF result->>'id' IS DISTINCT FROM bad_id::text OR result->>'requested_at' IS NOT NULL
    OR result->>'preview' IS NOT NULL OR result->>'erased_at' IS NOT NULL
    OR public.complete_admin_privacy_request(admin_id, bad_id, 'corrupt', 'ERASE', 'PR-' || bad_id::text) IS DISTINCT FROM 'stale' THEN
    RAISE EXCEPTION 'Malformed legacy request disappeared or was executable';
  END IF;
  IF public.admin_privacy_case(admin_id, admin_id)->>'protected_admin' IS DISTINCT FROM 'true'
    OR public.complete_admin_privacy_request(admin_id, admin_id, date_text, 'ERASE', 'PR-' || admin_id::text) IS DISTINCT FROM 'protected_admin' THEN
    RAISE EXCEPTION 'Admin could use the dashboard to erase their own role and account';
  END IF;
  pass := pass + 1;

  result := public.admin_privacy_case(admin_id, subject_id);
  forecast := result->'preview';
  IF result->>'requested_at' IS DISTINCT FROM date_text OR result->>'erased_at' IS NOT NULL OR result->>'report' IS NOT NULL
    OR forecast->'removed'->>'personal_records' IS DISTINCT FROM '1' OR forecast->'removed'->>'notifications' IS DISTINCT FROM '1'
    OR forecast->'anonymised'->>'account' IS DISTINCT FROM '1' OR forecast->'retained'->>'booked_addresses' IS DISTINCT FROM '0'
    OR result::text ~ 'Private Test Address|Private test note|privacy-requests-subject|Test notification' THEN
    RAISE EXCEPTION 'Case preview misclassified data, exposed personal details or wrote a receipt';
  END IF;
  pass := pass + 1;

  result := public.admin_privacy_case(admin_id, legacy_id);
  IF result->'preview'->'retained' IS DISTINCT FROM '{"bookings":1,"payments":1,"reviews":1,"disputes":1,"booking_media":1,"booked_addresses":0,"tenant_records":0}'::jsonb THEN
    RAISE EXCEPTION 'Provider erasure preview missed the customer’s booking or double-counted a related payment';
  END IF;
  pass := pass + 1;

  BEGIN
    PERFORM public.complete_admin_privacy_request(admin_id, subject_id, date_text, 'erase', request_reference);
    RAISE EXCEPTION 'Completion accepted an incorrect confirmation';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.complete_admin_privacy_request(admin_id, subject_id, date_text, 'ERASE', 'PR-' || legacy_id::text);
    RAISE EXCEPTION 'Completion accepted a different case reference';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF public.complete_admin_privacy_request(admin_id, subject_id, '2026-02-01T10:00:00Z', 'ERASE', request_reference) IS DISTINCT FROM 'stale'
    OR NOT EXISTS (SELECT 1 FROM public.locations WHERE user_id = subject_id)
    OR EXISTS (SELECT 1 FROM public.audit_log WHERE entity_id = subject_id AND action = 'account_erased') THEN
    RAISE EXCEPTION 'Stale confirmation erased or logged a request';
  END IF;
  pass := pass + 1;

  outcome := public.complete_admin_privacy_request(admin_id, subject_id, date_text, 'ERASE', request_reference);
  result := public.admin_privacy_case(admin_id, subject_id);
  SELECT details INTO receipt FROM public.audit_log WHERE entity_id = subject_id
    AND action = 'account_erased' AND user_id = admin_id AND user_role = 'admin';
  IF outcome IS DISTINCT FROM 'success' OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = subject_id
    AND email = 'erased-' || replace(subject_id::text, '-', '') || '@erased.invalid')
    OR EXISTS (SELECT 1 FROM public.locations WHERE user_id = subject_id)
    OR result->>'erased_at' IS NULL OR result->>'preview' IS NOT NULL
    OR result->>'reference' IS DISTINCT FROM request_reference OR result->'report' IS DISTINCT FROM forecast
    OR receipt->>'privacy_reference' IS DISTINCT FROM request_reference
    OR receipt::text ~ 'Private Test Address|Private test note|privacy-requests-subject|Test notification' THEN
    RAISE EXCEPTION 'Successful web erasure failed to remove records, show actual totals or attribute the private receipt (outcome %)', outcome;
  END IF;
  IF public.complete_admin_privacy_request(admin_id, subject_id, date_text, 'ERASE', request_reference) IS DISTINCT FROM 'already_completed'
    OR public.request_my_account_erasure(subject_id) IS DISTINCT FROM 'unavailable'
    OR (SELECT count(*) FROM public.audit_log WHERE entity_id = subject_id AND action = 'account_erased') <> 1 THEN
    RAISE EXCEPTION 'Retry repeated erasure, changed the receipt or resubmitted a finished request';
  END IF;
  pass := pass + 1;

  BEGIN
    PERFORM public.grant_admin_role(subject_id, 'Erased profile should stay unavailable');
    RAISE EXCEPTION 'An erased profile gained an active admin role';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.erase_account(legacy_id, 'Legacy CLI operation');
  result := public.admin_privacy_case(admin_id, legacy_id);
  IF result->>'erased_at' IS NULL OR result->>'report' IS NOT NULL OR result->>'preview' IS NOT NULL OR result->>'reference' IS NOT NULL THEN
    RAISE EXCEPTION 'Existing CLI workflow or legacy case receipt broke';
  END IF;
  pass := pass + 1;
  PERFORM public.revoke_admin_role(admin_id, 'Privacy test admin');
  BEGIN
    PERFORM public.admin_privacy_case(admin_id, subject_id);
    RAISE EXCEPTION 'Revoked admin could open an erasure case';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  pass := pass + 1;

  RAISE EXCEPTION 'ADMIN_PRIVACY_CASE_RESULT pass=% fail=0', pass;
END;
$$;
