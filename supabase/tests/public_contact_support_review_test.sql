DO $suite$
DECLARE
  admin_id uuid := gen_random_uuid();
  second_admin_id uuid := gen_random_uuid();
  revoked_admin_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  alpha uuid := gen_random_uuid();
  bravo uuid := gen_random_uuid();
  young_failed uuid := gen_random_uuid();
  queued_id uuid := gen_random_uuid();
  sending_id uuid := gen_random_uuid();
  sent_id uuid := gen_random_uuid();
  expired_id uuid := gen_random_uuid();
  failed_at timestamptz := clock_timestamp() - interval '25 hours';
  signature regprocedure;
  page_ids uuid[];
  result jsonb;
  private_message constant text := 'Please help with my synthetic contact message.';
  checks integer := 0;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.list_public_contact_support_review(uuid,text,integer,timestamptz,uuid)'::regprocedure,
    'public.get_public_contact_support_review(uuid,uuid)'::regprocedure,
    'public.record_public_contact_support_review(uuid,uuid,text,text)'::regprocedure
  ] LOOP
    IF has_function_privilege('anon', signature::oid, 'EXECUTE')
      OR has_function_privilege('authenticated', signature::oid, 'EXECUTE')
      OR NOT has_function_privilege('service_role', signature::oid, 'EXECUTE')
      OR NOT EXISTS (
        SELECT 1 FROM pg_proc fn WHERE fn.oid = signature::oid AND fn.prosecdef
          AND 'search_path=""' = ANY (fn.proconfig)
      )
    THEN RAISE EXCEPTION 'Contact review exposed a privileged RPC'; END IF;
  END LOOP;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.public_contact_submissions'::regclass)
    OR has_table_privilege('anon', 'public.public_contact_submissions', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated', 'public.public_contact_submissions', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role', 'public.public_contact_submissions', 'SELECT,INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'Review introduced direct queue access'; END IF;
  checks := checks + 1;

  INSERT INTO auth.users (id, email)
  SELECT id, id::text || '@contact-review.test' FROM unnest(ARRAY[admin_id, second_admin_id, revoked_admin_id, customer_id]) AS id;
  INSERT INTO public.profiles (id, email)
  SELECT id, id::text || '@contact-review.test' FROM unnest(ARRAY[admin_id, second_admin_id, revoked_admin_id, customer_id]) AS id;
  PERFORM public.grant_admin_role(admin_id, 'Contact review fixture');
  PERFORM public.grant_admin_role(second_admin_id, 'Second contact review fixture');
  PERFORM public.grant_admin_role(revoked_admin_id, 'Revoked contact review fixture');
  PERFORM public.revoke_admin_role(revoked_admin_id, 'Contact review fixture');
  INSERT INTO public.public_contact_submissions (
    submission_id, request_digest, email_digest, topic, name, email, message,
    accepted_at, status, available_at, lease_token, attempt_count, sent_at
  )
  SELECT id, sha256(convert_to(id::text, 'UTF8')), sha256(convert_to(id::text, 'UTF8')), 'support',
    CASE WHEN status <> 'sent' THEN 'Sample Sender' END,
    CASE WHEN status <> 'sent' THEN id::text || '@sender.test' END,
    CASE WHEN status <> 'sent' THEN private_message END,
    accepted, status, available, lease, attempts, sent
  FROM (VALUES
    (alpha, 'failed', failed_at, NULL::timestamptz, NULL::uuid, 4, NULL::timestamptz),
    (bravo, 'failed', failed_at, NULL, NULL, 1, NULL),
    (young_failed, 'failed', failed_at + interval '30 minutes', NULL, NULL, 0, NULL),
    (queued_id, 'queued', clock_timestamp() - interval '5 minutes', clock_timestamp() + interval '1 minute', NULL, 1, NULL),
    (sending_id, 'sending', clock_timestamp() - interval '5 minutes', clock_timestamp() + interval '1 minute', gen_random_uuid(), 1, NULL),
    (sent_id, 'sent', clock_timestamp() - interval '5 minutes', NULL, NULL, 1, clock_timestamp()),
    (expired_id, 'failed', failed_at - interval '7 days', NULL, NULL, 1, NULL)
  ) AS fixture(id, status, accepted, available, lease, attempts, sent);

  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.list_public_contact_support_review(customer_id, 'needs_review');
    RAISE EXCEPTION 'Customer read private contact queue';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.get_public_contact_support_review(revoked_admin_id, alpha);
    RAISE EXCEPTION 'Revoked administrator read private contact message';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.record_public_contact_support_review(customer_id, alpha, 'needs_review', 'handled');
    RAISE EXCEPTION 'Customer changed private contact review';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  checks := checks + 1;

  BEGIN
    PERFORM public.list_public_contact_support_review(admin_id, 'needs_review', 22);
    RAISE EXCEPTION 'Contact review accepted an unbounded page';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.list_public_contact_support_review(admin_id, 'needs_review', 1, failed_at);
    RAISE EXCEPTION 'Contact review accepted a partial cursor';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  SELECT array_agg(contact.submission_id ORDER BY contact.ordinality) INTO page_ids
  FROM public.list_public_contact_support_review(admin_id, 'needs_review', 1) WITH ORDINALITY contact;
  IF page_ids IS DISTINCT FROM ARRAY[least(alpha, bravo)] THEN
    RAISE EXCEPTION 'Oldest unresolved contact was missing';
  END IF;
  SELECT array_agg(contact.submission_id ORDER BY contact.ordinality) INTO page_ids
  FROM public.list_public_contact_support_review(admin_id, 'needs_review', 21, failed_at, least(alpha, bravo))
    WITH ORDINALITY contact;
  IF page_ids IS DISTINCT FROM ARRAY[greatest(alpha, bravo), young_failed] THEN
    RAISE EXCEPTION 'Tied timestamps were skipped or unrelated contact states leaked';
  END IF;
  SELECT to_jsonb(contact) INTO result
  FROM public.list_public_contact_support_review(admin_id, 'needs_review', 1) AS contact;
  IF result ?| ARRAY['name', 'email', 'message', 'lease_token', 'email_digest', 'request_digest'] THEN
    RAISE EXCEPTION 'Contact queue leaked private fields';
  END IF;
  checks := checks + 1;

  SELECT to_jsonb(contact) INTO result FROM public.get_public_contact_support_review(admin_id, alpha) contact;
  IF result->>'message' IS DISTINCT FROM private_message
    OR result->>'name' IS DISTINCT FROM 'Sample Sender'
    OR result->>'status' IS DISTINCT FROM 'failed'
    OR result ?| ARRAY['lease_token', 'email_digest', 'request_digest']
  THEN RAISE EXCEPTION 'Exact failed detail had incorrect fields'; END IF;
  IF EXISTS (SELECT 1 FROM public.get_public_contact_support_review(admin_id, expired_id)) THEN
    RAISE EXCEPTION 'Expired contact detail was returned before cleanup';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(ARRAY[queued_id, sending_id, sent_id]) AS id
    CROSS JOIN LATERAL public.get_public_contact_support_review(admin_id, id) d
    WHERE d.name IS NOT NULL OR d.email IS NOT NULL OR d.message IS NOT NULL
  ) THEN RAISE EXCEPTION 'A nonfailed message revealed source content'; END IF;
  IF (SELECT count(*) FROM unnest(ARRAY[queued_id, sending_id, sent_id]) AS id
      CROSS JOIN LATERAL public.get_public_contact_support_review(admin_id, id)) <> 3
    THEN RAISE EXCEPTION 'The exact metadata lookup dropped legitimate states'; END IF;
  checks := checks + 1;

  IF public.record_public_contact_support_review(admin_id, queued_id, 'needs_review', 'handled')
      IS DISTINCT FROM '{"status":"unavailable"}'::jsonb
    OR public.record_public_contact_support_review(admin_id, expired_id, 'needs_review', 'handled')
      IS DISTINCT FROM '{"status":"unavailable"}'::jsonb
    OR public.record_public_contact_support_review(admin_id, alpha, 'needs_review', 'replay')
      IS DISTINCT FROM '{"status":"invalid"}'::jsonb
    OR public.record_public_contact_support_review(admin_id, alpha, 'needs_review', 'follow_up')
      IS DISTINCT FROM '{"status":"saved"}'::jsonb
    OR public.record_public_contact_support_review(second_admin_id, alpha, 'needs_review', 'follow_up')
      IS DISTINCT FROM '{"status":"unchanged"}'::jsonb
    OR public.record_public_contact_support_review(second_admin_id, alpha, 'needs_review', 'handled')
      IS DISTINCT FROM '{"status":"changed"}'::jsonb
  THEN RAISE EXCEPTION 'Review did not enforce an idempotent expected-state transition'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.get_public_contact_support_review(admin_id, alpha) contact
    WHERE contact.status = 'failed' AND contact.review_outcome = 'follow_up'
      AND contact.reviewed_by = admin_id AND contact.reviewed_at IS NOT NULL
      AND contact.attempt_count = 4 AND contact.available_at IS NULL AND contact.sent_at IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.list_public_contact_support_review(admin_id, 'follow_up') c WHERE c.submission_id = alpha
  ) THEN RAISE EXCEPTION 'Review requeued the delivery or lost the follow-up case'; END IF;
  checks := checks + 1;

  IF public.record_public_contact_support_review(second_admin_id, alpha, 'follow_up', 'handled')
      IS DISTINCT FROM '{"status":"saved"}'::jsonb
    OR public.record_public_contact_support_review(admin_id, alpha, 'follow_up', 'follow_up')
      IS DISTINCT FROM '{"status":"changed"}'::jsonb
    OR public.claim_due_public_contact(1, alpha)
      IS DISTINCT FROM '{"rows":[],"expired":0}'::jsonb
  THEN RAISE EXCEPTION 'Handling permitted a reversal or an external replay'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.get_public_contact_support_review(admin_id, alpha) d
    WHERE d.status = 'failed' AND d.review_outcome = 'handled' AND d.reviewed_by = second_admin_id
  ) THEN RAISE EXCEPTION 'Handled detail lost the review or changed delivery status'; END IF;
  checks := checks + 1;

  RESET ROLE;
  IF (SELECT count(*) FROM public.audit_log
      WHERE action = 'public_contact_review_recorded' AND entity_id = alpha) <> 2
    OR NOT EXISTS (
      SELECT 1 FROM public.audit_log event
      JOIN public.public_contact_submissions contact ON contact.submission_id = event.entity_id
      WHERE event.entity_id = alpha AND event.user_id = second_admin_id
        AND event.created_at = contact.reviewed_at
        AND event.details = '{"previous_outcome":"follow_up","outcome":"handled"}'::jsonb
    )
    OR EXISTS (
      SELECT 1 FROM public.audit_log event WHERE event.entity_id = alpha
        AND event.details ?| ARRAY['name', 'email', 'message']
    )
  THEN RAISE EXCEPTION 'Review audit lost actor/time or recorded private content or a repeat'; END IF;

  DELETE FROM public.profiles WHERE id = second_admin_id;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.public_contact_submissions c WHERE c.submission_id = alpha
      AND c.review_outcome = 'handled' AND c.reviewed_at IS NOT NULL AND c.reviewed_by IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.audit_log event
    WHERE event.entity_id = alpha AND event.user_id IS NULL
      AND event.details->>'outcome' = 'handled'
  ) THEN RAISE EXCEPTION 'Removing a reviewer blocked account deletion or erased the review outcome'; END IF;
  checks := checks + 1;

  UPDATE public.public_contact_submissions SET accepted_at = clock_timestamp() - interval '8 days' WHERE submission_id = alpha;
  SET LOCAL ROLE service_role;
  PERFORM public.claim_due_public_contact(0);
  IF EXISTS (SELECT 1 FROM public.get_public_contact_support_review(admin_id, alpha))
    THEN RAISE EXCEPTION 'Handled review bypassed the privacy purge'; END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.public_contact_submissions WHERE submission_id IN (alpha, expired_id))
    THEN RAISE EXCEPTION 'Privacy purge failed to remove a reviewed or overdue contact'; END IF;
  checks := checks + 1;

  RAISE EXCEPTION 'PUBLIC_CONTACT_SUPPORT_REVIEW_RESULT pass=% fail=0', checks;
END;
$suite$;
