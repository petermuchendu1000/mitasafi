DO $$
DECLARE
  signature constant text := 'public.list_admin_audit_events(uuid,text,text,uuid,uuid,timestamptz,timestamptz,timestamptz,uuid,integer)';
  secret constant text := 'Private email audit-contact@test.invalid or phone 0712345678';
  main_at constant timestamptz := '2077-10-06 12:30:00.123456+00';
  admin_user uuid := gen_random_uuid();
  older_admin uuid := gen_random_uuid();
  provider_user uuid := gen_random_uuid();
  customer_user uuid := gen_random_uuid();
  provider_record uuid;
  role_record uuid;
  booking_record uuid;
  catalog_service uuid;
  catalog_type uuid;
  payout_record uuid;
  review_record uuid;
  report_record uuid;
  paid_event uuid := 'cccccccc-0000-4000-8000-000000000001';
  forged_event uuid := 'bbbbbbbb-0000-4000-8000-000000000001';
  unknown_event uuid := 'aaaaaaaa-0000-4000-8000-000000000001';
  verification_event uuid;
  durable_verification_event uuid;
  submitted_at timestamptz;
  hide_event uuid;
  restore_event uuid;
  erasure_event uuid;
  first_page record;
  result jsonb;
  pass integer := 0;
BEGIN
  IF has_function_privilege('anon', signature, 'EXECUTE')
    OR has_function_privilege('authenticated', signature, 'EXECUTE')
    OR NOT has_function_privilege('service_role', signature, 'EXECUTE')
    OR has_function_privilege('service_role', 'public.admin_audit_visible_operator(uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.admin_audit_live_profile(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Audit returns data to an inappropriate database role';
  END IF;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES
    (admin_user, 'timeline-admin@test.invalid'), (older_admin, 'timeline-previous-admin@test.invalid'),
    (provider_user, 'timeline-provider@test.invalid'), (customer_user, 'timeline-customer@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (admin_user, 'timeline-admin@test.invalid'), (older_admin, 'timeline-previous-admin@test.invalid'),
    (provider_user, 'timeline-provider@test.invalid'), (customer_user, 'timeline-customer@test.invalid');
  PERFORM public.grant_admin_role(admin_user, 'Audit timeline fixture');
  role_record := (public.grant_admin_role(older_admin, secret)->>'role_id')::uuid;
  PERFORM public.revoke_admin_role(older_admin, secret);

  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.list_admin_audit_events(admin_user);
    RAISE EXCEPTION 'An authenticated database role could call the projection with an admin UUID';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.list_admin_audit_events(customer_user);
    RAISE EXCEPTION 'Service-role call accepted an ordinary user UUID';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.list_admin_audit_events(older_admin);
    RAISE EXCEPTION 'Revoked admin could still read the audit';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  pass := pass + 1;

  BEGIN
    PERFORM public.list_admin_audit_events(admin_user, p_limit => 102);
    RAISE EXCEPTION 'Service caller bypassed the audit maximum';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.list_admin_audit_events(admin_user, p_before_at => main_at);
    RAISE EXCEPTION 'Incomplete keyset was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.list_admin_audit_events(admin_user, p_from => main_at, p_until => main_at);
    RAISE EXCEPTION 'Empty time interval was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  pass := pass + 1;
  RESET ROLE;

  INSERT INTO public.service_providers (user_id, business_name, is_active, is_verified, wallet_balance, total_earnings)
  VALUES (provider_user, 'Audit QA provider', true, true, 1000, 1000) RETURNING id INTO provider_record;
  SELECT id, service_type_id INTO STRICT catalog_service, catalog_type
  FROM public.services WHERE slug = 'standard-house-cleaning';
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
  VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted')
  RETURNING id INTO booking_record;
  INSERT INTO public.reviews (booking_id, reviewer_id, provider_id, service_id, rating, review_text)
  VALUES (booking_record, customer_user, provider_record, catalog_service, '4', secret) RETURNING id INTO review_record;
  INSERT INTO public.review_reports (review_id, reporter_id, reason, status, decided_at, decided_by,
    decision_reason, reviewed_evidence, restored_at, restored_by, restore_reason)
  VALUES (review_record, customer_user, secret, 'restored', main_at - interval '1 second', admin_user,
    secret, jsonb_build_object('review_text', secret), main_at - interval '0.5 seconds', admin_user, secret)
  RETURNING id INTO report_record;
  INSERT INTO public.provider_documents (provider_id, document_type, document_url, status, reviewed_at, reviewed_by, rejection_reason)
  VALUES (provider_record, 'national_id', provider_user::text || '/private-id.png', 'rejected', main_at - interval '2 seconds', admin_user, secret),
    (provider_record, 'selfie_with_id', provider_user::text || '/private-selfie.png', 'rejected', main_at - interval '2 seconds', admin_user, secret);

  SET LOCAL ROLE service_role;
  payout_record := (public.request_provider_payout(provider_record, 200.50, 'mpesa', '254700004321', 'PO-0123ABCDEFGHI')->>'payout_id')::uuid;
  IF payout_record IS NULL THEN RAISE EXCEPTION 'Audit fixture could not request a payout'; END IF;
  INSERT INTO public.audit_log (id, created_at, entity_type, entity_id, user_id, user_role, action, details, ip_address, user_agent)
  VALUES
    (paid_event, main_at, 'provider_payout', payout_record, older_admin, 'admin', 'provider_payout_review_record_paid',
      jsonb_build_object('previous_status', 'processing', 'amount', 200.50, 'currency', 'KES', 'reason', secret,
        'receipt', 'QAXYZ12345'), '192.0.2.1', secret),
    (forged_event, main_at, 'provider_payout', payout_record, customer_user, 'admin', 'provider_payout_review_record_paid',
      jsonb_build_object('previous_status', secret, 'amount', '200.50', 'currency', 'KES'), NULL, NULL),
    (unknown_event, main_at, secret, provider_record, older_admin, 'admin', secret, jsonb_build_object('secret', secret), NULL, NULL),
    (gen_random_uuid(), NULL, 'provider', provider_record, older_admin, 'admin', 'provider_account_suspended', NULL, NULL, NULL);

  SELECT to_jsonb(event) INTO STRICT result FROM public.list_admin_audit_events(admin_user, 'payouts',
    p_action => 'provider_payout_review_record_paid', p_reference_id => paid_event) AS event;
  IF result->>'subject_id' IS DISTINCT FROM payout_record::text OR result->>'actor_id' IS DISTINCT FROM older_admin::text
    OR result->>'previous_status' IS DISTINCT FROM 'processing' OR result->>'new_status' IS DISTINCT FROM 'completed'
    OR (result->>'amount')::numeric IS DISTINCT FROM 200.50 OR result->>'currency' IS DISTINCT FROM 'KES'
    OR result ?| ARRAY['details', 'user_agent', 'ip_address', 'reason', 'email', 'receipt']
    OR result::text LIKE '%QAXYZ12345%' OR result::text LIKE '%audit-contact%' THEN
    RAISE EXCEPTION 'The typed payout event omitted evidence or spilled private data: %', result;
  END IF;
  SELECT to_jsonb(event) INTO STRICT result FROM public.list_admin_audit_events(admin_user, 'payouts',
    p_reference_id => forged_event) AS event;
  IF result->>'actor_id' IS NOT NULL OR result->>'previous_status' IS NOT NULL OR result->>'amount' IS NOT NULL
    OR EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, 'payouts', p_actor_id => customer_user)) THEN
    RAISE EXCEPTION 'Non-admin actor or unrecognized structured evidence was displayed or searchable';
  END IF;
  pass := pass + 1;

  IF (SELECT count(*) FROM public.list_admin_audit_events(admin_user, 'accounts', p_reference_id => role_record)) <> 2
    OR EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, 'accounts', p_reference_id => older_admin))
    OR EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, 'accounts', p_reference_id => role_record) AS event
      WHERE to_jsonb(event)::text LIKE '%audit-contact%' OR to_jsonb(event)::text LIKE '%' || older_admin::text || '%') THEN
    RAISE EXCEPTION 'Role audit lookup exposed input reasons or failed to preserve grant and revoke correlation';
  END IF;
  pass := pass + 1;

  SELECT to_jsonb(event) INTO STRICT result FROM public.list_admin_audit_events(admin_user, 'other',
    p_reference_id => unknown_event) AS event;
  IF result->>'action' IS DISTINCT FROM 'other_event' OR result->>'subject_type' IS DISTINCT FROM 'unknown'
    OR result->>'subject_id' IS NOT NULL OR result->>'actor_role' IS NOT NULL OR result->>'actor_id' IS NOT NULL
    OR result::text LIKE '%audit-contact%' OR EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, 'other',
      p_reference_id => provider_record)) THEN
    RAISE EXCEPTION 'Unknown actions or their private attributes were exposed';
  END IF;
  pass := pass + 1;

  SELECT event.id, event.occurred_at INTO STRICT first_page FROM public.list_admin_audit_events(admin_user,
    p_from => main_at, p_until => main_at + interval '1 second', p_limit => 1) AS event;
  IF first_page.id IS DISTINCT FROM paid_event OR first_page.occurred_at IS DISTINCT FROM main_at
    OR (SELECT array_agg(event.id) FROM public.list_admin_audit_events(admin_user,
      p_from => main_at, p_until => main_at + interval '1 second',
      p_before_at => first_page.occurred_at, p_before_id => first_page.id) AS event) IS DISTINCT FROM ARRAY[forged_event, unknown_event]
    OR EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, p_from => main_at - interval '0.1 seconds', p_until => main_at)) THEN
    RAISE EXCEPTION 'Equal timestamps or half-open date ranges broke audit pagination';
  END IF;
  pass := pass + 1;

  SELECT event.id INTO STRICT verification_event FROM public.list_admin_audit_events(admin_user, 'verification',
    p_action => 'provider_verification_rejected', p_reference_id => provider_record, p_actor_id => admin_user) AS event
  WHERE event.subject_id = provider_record AND event.previous_status = 'pending' AND event.new_status = 'rejected';
  SELECT to_jsonb(event) INTO STRICT result FROM public.list_admin_audit_events(admin_user, 'verification',
    p_reference_id => verification_event) AS event;
  IF result::text LIKE '%private-id%' OR result::text LIKE '%audit-contact%' OR result ? 'document_url'
    OR (result->>'occurred_at')::timestamptz IS DISTINCT FROM main_at - interval '2 seconds' THEN
    RAISE EXCEPTION 'Verification grouping lost date precision or exposed identifying evidence: %', result;
  END IF;
  pass := pass + 1;

  RESET ROLE;
  INSERT INTO public.provider_verification_reviews (provider_id, status)
  VALUES (provider_record, 'pending') RETURNING public.provider_verification_reviews.submitted_at INTO submitted_at;
  INSERT INTO public.provider_documents (provider_id, document_type, document_url, status)
  VALUES (provider_record, 'national_id', provider_user::text || '/replacement-id.png', 'pending');
  SET LOCAL ROLE service_role;
  IF NOT public.review_provider_verification(provider_record, admin_user, submitted_at) THEN
    RAISE EXCEPTION 'The actual verification writer could not approve a pending review';
  END IF;
  SELECT event.id INTO STRICT durable_verification_event FROM public.list_admin_audit_events(admin_user, 'verification',
    p_action => 'provider_verification_approved', p_reference_id => provider_record, p_actor_id => admin_user) AS event
  WHERE event.previous_status = 'pending' AND event.new_status = 'approved';
  IF (SELECT count(*) FROM public.list_admin_audit_events(admin_user, 'verification',
    p_action => 'provider_verification_approved', p_reference_id => provider_record)) <> 1
    OR NOT EXISTS (SELECT 1 FROM public.audit_log AS event WHERE event.id = durable_verification_event
      AND event.details IS NULL AND event.user_id = admin_user) THEN
    RAISE EXCEPTION 'Recorded verification decision was duplicated or copied document evidence';
  END IF;
  RESET ROLE;
  DELETE FROM public.provider_documents WHERE provider_id = provider_record AND status = 'approved';
  SET LOCAL ROLE service_role;
  IF NOT EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, 'verification',
    p_reference_id => durable_verification_event) AS event WHERE event.action = 'provider_verification_approved') THEN
    RAISE EXCEPTION 'Approved verification vanished from the audit when its documents were removed';
  END IF;
  pass := pass + 1;

  SELECT event.id INTO STRICT hide_event FROM public.list_admin_audit_events(admin_user, 'reviews',
    'review_report_hidden', report_record, admin_user) AS event WHERE event.previous_status = 'pending' AND event.new_status = 'hidden';
  SELECT event.id INTO STRICT restore_event FROM public.list_admin_audit_events(admin_user, 'reviews',
    'review_report_restored', report_record, admin_user) AS event WHERE event.previous_status = 'hidden' AND event.new_status = 'restored';
  IF hide_event = restore_event OR EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, 'reviews',
    p_reference_id => report_record) AS event WHERE to_jsonb(event)::text LIKE '%audit-contact%') THEN
    RAISE EXCEPTION 'Moderation projection combined decisions or leaked private review evidence';
  END IF;
  pass := pass + 1;

  PERFORM public.erase_account(older_admin, secret);
  SELECT event.id INTO STRICT erasure_event FROM public.audit_log AS event
  WHERE event.entity_id = older_admin AND event.action = 'account_erased';
  SELECT to_jsonb(event) INTO STRICT result FROM public.list_admin_audit_events(admin_user, 'accounts',
    p_reference_id => erasure_event) AS event;
  IF result->>'subject_id' IS NOT NULL OR result->>'actor_id' IS NOT NULL OR result->>'actor_role' IS DISTINCT FROM 'system'
    OR result::text LIKE '%' || older_admin::text || '%' OR result::text LIKE '%audit-contact%'
    OR EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, 'accounts', p_reference_id => role_record))
    OR EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, p_actor_id => older_admin))
    OR EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, p_reference_id => paid_event) AS event WHERE event.actor_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Erased personal identity or related account role remained available through audit lookup';
  END IF;
  pass := pass + 1;

  PERFORM public.erase_account(provider_user, 'Erasure for private audit fixture');
  SELECT to_jsonb(event) INTO STRICT result FROM public.list_admin_audit_events(admin_user, 'payouts',
    p_reference_id => paid_event) AS event;
  IF result->>'subject_id' IS NOT NULL OR result->>'amount' IS NOT NULL OR result->>'previous_status' IS NOT NULL
    OR EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, p_reference_id => payout_record))
    OR EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, p_reference_id => hide_event))
    OR EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, p_reference_id => verification_event))
    OR EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, 'verification', p_reference_id => provider_record))
    OR NOT EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, 'verification',
      p_reference_id => durable_verification_event) AS event WHERE event.subject_id IS NULL) THEN
    RAISE EXCEPTION 'Retained work exposed an erased provider through an operational record or computed event reference';
  END IF;
  pass := pass + 1;
  RESET ROLE;

  RAISE EXCEPTION 'ADMIN_AUDIT_TIMELINE_RESULT pass=% fail=0', pass;
END;
$$;
