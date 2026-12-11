DO $test$
<<contact_test>>
DECLARE
  submission_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  expiring_id uuid := gen_random_uuid();
  retry_limit_id uuid := gen_random_uuid();
  fresh_email text := gen_random_uuid()::text || '@contact.test';
  message_text text := E'I would like support with my rental application.\nI have the reference number.';
  first_lease uuid;
  current_lease uuid;
  claimed jsonb;
  result jsonb;
  signature regprocedure;
  checks integer := 0;
BEGIN
  -- Execute rights are restricted separately from the RLS and table grants.
  FOREACH signature IN ARRAY ARRAY[
    'public.submit_public_contact(uuid,text,text,text,text)'::regprocedure,
    'public.claim_due_public_contact(integer,uuid)'::regprocedure,
    'public.finish_public_contact_delivery(uuid,uuid,text)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon', signature::oid, 'EXECUTE')
      OR has_function_privilege('authenticated', signature::oid, 'EXECUTE')
      OR NOT has_function_privilege('service_role', signature::oid, 'EXECUTE')
      OR NOT EXISTS (
        SELECT 1 FROM pg_proc AS fn WHERE fn.oid = signature::oid AND fn.prosecdef
          AND 'search_path=""' = ANY (fn.proconfig)
      ) THEN
      RAISE EXCEPTION 'Contact RPC access and search path must be pinned: %', signature;
    END IF;
  END LOOP;
  IF NOT (SELECT relation.relrowsecurity FROM pg_class AS relation
          WHERE relation.oid = 'public.public_contact_submissions'::regclass)
    OR has_table_privilege('anon', 'public.public_contact_submissions', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated', 'public.public_contact_submissions', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role', 'public.public_contact_submissions', 'SELECT,INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'Queue data bypasses contact RPCs'; END IF;
  checks := checks + 1;

  SET LOCAL ROLE service_role;
  IF public.submit_public_contact(NULL, 'support', 'North View', fresh_email, message_text)
      IS DISTINCT FROM '{"status":"invalid"}'::jsonb
    OR public.submit_public_contact(submission_id, 'arbitrary', 'North View', fresh_email, message_text)
      IS DISTINCT FROM '{"status":"invalid"}'::jsonb
    OR public.submit_public_contact(submission_id, 'support', 'North View', E'x@example.test\r\nTo: y@example.test', message_text)
      IS DISTINCT FROM '{"status":"invalid"}'::jsonb
    OR public.submit_public_contact(submission_id, 'support', repeat('n', 121), fresh_email, message_text)
      IS DISTINCT FROM '{"status":"invalid"}'::jsonb
    OR public.submit_public_contact(submission_id, 'support', 'North View', fresh_email, 'short')
      IS DISTINCT FROM '{"status":"invalid"}'::jsonb
    OR public.submit_public_contact(submission_id, 'support', 'North View', fresh_email, repeat('x', 4001))
      IS DISTINCT FROM '{"status":"invalid"}'::jsonb
  THEN RAISE EXCEPTION 'Contact request boundary rejected incorrectly'; END IF;

  IF public.submit_public_contact(submission_id, 'support', ' North View ', ' ' || upper(fresh_email), E'\n' || message_text || E'\r')
      IS DISTINCT FROM '{"status":"received"}'::jsonb
    OR public.submit_public_contact(submission_id, 'support', 'North View', fresh_email, message_text)
      IS DISTINCT FROM '{"status":"received"}'::jsonb
    OR public.submit_public_contact(submission_id, 'support', 'Different Name', fresh_email, message_text)
      IS DISTINCT FROM '{"status":"conflict"}'::jsonb
  THEN RAISE EXCEPTION 'Contact acceptance or normalized deduplication was incorrect'; END IF;
  checks := checks + 1;

  FOR slot IN 1..4 LOOP
    IF public.submit_public_contact(gen_random_uuid(), 'support', 'North View', fresh_email, message_text)
        IS DISTINCT FROM '{"status":"received"}'::jsonb
    THEN RAISE EXCEPTION 'An allowed request consumed the wrong rate limit slot'; END IF;
  END LOOP;
  IF public.submit_public_contact(other_id, 'support', 'North View', upper(fresh_email), message_text)
      IS DISTINCT FROM '{"status":"rate_limited"}'::jsonb
    OR public.submit_public_contact(submission_id, 'support', 'North View', fresh_email, message_text)
      IS DISTINCT FROM '{"status":"received"}'::jsonb
  THEN RAISE EXCEPTION 'Rate limit bypassed or idempotent retry was blocked'; END IF;
  RESET ROLE;
  UPDATE public.public_contact_submissions AS submission
  SET accepted_at = clock_timestamp() - interval '61 minutes'
  WHERE submission.submission_id = contact_test.submission_id;
  SET LOCAL ROLE service_role;
  IF public.submit_public_contact(other_id, 'support', 'North View', fresh_email, message_text)
      IS DISTINCT FROM '{"status":"received"}'::jsonb
  THEN RAISE EXCEPTION 'Rolling email rate limit did not reopen'; END IF;
  checks := checks + 1;

  -- Targeted claims process only the new request and give no duplicate active lease.
  result := public.claim_due_public_contact(12, submission_id);
  claimed := result->'rows'->0;
  first_lease := (claimed->>'lease_token')::uuid;
  IF result->'expired' IS DISTINCT FROM '0'::jsonb
    OR jsonb_array_length(result->'rows') IS DISTINCT FROM 1
    OR claimed->>'submission_id' IS DISTINCT FROM submission_id::text
    OR claimed->>'email' IS DISTINCT FROM fresh_email
    OR claimed->>'name' IS DISTINCT FROM 'North View'
    OR claimed->>'message' IS DISTINCT FROM message_text
    OR first_lease IS NULL
    OR public.claim_due_public_contact(1, submission_id) IS DISTINCT FROM '{"rows":[],"expired":0}'::jsonb
    OR public.finish_public_contact_delivery(submission_id, gen_random_uuid(), 'sent')
      IS DISTINCT FROM '{"status":"stale"}'::jsonb
    OR public.finish_public_contact_delivery(submission_id, first_lease, 'arbitrary')
      IS DISTINCT FROM '{"status":"stale"}'::jsonb
  THEN RAISE EXCEPTION 'Contact work lease granted incorrect access'; END IF;
  RESET ROLE;
  UPDATE public.public_contact_submissions AS submission SET available_at = clock_timestamp() - interval '1 second'
  WHERE submission.submission_id = contact_test.submission_id;
  SET LOCAL ROLE service_role;
  IF public.finish_public_contact_delivery(submission_id, first_lease, 'sent')
      IS DISTINCT FROM '{"status":"stale"}'::jsonb
  THEN RAISE EXCEPTION 'An expired sender could complete the job'; END IF;
  result := public.claim_due_public_contact(1, submission_id);
  current_lease := (result->'rows'->0->>'lease_token')::uuid;
  IF current_lease IS NULL OR current_lease = first_lease OR
    public.finish_public_contact_delivery(submission_id, first_lease, 'sent')
      IS DISTINCT FROM '{"status":"stale"}'::jsonb
  THEN RAISE EXCEPTION 'An abandoned contact lease was not replaced safely'; END IF;
  checks := checks + 1;

  IF public.finish_public_contact_delivery(submission_id, current_lease, 'retry')
      IS DISTINCT FROM '{"status":"queued"}'::jsonb
    OR public.claim_due_public_contact(1, submission_id) IS DISTINCT FROM '{"rows":[],"expired":0}'::jsonb
  THEN RAISE EXCEPTION 'A transient failure did not back off'; END IF;
  RESET ROLE;
  IF NOT EXISTS (
    SELECT 1 FROM public.public_contact_submissions AS submission
    WHERE submission.submission_id = contact_test.submission_id
      AND submission.status = 'queued' AND submission.message = message_text
      AND submission.available_at > clock_timestamp() + interval '2 minutes'
  ) THEN RAISE EXCEPTION 'A delayed retry lost the payload or interval'; END IF;
  UPDATE public.public_contact_submissions AS submission SET available_at = clock_timestamp() - interval '1 second'
  WHERE submission.submission_id = contact_test.submission_id;
  SET LOCAL ROLE service_role;
  result := public.claim_due_public_contact(1, submission_id);
  current_lease := (result->'rows'->0->>'lease_token')::uuid;
  IF public.finish_public_contact_delivery(submission_id, current_lease, 'sent')
      IS DISTINCT FROM '{"status":"sent"}'::jsonb
    OR public.claim_due_public_contact(1, submission_id) IS DISTINCT FROM '{"rows":[],"expired":0}'::jsonb
    OR public.submit_public_contact(submission_id, 'support', 'North View', fresh_email, message_text)
      IS DISTINCT FROM '{"status":"received"}'::jsonb
  THEN RAISE EXCEPTION 'A sent contact request was not finalized idempotently'; END IF;
  RESET ROLE;
  IF NOT EXISTS (
    SELECT 1 FROM public.public_contact_submissions AS submission
    WHERE submission.submission_id = contact_test.submission_id AND submission.status = 'sent'
      AND submission.email IS NULL AND submission.name IS NULL AND submission.message IS NULL
      AND submission.sent_at IS NOT NULL AND submission.lease_token IS NULL
  ) THEN RAISE EXCEPTION 'A sent message retained its private payload'; END IF;
  checks := checks + 1;

  IF public.submit_public_contact(expiring_id, 'general', 'North View', 'expired-' || fresh_email, message_text)
      IS DISTINCT FROM '{"status":"received"}'::jsonb
    OR public.submit_public_contact(retry_limit_id, 'general', 'North View', 'retry-' || fresh_email, message_text)
      IS DISTINCT FROM '{"status":"received"}'::jsonb
  THEN RAISE EXCEPTION 'Could not arrange contact expiry cases'; END IF;
  UPDATE public.public_contact_submissions AS submission SET accepted_at = clock_timestamp() - interval '24 hours'
  WHERE submission.submission_id = expiring_id;
  UPDATE public.public_contact_submissions AS submission SET accepted_at = clock_timestamp() - interval '22 hours 59 minutes 20 seconds'
  WHERE submission.submission_id = retry_limit_id;
  IF public.claim_due_public_contact(1, expiring_id) IS DISTINCT FROM '{"rows":[],"expired":0}'::jsonb
  THEN RAISE EXCEPTION 'A targeted worker could send after the delivery window'; END IF;
  result := public.claim_due_public_contact(1, retry_limit_id);
  current_lease := (result->'rows'->0->>'lease_token')::uuid;
  IF public.finish_public_contact_delivery(retry_limit_id, current_lease, 'retry')
      IS DISTINCT FROM '{"status":"failed"}'::jsonb
  THEN RAISE EXCEPTION 'A retry could outrun the delivery window'; END IF;

  result := public.claim_due_public_contact(1);
  IF result->'expired' IS DISTINCT FROM '1'::jsonb OR jsonb_array_length(result->'rows') IS DISTINCT FROM 1
    OR EXISTS (SELECT 1 FROM public.public_contact_submissions AS submission
      WHERE submission.submission_id = expiring_id AND submission.status <> 'failed')
    OR public.claim_due_public_contact(1)->'expired' IS DISTINCT FROM '0'::jsonb
  THEN RAISE EXCEPTION 'The batch worker did not record an expired request exactly once'; END IF;
  checks := checks + 1;

  UPDATE public.public_contact_submissions AS submission SET accepted_at = clock_timestamp() - interval '8 days'
  WHERE submission.submission_id IN (expiring_id, retry_limit_id, contact_test.submission_id);
  result := public.claim_due_public_contact(0);
  IF result IS DISTINCT FROM '{"rows":[],"expired":0}'::jsonb THEN
    RAISE EXCEPTION 'A cleanup-only sweep claimed work with delivery disabled';
  END IF;
  IF EXISTS (SELECT 1 FROM public.public_contact_submissions AS submission
    WHERE submission.submission_id IN (expiring_id, retry_limit_id, contact_test.submission_id))
  THEN RAISE EXCEPTION 'Retention sweep left old terminal requests or payloads'; END IF;
  checks := checks + 1;

  RAISE EXCEPTION 'PUBLIC_CONTACT_QUEUE_RESULT pass=% fail=0', checks;
END;
$test$;
