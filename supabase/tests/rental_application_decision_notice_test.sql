DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  applicant_id uuid := gen_random_uuid();
  other_applicant uuid := gen_random_uuid();
  listing_id uuid := gen_random_uuid();
  selected_application uuid;
  other_application uuid;
  passed int := 0;
BEGIN
  INSERT INTO auth.users(id, email) VALUES
    (owner_id, 'notice-owner@test.invalid'), (other_owner, 'notice-other-owner@test.invalid'),
    (applicant_id, 'notice-applicant@test.invalid'), (other_applicant, 'notice-other-applicant@test.invalid');
  INSERT INTO public.profiles(id, email, full_name) VALUES
    (owner_id, 'notice-owner@test.invalid', 'Listing owner'), (other_owner, 'notice-other-owner@test.invalid', 'Other owner'),
    (applicant_id, 'notice-applicant@test.invalid', 'Applicant'), (other_applicant, 'notice-other-applicant@test.invalid', 'Other applicant');
  INSERT INTO public.listings(id, landlord_id, title, description, property_type, address, area, rent_amount, status)
    VALUES (listing_id, owner_id, 'Sample Flat', 'Fixture', 'apartment', '1 Example Road', 'Kilimani', 45000, 'active');

  PERFORM set_config('request.jwt.claim.sub', applicant_id::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.rental_applications(listing_id, full_name, phone)
    VALUES (listing_id, 'Applicant', '+254711000011') RETURNING id INTO selected_application;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', other_applicant::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.rental_applications(listing_id, full_name, phone)
    VALUES (listing_id, 'Other applicant', '+254711000012') RETURNING id INTO other_application;
  RESET ROLE;

  IF EXISTS (SELECT FROM public.notifications WHERE type = 'application_update' AND entity_id IN (selected_application, other_application)) THEN
    RAISE EXCEPTION 'An application submission generated a decision notice';
  END IF;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', other_owner::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.rental_applications SET status = 'approved' WHERE id = selected_application;
  IF FOUND THEN RAISE EXCEPTION 'An unrelated landlord recorded the decision'; END IF;
  RESET ROLE;
  IF EXISTS (SELECT FROM public.notifications WHERE entity_id = selected_application AND type = 'application_update') THEN
    RAISE EXCEPTION 'An unrelated landlord sent the notice';
  END IF;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.rental_applications SET status = 'reviewing' WHERE id = selected_application;
  RESET ROLE;
  IF EXISTS (SELECT FROM public.notifications WHERE entity_id = selected_application AND type = 'application_update') THEN
    RAISE EXCEPTION 'An intermediate review generated a decision notice';
  END IF;
  passed := passed + 1;

  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.rental_applications SET status = 'shortlisted' WHERE id = selected_application;
    RAISE EXCEPTION USING ERRCODE = 'F0000', MESSAGE = 'Roll back the entire decision';
  EXCEPTION WHEN SQLSTATE 'F0000' THEN NULL;
  END;
  RESET ROLE;
  IF EXISTS (SELECT FROM public.notifications WHERE entity_id = selected_application AND type = 'application_update')
    OR NOT EXISTS (SELECT FROM public.rental_applications WHERE id = selected_application AND status = 'reviewing') THEN
    RAISE EXCEPTION 'A rolled-back decision left a visible status or receipt';
  END IF;
  passed := passed + 1;

  SET LOCAL ROLE authenticated;
  UPDATE public.rental_applications SET status = 'shortlisted', landlord_notes = 'Private review detail' WHERE id = selected_application;
  UPDATE public.rental_applications SET status = 'approved', landlord_notes = 'Private approval detail'
    WHERE id = selected_application AND status = 'shortlisted';
  UPDATE public.rental_applications SET status = 'approved'
    WHERE id = selected_application AND status = 'shortlisted';
  IF FOUND THEN RAISE EXCEPTION 'A retry overwrote a recorded decision'; END IF;
  UPDATE public.rental_applications SET status = 'rejected' WHERE id = other_application;
  RESET ROLE;
  IF (SELECT count(*) FROM public.notifications WHERE type = 'application_update' AND entity_id = selected_application) <> 2 THEN
    RAISE EXCEPTION 'Shortlist and approval did not generate exactly one notice each';
  END IF;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', applicant_id::text, true);
  SET LOCAL ROLE authenticated;
  IF (SELECT count(*) FROM public.notifications AS notice
        WHERE notice.type = 'application_update' AND notice.entity_id = selected_application
          AND notice.user_id = applicant_id AND notice.entity_type = 'application'
          AND notice.action_url = '/dashboard/applications?application=' || selected_application::text
          AND notice.in_app AND NOT notice.email AND NOT notice.sms AND notice.metadata = '{}'::jsonb
          AND notice.title IN ('Your rental application was shortlisted', 'Your rental application was approved')
          AND notice.message = 'Open your application to see the latest status and next steps.') <> 2
    OR EXISTS (SELECT FROM public.notifications WHERE type = 'application_update' AND entity_id = other_application) THEN
    RAISE EXCEPTION 'The applicant received an incorrect or cross-account receipt';
  END IF;
  RESET ROLE;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', other_applicant::text, true);
  SET LOCAL ROLE authenticated;
  IF (SELECT count(*) FROM public.notifications WHERE type = 'application_update' AND entity_id = other_application
    AND title = 'Your rental application was declined') <> 1
    OR EXISTS (SELECT FROM public.notifications WHERE type = 'application_update' AND entity_id = selected_application) THEN
    RAISE EXCEPTION 'The declined applicant received an incorrect or cross-account receipt';
  END IF;
  RESET ROLE;
  passed := passed + 1;

  RAISE EXCEPTION 'RENTAL_APPLICATION_DECISION_NOTICE_RESULT pass=% fail=0', passed;
END;
$test$;
