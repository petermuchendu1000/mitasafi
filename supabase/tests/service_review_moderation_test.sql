DO $$
DECLARE
  customer_user uuid := gen_random_uuid();
  reporter_user uuid := gen_random_uuid();
  admin_user uuid := gen_random_uuid();
  provider_user uuid := gen_random_uuid();
  provider_record uuid;
  catalog_service uuid;
  catalog_type uuid;
  first_booking uuid;
  second_booking uuid;
  first_review uuid;
  second_review uuid;
  first_report uuid;
  second_report uuid;
  warning_report uuid;
  reviewer_warning_report uuid;
  observed_version timestamptz;
  changed boolean;
  pass int := 0;
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (customer_user, 'mod-customer@test.invalid'), (reporter_user, 'mod-reporter@test.invalid'),
    (admin_user, 'mod-admin@test.invalid'), (provider_user, 'mod-provider@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (customer_user, 'mod-customer@test.invalid'), (reporter_user, 'mod-reporter@test.invalid'),
    (admin_user, 'mod-admin@test.invalid'), (provider_user, 'mod-provider@test.invalid');
  PERFORM public.grant_admin_role(admin_user, 'Review moderation SQL test');
  INSERT INTO public.service_providers (user_id, business_name)
  VALUES (provider_user, 'Review Moderation Test') RETURNING id INTO provider_record;
  SELECT id, service_type_id INTO STRICT catalog_service, catalog_type
  FROM public.services WHERE slug = 'standard-house-cleaning';

  SET LOCAL ROLE service_role;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
  VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted')
  RETURNING id INTO first_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
  VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted')
  RETURNING id INTO second_booking;
  INSERT INTO public.reviews (booking_id, reviewer_id, provider_id, service_id, rating, updated_at)
  VALUES (first_booking, customer_user, provider_record, catalog_service, '5', '2026-12-01 10:00:00+00')
  RETURNING id, updated_at INTO first_review, observed_version;
  INSERT INTO public.reviews (booking_id, reviewer_id, provider_id, service_id, rating)
  VALUES (second_booking, customer_user, provider_record, catalog_service, '1') RETURNING id INTO second_review;

  IF NOT EXISTS (SELECT 1 FROM public.service_providers
      WHERE id = provider_record AND total_reviews = 2 AND average_rating = 3.00) THEN
    RAISE EXCEPTION 'FAIL review inserts did not update the public rating and count';
  END IF;
  pass := pass + 1;

  IF has_table_privilege('anon', 'public.review_reports', 'SELECT')
    OR has_table_privilege('authenticated', 'public.review_reports', 'SELECT')
    OR has_table_privilege('anon', 'public.review_report_submissions', 'SELECT')
    OR has_table_privilege('authenticated', 'public.review_report_submissions', 'SELECT')
    OR has_function_privilege('authenticated', 'public.report_service_review(uuid,uuid,text)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.decide_service_review_report(uuid,uuid,text,text,text,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL browser roles can read or write private reports';
  END IF;
  pass := pass + 1;

  changed := public.report_service_review(first_review, reporter_user, '  Incorrect claim  ');
  IF NOT changed OR public.report_service_review(first_review, reporter_user, 'Different note while pending') THEN
    RAISE EXCEPTION 'FAIL a reporter did not have exactly one slot on the pending case';
  END IF;
  SELECT id INTO STRICT first_report FROM public.review_reports WHERE review_id = first_review AND status = 'pending';
  IF NOT public.report_service_review(first_review, customer_user, 'Another reporter concern') THEN
    RAISE EXCEPTION 'FAIL a second reporter could not contribute';
  END IF;
  IF public.report_service_review(first_review, customer_user, 'Another reporter concern')
    OR NOT EXISTS (SELECT 1 FROM public.review_report_submissions WHERE report_id = first_report
      AND reporter_id = customer_user AND reason = 'Another reporter concern') THEN
    RAISE EXCEPTION 'FAIL a second reporter did not keep exactly one private contribution';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.review_reports WHERE id = first_report
      AND reporter_id = reporter_user AND reason = 'Incorrect claim') THEN
    RAISE EXCEPTION 'FAIL the duplicate changed private report contents';
  END IF;
  pass := pass + 1;

  RESET ROLE;
  SET LOCAL ROLE anon;
  IF NOT EXISTS (SELECT 1 FROM public.reviews WHERE id = first_review AND is_flagged IS NOT TRUE AND flag_reason IS NULL) THEN
    RAISE EXCEPTION 'FAIL public review status changed or exposed the report reason';
  END IF;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  BEGIN
    UPDATE public.reviews SET flag_reason = 'Private note' WHERE id = first_review;
    RAISE EXCEPTION 'FAIL legacy public column accepted private text';
  EXCEPTION WHEN check_violation THEN
    pass := pass + 1;
  END;
  BEGIN
    UPDATE public.reviews SET is_flagged = true WHERE id = first_review;
    RAISE EXCEPTION 'FAIL the legacy public bit could reveal a private report';
  EXCEPTION WHEN check_violation THEN
    pass := pass + 1;
  END;

  UPDATE public.service_providers SET account_status = 'suspended' WHERE id = provider_record;
  BEGIN
    PERFORM public.report_service_review(second_review, reporter_user, 'Unavailable provider');
    RAISE EXCEPTION 'FAIL a nonpublic provider review accepted a report';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This review is no longer available to report.' THEN RAISE; END IF;
    pass := pass + 1;
  END;
  UPDATE public.service_providers SET account_status = 'active', is_active = false WHERE id = provider_record;
  IF NOT public.report_service_review(second_review, reporter_user, 'Provider currently unavailable for new jobs') THEN
    RAISE EXCEPTION 'FAIL availability disabled reporting on an active account';
  END IF;
  pass := pass + 1;

  BEGIN
    PERFORM public.decide_service_review_report(first_report, customer_user, 'hidden');
    RAISE EXCEPTION 'FAIL a non-admin decided a report';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Admin access required.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  BEGIN
    PERFORM public.decide_service_review_report(first_report, admin_user, 'hidden', E'\t\n ');
    RAISE EXCEPTION 'FAIL hide was accepted without a decision reason';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Provide a reason for hiding this review.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  changed := public.decide_service_review_report(first_report, admin_user, 'kept', '  Keep review  ');
  IF NOT changed
    OR public.decide_service_review_report(first_report, admin_user, 'hidden')
    OR NOT EXISTS (SELECT 1 FROM public.review_reports WHERE id = first_report AND status = 'kept'
      AND decided_by = admin_user AND decided_at IS NOT NULL AND decision_reason = 'Keep review')
    OR NOT EXISTS (SELECT 1 FROM public.reviews WHERE id = first_review AND NOT is_flagged AND NOT is_hidden) THEN
    RAISE EXCEPTION 'FAIL keep or stale replay changed review visibility or lost decision history';
  END IF;
  pass := pass + 1;

  IF public.report_service_review(first_review, reporter_user, E'\tIncorrect claim\n')
    OR public.report_service_review(first_review, customer_user, 'Another reporter concern') THEN
    RAISE EXCEPTION 'FAIL a historical reason could be retransmitted after case closure';
  END IF;
  pass := pass + 1;

  IF NOT public.report_service_review(first_review, customer_user, 'A new concern after the first decision') THEN
    RAISE EXCEPTION 'FAIL a kept review could not receive a later report';
  END IF;
  SELECT id INTO STRICT warning_report FROM public.review_reports WHERE review_id = first_review AND status = 'pending';
  IF NOT public.report_service_review(first_review, reporter_user, 'Second contributor concern') THEN
    RAISE EXCEPTION 'FAIL a previously heard reporter could not add a new concern as another contributor';
  END IF;

  BEGIN
    PERFORM public.decide_service_review_report(warning_report, admin_user, 'warned', 'Admin notice', 'provider');
    RAISE EXCEPTION 'FAIL provider could be warned on a review without a response';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This review has no provider response to warn about.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  UPDATE public.reviews SET provider_response = 'Response before moderation' WHERE id = first_review;
  IF public.decide_service_review_report(warning_report, admin_user, 'warned', 'Admin notice', 'provider', observed_version)
    OR NOT EXISTS (SELECT 1 FROM public.review_reports WHERE id = warning_report AND status = 'pending') THEN
    RAISE EXCEPTION 'FAIL a stale review version was decided or changed the pending case';
  END IF;
  pass := pass + 1;
  SELECT updated_at INTO STRICT observed_version FROM public.reviews WHERE id = first_review;

  RESET ROLE;
  ALTER TABLE public.notifications ADD CONSTRAINT service_review_test_delivery_failure
    CHECK (title <> 'Review moderation warning') NOT VALID;
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.decide_service_review_report(warning_report, admin_user, 'warned', 'Admin notice', 'provider');
    RAISE EXCEPTION 'FAIL warning was recorded despite notification delivery failure';
  EXCEPTION WHEN check_violation THEN
    IF NOT EXISTS (SELECT 1 FROM public.review_reports WHERE id = warning_report AND status = 'pending') THEN
      RAISE EXCEPTION 'FAIL notification failure committed the decision';
    END IF;
    pass := pass + 1;
  END;
  RESET ROLE;
  ALTER TABLE public.notifications DROP CONSTRAINT service_review_test_delivery_failure;
  SET LOCAL ROLE service_role;

  changed := public.decide_service_review_report(warning_report, admin_user, 'warned', 'Admin notice', 'provider', observed_version);
  IF NOT changed
    OR public.decide_service_review_report(warning_report, admin_user, 'warned', 'Admin notice', 'provider')
    OR (SELECT count(*) FROM public.notifications WHERE review_id = first_review AND type = 'system'
      AND user_id = provider_user AND user_role = 'provider' AND message = 'Admin notice'
      AND in_app IS TRUE AND email IS FALSE AND sms IS FALSE) <> 1
    OR NOT EXISTS (SELECT 1 FROM public.reviews WHERE id = first_review AND is_hidden IS FALSE) THEN
    RAISE EXCEPTION 'FAIL a provider warning changed visibility, exposed the wrong note, or sent twice';
  END IF;
  pass := pass + 1;

  UPDATE public.reviews SET provider_response = 'Response after moderation' WHERE id = first_review;
  IF NOT EXISTS (SELECT 1 FROM public.review_reports WHERE id = warning_report AND status = 'warned'
      AND warning_target = 'provider' AND reviewed_evidence = jsonb_build_object(
        'rating', '5', 'title', NULL, 'review_text', NULL, 'review_photos', NULL,
        'provider_response', 'Response before moderation'
      )) THEN
    RAISE EXCEPTION 'FAIL reviewed evidence changed with the live reply or recorded unrelated fields';
  END IF;
  pass := pass + 1;

  PERFORM public.report_service_review(first_review, reporter_user, 'Concern with the reviewer');
  SELECT id INTO STRICT reviewer_warning_report FROM public.review_reports WHERE review_id = first_review AND status = 'pending';
  changed := public.decide_service_review_report(reviewer_warning_report, admin_user, 'warned', 'Notice for reviewer', 'reviewer');
  IF NOT changed OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE review_id = first_review
      AND type = 'system' AND user_id = customer_user AND user_role = 'customer'
      AND message = 'Notice for reviewer') THEN
    RAISE EXCEPTION 'FAIL reviewer warning did not target the review author';
  END IF;
  pass := pass + 1;

  PERFORM public.report_service_review(first_review, reporter_user, 'New concern to hide');
  SELECT id INTO STRICT second_report FROM public.review_reports WHERE review_id = first_review AND status = 'pending';
  changed := public.decide_service_review_report(second_report, admin_user, 'hidden', 'Violates review guidelines');
  IF NOT changed
    OR NOT EXISTS (SELECT 1 FROM public.review_reports WHERE id = second_report AND status = 'hidden')
    OR NOT EXISTS (SELECT 1 FROM public.service_providers WHERE id = provider_record AND total_reviews = 1 AND average_rating = 1.00) THEN
    RAISE EXCEPTION 'FAIL hide did not record disposition and recalculate provider statistics';
  END IF;
  pass := pass + 1;

  BEGIN
    PERFORM public.report_service_review(first_review, reporter_user, 'Hidden review');
    RAISE EXCEPTION 'FAIL hidden review could be reported again';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This review is no longer available to report.' THEN RAISE; END IF;
  END;
  RESET ROLE;
  SET LOCAL ROLE anon;
  IF EXISTS (SELECT 1 FROM public.reviews WHERE id = first_review) THEN
    RAISE EXCEPTION 'FAIL the hidden review is still available publicly';
  END IF;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  pass := pass + 1;

  BEGIN
    PERFORM public.decide_service_review_report(second_report, admin_user, 'restored', E'\n ');
    RAISE EXCEPTION 'FAIL restore accepted without reason';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Provide a reason for restoring this review.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  changed := public.decide_service_review_report(second_report, admin_user, 'restored', 'Context established');
  IF NOT changed OR public.decide_service_review_report(second_report, admin_user, 'restored', 'Stale repeat')
    OR NOT EXISTS (SELECT 1 FROM public.review_reports WHERE id = second_report AND status = 'restored'
      AND restored_at IS NOT NULL AND restored_by = admin_user AND restore_reason = 'Context established'
      AND decided_at IS NOT NULL AND decided_by = admin_user AND decision_reason = 'Violates review guidelines'
      AND reviewed_evidence->>'provider_response' = 'Response after moderation')
    OR NOT EXISTS (SELECT 1 FROM public.service_providers WHERE id = provider_record AND total_reviews = 2 AND average_rating = 3.00) THEN
    RAISE EXCEPTION 'FAIL restore lost hide history, accepted a stale repeat, or did not restore ratings';
  END IF;
  pass := pass + 1;

  PERFORM public.erase_account(reporter_user, 'Report erasure SQL test');
  IF NOT EXISTS (SELECT 1 FROM public.review_reports WHERE id = first_report AND reporter_id IS NULL AND decided_by = admin_user)
    OR NOT EXISTS (SELECT 1 FROM public.review_report_submissions WHERE report_id = warning_report
      AND reporter_id IS NULL AND reason = 'Second contributor concern') THEN
    RAISE EXCEPTION 'FAIL account erasure did not remove the reporter from retained history';
  END IF;
  pass := pass + 1;

  UPDATE public.reviews SET rating = '4' WHERE id = second_review;
  IF NOT EXISTS (SELECT 1 FROM public.service_providers WHERE id = provider_record AND total_reviews = 2 AND average_rating = 4.50) THEN
    RAISE EXCEPTION 'FAIL rating changes did not refresh the average';
  END IF;
  PERFORM public.report_service_review(second_review, customer_user, 'Review then deleted');
  DELETE FROM public.reviews WHERE id = second_review;
  IF EXISTS (SELECT 1 FROM public.review_reports WHERE review_id = second_review)
    OR NOT EXISTS (SELECT 1 FROM public.service_providers WHERE id = provider_record AND total_reviews = 1 AND average_rating = 5.00) THEN
    RAISE EXCEPTION 'FAIL review deletion left report rows or stale statistics';
  END IF;
  pass := pass + 1;

  RESET ROLE;
  RAISE EXCEPTION 'SERVICE_REVIEW_MODERATION_RESULT pass=% fail=0', pass;
END
$$;
