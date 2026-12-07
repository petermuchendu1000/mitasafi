BEGIN;

-- Inject a booking write failure after the RPC has inserted the report.
CREATE FUNCTION pg_temp.test_dispute_booking_update() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'disputed'
    AND current_setting('app.test_failed_dispute_booking', true) = NEW.id::text
  THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Test booking update failure';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER z_test_dispute_booking_update
  BEFORE UPDATE OF status ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION pg_temp.test_dispute_booking_update();

DO $$
DECLARE
  customer_id uuid := gen_random_uuid();
  provider_user_id uuid := gen_random_uuid();
  stranger_id uuid := gen_random_uuid();
  provider_id uuid;
  service_id uuid;
  service_type_id uuid;
  filing_booking_id uuid;
  draft_id uuid;
  dispute_id uuid := gen_random_uuid();
  outcome_record record;
  evidence_path text;
  message text := 'The reported work outcome requires support.';
  failed_transition boolean := false;
  actor_id uuid;
  pass int := 0;
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (customer_id, 'dispute-filing-customer@test.invalid'),
    (provider_user_id, 'dispute-filing-provider@test.invalid'),
    (stranger_id, 'dispute-filing-stranger@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (customer_id, 'dispute-filing-customer@test.invalid'),
    (provider_user_id, 'dispute-filing-provider@test.invalid'),
    (stranger_id, 'dispute-filing-stranger@test.invalid');
  INSERT INTO public.service_providers (user_id, business_name, is_active, is_verified)
  VALUES (provider_user_id, 'Dispute Filing Provider', true, true) RETURNING id INTO provider_id;
  SELECT service.id, service.service_type_id
  INTO STRICT service_id, service_type_id
  FROM public.services AS service WHERE service.slug = 'standard-house-cleaning';
  INSERT INTO public.bookings (
    customer_id, provider_id, service_id, service_type_id, booking_flow_type,
    status, agreed_price, estimated_duration_minutes, pricing_snapshot, currency
  ) VALUES (
    customer_id, provider_id, service_id, service_type_id, 'standard', 'submitted',
    1000, 60, '{"total":1000}'::jsonb, 'KES'
  ) RETURNING id INTO filing_booking_id;
  UPDATE public.bookings SET status = 'confirmed' WHERE id = filing_booking_id;
  UPDATE public.bookings SET status = 'in_progress', actual_start = now() - interval '2 hours' WHERE id = filing_booking_id;
  UPDATE public.bookings SET status = 'completed' WHERE id = filing_booking_id;
  INSERT INTO public.bookings (
    customer_id, provider_id, service_id, service_type_id, booking_flow_type, status, currency
  ) VALUES (customer_id, provider_id, service_id, service_type_id, 'standard', 'draft', 'KES')
  RETURNING id INTO draft_id;
  evidence_path := customer_id::text || '/' || filing_booking_id::text || '/' || gen_random_uuid()::text || '.png';
  INSERT INTO storage.objects (bucket_id, name) VALUES ('dispute-evidence', evidence_path);

  IF has_function_privilege('anon', 'public.file_booking_dispute(uuid,uuid,uuid,text,text,text,text[])', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.file_booking_dispute(uuid,uuid,uuid,text,text,text,text[])', 'EXECUTE')
    OR has_table_privilege('authenticated', 'public.booking_disputes', 'INSERT')
    OR NOT has_function_privilege('service_role', 'public.file_booking_dispute(uuid,uuid,uuid,text,text,text,text[])', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'FAIL filing must use the trusted server operation';
  END IF;
  pass := pass + 1;

  SET LOCAL ROLE service_role;
  IF (SELECT outcome FROM public.file_booking_dispute(filing_booking_id, stranger_id, dispute_id, 'quality', message, 'other')) <> 'not-found'
    OR (SELECT outcome FROM public.file_booking_dispute(filing_booking_id, provider_user_id, dispute_id, 'quality', message, 'other')) <> 'not-found'
    OR (SELECT outcome FROM public.file_booking_dispute(draft_id, customer_id, dispute_id, 'quality', message, 'other')) <> 'unavailable'
  THEN
    RAISE EXCEPTION 'FAIL a non-owner or ineligible booking can file';
  END IF;
  pass := pass + 1;

  IF (SELECT outcome FROM public.file_booking_dispute(filing_booking_id, customer_id, dispute_id, 'unknown', message, 'other')) <> 'invalid'
    OR (SELECT outcome FROM public.file_booking_dispute(filing_booking_id, customer_id, dispute_id, 'quality', '', 'other')) <> 'invalid'
    OR (SELECT outcome FROM public.file_booking_dispute(filing_booking_id, customer_id, dispute_id, 'quality', message, 'unknown')) <> 'invalid'
  THEN
    RAISE EXCEPTION 'FAIL filing accepted invalid report details';
  END IF;
  pass := pass + 1;

  IF (SELECT outcome FROM public.file_booking_dispute(filing_booking_id, customer_id, dispute_id, 'quality', message, 'other',
      ARRAY[replace(evidence_path, customer_id::text, stranger_id::text)])) <> 'invalid-evidence'
    OR (SELECT outcome FROM public.file_booking_dispute(filing_booking_id, customer_id, dispute_id, 'quality', message, 'other',
      ARRAY[replace(evidence_path, filing_booking_id::text, draft_id::text)])) <> 'invalid-evidence'
    OR (SELECT outcome FROM public.file_booking_dispute(filing_booking_id, customer_id, dispute_id, 'quality', message, 'other',
      ARRAY[replace(evidence_path, '.png', '.jpeg')])) <> 'invalid-evidence'
    OR (SELECT outcome FROM public.file_booking_dispute(filing_booking_id, customer_id, dispute_id, 'quality', message, 'other',
      ARRAY[evidence_path, evidence_path])) <> 'invalid-evidence'
  THEN
    RAISE EXCEPTION 'FAIL filing accepted foreign, missing, or repeated evidence';
  END IF;
  pass := pass + 1;

  PERFORM set_config('app.test_failed_dispute_booking', filing_booking_id::text, true);
  BEGIN
    PERFORM public.file_booking_dispute(filing_booking_id, customer_id, dispute_id, 'quality', message, 'other', ARRAY[evidence_path]);
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'Test booking update failure' THEN RAISE; END IF;
    failed_transition := true;
  END;
  PERFORM set_config('app.test_failed_dispute_booking', '', true);
  IF NOT failed_transition
    OR EXISTS (SELECT 1 FROM public.booking_disputes AS report WHERE report.booking_id = filing_booking_id)
    OR (SELECT status FROM public.bookings WHERE id = filing_booking_id) IS DISTINCT FROM 'completed'
  THEN
    RAISE EXCEPTION 'FAIL a rejected booking transition left a dispute or advanced the booking';
  END IF;
  pass := pass + 1;

  SELECT * INTO outcome_record
  FROM public.file_booking_dispute(filing_booking_id, customer_id, dispute_id, 'quality', message, 'other', ARRAY[evidence_path]);
  IF outcome_record.outcome IS DISTINCT FROM 'filed' OR outcome_record.dispute_id IS DISTINCT FROM dispute_id
    OR outcome_record.provider_id IS DISTINCT FROM provider_id
    OR NOT EXISTS (
      SELECT 1 FROM public.booking_disputes AS report
      WHERE report.id = dispute_id AND report.booking_status_before_dispute = 'completed'
        AND report.status = 'open' AND report.reported_by = customer_id
        AND report.reported_by_role = 'customer' AND report.refund_amount IS NULL
        AND report.evidence_urls = to_jsonb(ARRAY[evidence_path])
    )
    OR (SELECT status FROM public.bookings WHERE id = filing_booking_id) IS DISTINCT FROM 'disputed'
    OR NOT EXISTS (
      SELECT 1 FROM public.booking_status_history AS history
      WHERE history.booking_id = filing_booking_id AND history.from_status = 'completed'
        AND history.to_status = 'disputed' AND history.changed_by = customer_id
        AND history.changed_by_role = 'customer'
    )
  THEN
    RAISE EXCEPTION 'FAIL successful filing did not persist its report, original status, and audit actor';
  END IF;
  pass := pass + 1;

  SELECT * INTO outcome_record
  FROM public.file_booking_dispute(filing_booking_id, customer_id, gen_random_uuid(), 'quality', message, 'other');
  IF outcome_record.outcome IS DISTINCT FROM 'existing'
    OR outcome_record.dispute_id IS DISTINCT FROM dispute_id
    OR (SELECT count(*) FROM public.booking_disputes AS report WHERE report.booking_id = filing_booking_id) <> 1
  THEN
    RAISE EXCEPTION 'FAIL repeated filing duplicated or hid the active report';
  END IF;
  pass := pass + 1;
  RESET ROLE;

  SET LOCAL ROLE authenticated;
  FOREACH actor_id IN ARRAY ARRAY[customer_id, provider_user_id, stranger_id] LOOP
    -- Each read uses the actual participant row-security policies.
    PERFORM set_config('request.jwt.claim.sub', actor_id::text, true);
    IF EXISTS (SELECT 1 FROM public.booking_disputes AS report WHERE report.id = dispute_id)
      IS DISTINCT FROM (actor_id <> stranger_id)
    THEN
      RAISE EXCEPTION 'FAIL participant dispute read visibility changed';
    END IF;
    pass := pass + 1;
  END LOOP;
  RESET ROLE;

  RAISE EXCEPTION 'BOOKING_DISPUTE_FILING_RESULT pass=% fail=0', pass;
END
$$;

ROLLBACK;
