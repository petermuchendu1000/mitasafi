-- An actual booking stays open through private review, including correction.
DO $$
DECLARE
  provider_user uuid := gen_random_uuid();
  reviewer_user uuid := gen_random_uuid();
  customer_user uuid := gen_random_uuid();
  provider_record uuid;
  catalog_service uuid;
  catalog_type uuid;
  booking_record uuid;
  first_docs uuid[] := ARRAY[gen_random_uuid(), gen_random_uuid()];
  replacement_docs uuid[] := ARRAY[gen_random_uuid(), gen_random_uuid()];
  phone_challenge jsonb;
  decision boolean;
  first_submission timestamptz;
  second_submission timestamptz;
  pass int := 0;
  report text := '';
BEGIN
  INSERT INTO auth.users (id, email)
  VALUES (provider_user, 'verify-provider@test.invalid'),
         (reviewer_user, 'verify-reviewer@test.invalid'),
         (customer_user, 'verify-customer@test.invalid');
  INSERT INTO public.profiles (id, email)
  VALUES (provider_user, 'verify-provider@test.invalid'),
         (reviewer_user, 'verify-reviewer@test.invalid'),
         (customer_user, 'verify-customer@test.invalid');
  PERFORM public.grant_admin_role(reviewer_user, 'Verification review regression');
  INSERT INTO public.service_providers (user_id, business_name, business_type, is_active, account_status)
  VALUES (provider_user, 'Booking Review Test', 'individual', true, 'active')
  RETURNING id INTO provider_record;
  SELECT id, service_type_id INTO STRICT catalog_service, catalog_type
  FROM public.services WHERE slug = 'standard-house-cleaning';

  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, estimated_duration_minutes)
  VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted', 60)
  RETURNING id INTO booking_record;
  INSERT INTO public.provider_documents (id, provider_id, document_type, document_url)
  VALUES (first_docs[1], provider_record, 'national_id', provider_user::text || '/id-test.png'),
         (first_docs[2], provider_record, 'selfie_with_id', provider_user::text || '/selfie-test.png');
  SET LOCAL ROLE service_role;

  BEGIN
    PERFORM public.submit_provider_verification(provider_record, provider_user, first_docs, booking_record);
    report := report || E'\nFAIL unverified phone accepted for review';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Verify your phone before submitting documents.' THEN RAISE; END IF;
    pass := pass + 1;
  END;
  phone_challenge := public.request_phone_otp(provider_user, '254700000007');
  IF public.verify_provider_phone(provider_user, '254700000007', phone_challenge->>'otp')->>'success' <> 'true' THEN
    RAISE EXCEPTION 'Failed to verify the private fixture number';
  END IF;

  BEGIN
    PERFORM public.submit_provider_verification(provider_record, provider_user, first_docs[1:1], booking_record);
    report := report || E'\nFAIL incomplete document set started a review';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Upload the required documents before submitting.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  IF public.submit_provider_verification(provider_record, provider_user, first_docs, booking_record) THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL complete submission did not enter review';
  END IF;
  SELECT submitted_at INTO STRICT first_submission
  FROM public.provider_verification_reviews WHERE provider_id = provider_record AND status = 'pending';
  IF NOT public.submit_provider_verification(provider_record, provider_user, first_docs, booking_record)
    AND (SELECT count(*) FROM public.provider_documents WHERE provider_id = provider_record AND status = 'pending') = 2
  THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL retry changed the existing pending review';
  END IF;
  RESET ROLE;

  IF (SELECT is_active AND account_status = 'active' AND phone IS NULL AND is_verified IS FALSE
      FROM public.service_providers WHERE id = provider_record)
    AND (SELECT status = 'submitted' FROM public.bookings WHERE id = booking_record)
  THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL submitting for review changed listing visibility, public contact or booking status';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', provider_user::text, true);
  SET LOCAL ROLE authenticated;
  IF (SELECT booking_id FROM public.provider_verification_reviews WHERE provider_id = provider_record) = booking_record
    AND NOT has_function_privilege('authenticated', 'public.review_provider_verification(uuid,uuid,timestamptz,jsonb)', 'EXECUTE')
    AND NOT has_table_privilege('authenticated', 'public.provider_documents', 'UPDATE')
  THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL owner could not read their linked review or held a review write privilege';
  END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', customer_user::text, true);
  SET LOCAL ROLE authenticated;
  IF NOT EXISTS (SELECT 1 FROM public.provider_verification_reviews WHERE provider_id = provider_record) THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL another user could read the private review';
  END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);

  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.review_provider_verification(provider_record, customer_user, first_submission);
    report := report || E'\nFAIL an actor without admin role approved a review';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Admin access required.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  decision := public.review_provider_verification(
    provider_record, reviewer_user, first_submission,
    jsonb_build_object(first_docs[1]::text, 'A clearer image is needed.')
  );
  IF decision AND (SELECT status = 'rejected' FROM public.provider_verification_reviews WHERE provider_id = provider_record)
    AND (SELECT is_active AND account_status = 'active' AND is_verified IS FALSE
          FROM public.service_providers WHERE id = provider_record)
  THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL correction request changed public visibility or approval';
  END IF;

  INSERT INTO public.provider_documents (id, provider_id, document_type, document_url)
  VALUES (replacement_docs[1], provider_record, 'national_id', provider_user::text || '/new-id-test.png'),
         (replacement_docs[2], provider_record, 'selfie_with_id', provider_user::text || '/new-selfie-test.png');
  PERFORM public.submit_provider_verification(provider_record, provider_user, replacement_docs, booking_record);
  SELECT submitted_at INTO STRICT second_submission
  FROM public.provider_verification_reviews WHERE provider_id = provider_record;
  IF NOT public.review_provider_verification(provider_record, reviewer_user, first_submission) THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL old admin page decided the replacement submission';
  END IF;

  decision := public.review_provider_verification(provider_record, reviewer_user, second_submission);
  IF decision
    AND (SELECT is_verified IS TRUE AND is_active IS TRUE AND phone IS NULL
          FROM public.service_providers WHERE id = provider_record)
    AND (SELECT booking_id = booking_record AND status = 'approved'
          FROM public.provider_verification_reviews WHERE provider_id = provider_record)
  THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL approval did not unlock the original booking with contact still private';
  END IF;

  UPDATE public.bookings SET status = 'confirmed', agreed_price = 1500,
    pricing_snapshot = '{"total": 1500, "currency": "KES"}'
  WHERE id = booking_record AND status = 'submitted';
  IF (SELECT status = 'confirmed' FROM public.bookings WHERE id = booking_record) THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL approved provider could not confirm the original booking';
  END IF;
  RESET ROLE;

  RAISE EXCEPTION E'PROVIDER_VERIFICATION_REVIEW_RESULT pass=% fail=%\n%', pass, 12 - pass, report;
END;
$$;
