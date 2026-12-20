DO $test$
DECLARE
  actor uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  actor_email text := 'alerts-' || gen_random_uuid()::text || '@test.invalid';
  guest_email text := 'guest-' || gen_random_uuid()::text || '@test.invalid';
  actor_phone text := '+254712300017';
  account_alert uuid;
  guest_alert uuid;
  other_alert uuid;
  keyword_alert uuid;
  tour_alert uuid;
  combined_alert uuid;
  modern_alert uuid;
  browse_alert uuid;
  email_job uuid;
  sms_job uuid;
  email_lease uuid;
  sms_lease uuid;
  cursor_at timestamptz := clock_timestamp() - interval '2 minutes';
  fixture_listing uuid := gen_random_uuid();
  digest jsonb := jsonb_build_object('listings', jsonb_build_array(fixture_listing), 'text', 'A new home matches your alert.',
    'unsubscribe_url', 'https://example.invalid/search-alerts/manage?token=sample');
  account_request jsonb;
  guest_request jsonb;
  answer jsonb;
  jobs jsonb;
  owner_read_columns constant text[] := ARRAY[
    'areas', 'available_now', 'bedrooms_max', 'bedrooms_min', 'browse_filters',
    'created_at', 'email', 'email_confirmed_at', 'email_delivery_needs_review',
    'frequency', 'has_tour', 'id', 'intent', 'is_active', 'last_email_sent_at',
    'last_sent_at', 'last_sms_sent_at', 'matches_count', 'name', 'notify_email',
    'notify_sms', 'phone', 'price_max', 'price_min', 'property_types',
    'search_query', 'sms_confirmed_at', 'sms_delivery_needs_review', 'source',
    'source_listing_id', 'user_id', 'verified_only'
  ];
  checks integer := 0;
BEGIN
  -- Effective column privileges catch grants that a table-only check misses.
  IF has_any_column_privilege('anon', 'public.search_alerts', 'SELECT,INSERT,UPDATE,REFERENCES')
    OR has_table_privilege('anon', 'public.search_alerts', 'DELETE,TRUNCATE,TRIGGER')
    OR has_any_column_privilege('authenticated', 'public.search_alerts', 'INSERT,UPDATE,REFERENCES')
    OR has_table_privilege('authenticated', 'public.search_alerts', 'SELECT,DELETE,TRUNCATE,TRIGGER')
    OR has_table_privilege('service_role', 'public.search_alert_digests', 'SELECT')
    OR has_function_privilege('anon', 'public.match_listing_to_alerts(uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.create_search_alert(jsonb,uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.apply_search_alert_action(uuid,text,text)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.begin_search_alert_digest(uuid,uuid)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.claim_search_alert_digest(text,text[],integer)', 'EXECUTE')
  THEN RAISE EXCEPTION 'Unsafe search alert privileges'; END IF;
  checks := checks + 1;

  IF ARRAY(
    SELECT attribute.attname::text
    FROM pg_attribute AS attribute
    WHERE attribute.attrelid = 'public.search_alerts'::regclass
      AND attribute.attnum > 0 AND NOT attribute.attisdropped
      AND has_column_privilege('authenticated', 'public.search_alerts', attribute.attnum, 'SELECT')
    ORDER BY attribute.attname::text COLLATE "C"
  ) IS DISTINCT FROM ARRAY(
    SELECT expected.name
    FROM unnest(owner_read_columns) AS expected(name)
    ORDER BY expected.name COLLATE "C"
  ) THEN RAISE EXCEPTION 'Unexpected authenticated search alert read projection'; END IF;
  checks := checks + 1;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid = 'public.search_alerts'::regclass AND relrowsecurity
  ) OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'search_alerts') <> 1
    OR NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'search_alerts'
        AND policyname = 'Users can view own alerts' AND cmd = 'SELECT'
        AND roles = ARRAY['authenticated']::name[] AND permissive = 'PERMISSIVE'
        AND qual = '(auth.uid() = user_id)' AND with_check IS NULL
    )
  THEN RAISE EXCEPTION 'Unexpected search alert owner-read policy'; END IF;
  checks := checks + 1;

  -- The CI auth schema lacks managed confirmation fields.
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text;
  INSERT INTO auth.users (id, email, phone, email_confirmed_at, phone_confirmed_at) VALUES
    (actor, actor_email, actor_phone, statement_timestamp(), statement_timestamp()),
    (stranger, 'other-' || stranger::text || '@test.invalid', NULL, statement_timestamp(), NULL);
  INSERT INTO public.profiles (id, email) SELECT id, email FROM auth.users WHERE id IN (actor, stranger);
  INSERT INTO public.listings (id, landlord_id, title, description, property_type, address, area, rent_amount, status, published_at)
  VALUES (fixture_listing, actor, 'Test public search match', 'Private synthetic fixture', 'apartment', 'Test street', 'Kisumu', 12000, 'active', cursor_at);
  account_request := jsonb_build_object('email', actor_email, 'phone', actor_phone, 'frequency', 'weekly',
    'notify_email', true, 'notify_sms', true, 'areas', jsonb_build_array('Kisumu', 'Nakuru', 'Kisumu'));
  guest_request := jsonb_build_object('email', guest_email, 'name', 'Guest alert', 'notify_email', true, 'frequency', 'daily');

  SET LOCAL ROLE service_role;
  answer := public.create_search_alert(account_request || jsonb_build_object('user_id', stranger), actor);
  account_alert := (answer->>'id')::uuid;
  IF account_alert IS NULL OR answer->>'status' IS DISTINCT FROM 'created' OR answer->'email_confirmed' IS DISTINCT FROM 'true'::jsonb
    OR answer->'confirmation_requested' IS DISTINCT FROM 'false'::jsonb
    OR public.create_search_alert(account_request || '{"areas":["Nakuru","Kisumu"]}', actor)->>'id' IS DISTINCT FROM account_alert::text
    OR public.create_search_alert(account_request, NULL)->>'status' IS DISTINCT FROM 'unavailable'
    OR public.create_search_alert(account_request, stranger)->>'status' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'Enrollment used an unproved phone, reassigned owner or lost a legitimate duplicate'; END IF;
  answer := public.create_search_alert(guest_request);
  guest_alert := (answer->>'id')::uuid;
  IF guest_alert IS NULL OR answer->>'status' IS DISTINCT FROM 'created' OR answer->'email_confirmed' IS DISTINCT FROM 'false'::jsonb
    OR answer->'confirmation_requested' IS DISTINCT FROM 'true'::jsonb
    OR public.create_search_alert(guest_request)->'confirmation_requested' IS DISTINCT FROM 'false'::jsonb
    OR public.create_search_alert(guest_request || '{"name":"Second guest alert"}')->>'status' IS DISTINCT FROM 'rate_limited'
    OR public.reserve_search_alert_digest(guest_alert, 'email', NULL, cursor_at, digest)->>'status' IS DISTINCT FROM 'unavailable'
    OR public.apply_search_alert_action(guest_alert, 'confirm-email', actor_email)->>'status' IS DISTINCT FROM 'unavailable'
    OR public.apply_search_alert_action(guest_alert, 'confirm-email', upper(guest_email))->>'status' IS DISTINCT FROM 'confirmed'
  THEN RAISE EXCEPTION 'Guest verification or confirmation admission was incorrect'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = account_alert AND user_id = actor
      AND phone = actor_phone AND sms_confirmed_at IS NOT NULL AND email_confirmed_at IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = guest_alert AND user_id IS NULL AND email_confirmed_at IS NOT NULL)
  THEN RAISE EXCEPTION 'Enrollment did not retain the correct actor and proof'; END IF;
  checks := checks + 1;
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  SET LOCAL ROLE authenticated;
  IF NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = account_alert)
    OR EXISTS (SELECT 1 FROM public.search_alerts WHERE id = guest_alert)
  THEN RAISE EXCEPTION 'Dashboard cannot see own alert or can see guest data'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', stranger::text, true);
  SET LOCAL ROLE authenticated;
  IF EXISTS (SELECT 1 FROM public.search_alerts WHERE id IN (guest_alert, account_alert))
  THEN RAISE EXCEPTION 'Another account saw search alert data'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE authenticated;
  IF EXISTS (SELECT 1 FROM public.search_alerts WHERE id IN (guest_alert, account_alert))
  THEN RAISE EXCEPTION 'A session without an account saw search alert data'; END IF;
  RESET ROLE;
  checks := checks + 1;

  SET LOCAL ROLE service_role;
  keyword_alert := (public.create_search_alert(account_request || '{"search_query":"  near campus  "}', actor)->>'id')::uuid;
  tour_alert := (public.create_search_alert(account_request || '{"has_tour":true}', actor)->>'id')::uuid;
  combined_alert := (public.create_search_alert(account_request || '{"search_query":"near campus","has_tour":true}', actor)->>'id')::uuid;
  modern_alert := (public.create_search_alert(account_request || '{"browse_filters":{}}', actor)->>'id')::uuid;
  browse_alert := (public.create_search_alert(account_request || '{"browse_filters":{"area":"  Naivasha ",
    "location":"  Nakuru-County ","currency":"KES","residential":false}}', actor)->>'id')::uuid;
  IF (SELECT count(DISTINCT id) FROM unnest(ARRAY[account_alert, keyword_alert, tour_alert, combined_alert, modern_alert, browse_alert]) AS ids(id)) <> 6
    OR public.create_search_alert(account_request || '{"search_query":"near campus","has_tour":false}', actor)->>'id' IS DISTINCT FROM keyword_alert::text
    OR public.create_search_alert(account_request || '{"search_query":"   ","has_tour":null}', actor)->>'id' IS DISTINCT FROM account_alert::text
    OR public.create_search_alert(account_request || '{"browse_filters":{"residential":false,"area":"Naivasha",
      "location":"nakuru-county","currency":"KES"}}', actor)->>'id' IS DISTINCT FROM browse_alert::text
    OR public.create_search_alert(account_request || jsonb_build_object('search_query', repeat('x', 160)), actor)->>'status' IS DISTINCT FROM 'created'
    OR public.create_search_alert(account_request || jsonb_build_object('search_query', repeat('x', 161)), actor)->>'status' IS DISTINCT FROM 'unavailable'
    OR public.create_search_alert(account_request || '{"search_query":42,"has_tour":"true"}', actor)->>'status' IS DISTINCT FROM 'unavailable'
    OR public.create_search_alert(account_request || '{"browse_filters":{"location":"wrong slug"}}', actor)->>'status' IS DISTINCT FROM 'unavailable'
    OR public.create_search_alert(account_request || '{"browse_filters":{"currency":"USD"}}', actor)->>'status' IS DISTINCT FROM 'unavailable'
    OR public.create_search_alert(account_request || '{"browse_filters":{"residential":"false"}}', actor)->>'status' IS DISTINCT FROM 'unavailable'
    OR public.create_search_alert(account_request || '{"browse_filters":{"unknown":"value"}}', actor)->>'status' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'Browse filters did not preserve exact normalized enrollment'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  SET LOCAL ROLE authenticated;
  IF NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = account_alert AND search_query IS NULL AND NOT has_tour AND browse_filters IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = keyword_alert AND search_query = 'near campus' AND NOT has_tour)
    OR NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = tour_alert AND search_query IS NULL AND has_tour)
    OR NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = combined_alert AND search_query = 'near campus' AND has_tour)
    OR NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = modern_alert AND browse_filters = '{}'::jsonb)
    OR NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = browse_alert AND browse_filters =
      '{"area":"Naivasha","location":"nakuru-county","currency":"KES","residential":false}'::jsonb)
  THEN RAISE EXCEPTION 'Stored Browse values are inaccurate or unavailable to the owner'; END IF;
  RESET ROLE;
  checks := checks + 1;

  SET LOCAL ROLE service_role;
  IF public.reserve_search_alert_digest(account_alert, 'email', NULL, cursor_at, digest)->>'status' IS DISTINCT FROM 'queued'
    OR public.reserve_search_alert_digest(account_alert, 'sms', NULL, cursor_at, digest)->>'status' IS DISTINCT FROM 'queued'
    OR public.reserve_search_alert_digest(account_alert, 'email', NULL, cursor_at, digest || '{"text":"Changed"}')->>'status' IS DISTINCT FROM 'busy'
  THEN RAISE EXCEPTION 'Digest enrollment was not single-flight per channel'; END IF;
  jobs := public.claim_search_alert_digest('recovery', ARRAY['email','sms'], 10)->'jobs';
  IF jsonb_array_length(jobs) <> 2 THEN RAISE EXCEPTION 'Recovery did not lease both channels'; END IF;
  SELECT (item->>'id')::uuid, (item->>'lease_token')::uuid INTO email_job, email_lease
  FROM jsonb_array_elements(jobs) AS items(item) WHERE item->>'channel' = 'email' AND item->'payload' = digest;
  SELECT (item->>'id')::uuid, (item->>'lease_token')::uuid INTO sms_job, sms_lease
  FROM jsonb_array_elements(jobs) AS items(item) WHERE item->>'channel' = 'sms' AND item->>'contact' = actor_phone;
  IF email_job IS NULL OR sms_job IS NULL
    OR public.claim_search_alert_digest('weekly', ARRAY['email','sms'], 10)->'jobs' IS DISTINCT FROM '[]'::jsonb
    OR public.finish_search_alert_digest(email_job, email_lease, 'accepted')->>'status' IS DISTINCT FROM 'stale'
    OR public.begin_search_alert_digest(email_job, email_lease)->>'status' IS DISTINCT FROM 'ready'
    OR public.begin_search_alert_digest(email_job, email_lease)->>'status' IS DISTINCT FROM 'stale'
    OR public.finish_search_alert_digest(email_job, email_lease, 'retry')->>'status' IS DISTINCT FROM 'queued'
    OR public.begin_search_alert_digest(sms_job, sms_lease)->>'status' IS DISTINCT FROM 'ready'
    OR public.finish_search_alert_digest(sms_job, sms_lease, 'uncertain')->>'status' IS DISTINCT FROM 'review'
  THEN RAISE EXCEPTION 'Digest ownership, begin or failure state was incorrect'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = account_alert
      AND last_notified_at IS NULL AND last_sms_notified_at IS NULL AND last_sent_at IS NULL AND sms_delivery_needs_review)
  THEN RAISE EXCEPTION 'A failed or ambiguous send advanced delivery history'; END IF;
  checks := checks + 1;

  UPDATE public.listings SET status = 'paused' WHERE id = fixture_listing;
  UPDATE public.search_alert_digests SET due_at = clock_timestamp() - interval '1 second' WHERE id = email_job;
  SET LOCAL ROLE service_role;
  answer := public.claim_search_alert_digest('recovery', ARRAY['email','sms'], 10)->'jobs'->0;
  IF answer->>'id' IS DISTINCT FROM email_job::text OR answer->'payload' IS DISTINCT FROM digest
    OR answer->>'lease_token' IS NOT DISTINCT FROM email_lease::text
    OR public.begin_search_alert_digest(email_job, (answer->>'lease_token')::uuid)->>'status' IS DISTINCT FROM 'ready'
    OR public.finish_search_alert_digest(email_job, (answer->>'lease_token')::uuid, 'accepted')->>'status' IS DISTINCT FROM 'sent'
    OR public.reserve_search_alert_digest(account_alert, 'email', NULL, cursor_at, digest)->>'status' IS DISTINCT FROM 'stale'
    OR public.reserve_search_alert_digest(account_alert, 'sms', NULL, cursor_at, digest)->>'status' IS DISTINCT FROM 'review'
  THEN RAISE EXCEPTION 'Recovery changed email data or allowed repeat SMS'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = account_alert
      AND last_notified_at = cursor_at AND last_email_sent_at = last_sent_at AND last_sent_at > cursor_at
      AND last_sms_notified_at IS NULL AND last_sms_sent_at IS NULL AND matches_count = 1)
  THEN RAISE EXCEPTION 'Acceptance did not distinguish the sent timestamp and each cursor'; END IF;
  UPDATE public.listings SET status = 'active' WHERE id = fixture_listing;
  SET LOCAL ROLE service_role;
  other_alert := (public.create_search_alert(jsonb_build_object('phone', actor_phone, 'notify_sms', true,
    'name', 'SMS accepted case'), actor)->>'id')::uuid;
  IF public.reserve_search_alert_digest(other_alert, 'sms', NULL, cursor_at, digest)->>'status' IS DISTINCT FROM 'queued'
  THEN RAISE EXCEPTION 'Could not reserve an SMS-only delivery'; END IF;
  answer := public.claim_search_alert_digest('instant', ARRAY['sms'], 1)->'jobs'->0;
  sms_job := (answer->>'id')::uuid;
  sms_lease := (answer->>'lease_token')::uuid;
  IF answer->>'alert_id' IS DISTINCT FROM other_alert::text
    OR public.begin_search_alert_digest(sms_job, sms_lease)->>'status' IS DISTINCT FROM 'ready'
    OR public.finish_search_alert_digest(sms_job, sms_lease, 'accepted')->>'status' IS DISTINCT FROM 'sent'
    OR public.finish_search_alert_digest(sms_job, sms_lease, 'accepted')->>'status' IS DISTINCT FROM 'stale'
  THEN RAISE EXCEPTION 'SMS acceptance was not independent or accepted twice'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = other_alert
      AND last_sms_notified_at = cursor_at AND last_sms_sent_at = last_sent_at AND last_sent_at > cursor_at
      AND last_notified_at IS NULL AND last_email_sent_at IS NULL AND matches_count = 1)
  THEN RAISE EXCEPTION 'SMS-only acceptance advanced email history or omitted sent history'; END IF;
  checks := checks + 1;

  SET LOCAL ROLE service_role;
  IF public.reserve_search_alert_digest(guest_alert, 'email', NULL, cursor_at, digest)->>'status' IS DISTINCT FROM 'queued'
  THEN RAISE EXCEPTION 'Verified guest could not reserve email'; END IF;
  answer := public.claim_search_alert_digest('daily', ARRAY['email'], 1)->'jobs'->0;
  IF answer->>'alert_id' IS DISTINCT FROM guest_alert::text
    OR public.apply_search_alert_action(guest_alert, 'unsubscribe-email')->>'status' IS DISTINCT FROM 'unsubscribed'
    OR public.apply_search_alert_action(guest_alert, 'unsubscribe-email')->>'status' IS DISTINCT FROM 'unsubscribed'
    OR public.begin_search_alert_digest((answer->>'id')::uuid, (answer->>'lease_token')::uuid)->>'status' IS DISTINCT FROM 'stale'
    OR public.apply_search_alert_action(guest_alert, 'confirm-email', guest_email)->>'status' IS DISTINCT FROM 'unavailable'
    OR public.apply_search_alert_action(account_alert, 'unsubscribe-sms')->>'status' IS DISTINCT FROM 'unsubscribed'
  THEN RAISE EXCEPTION 'Unsubscribe did not stop work or allowed reactivation'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = guest_alert AND NOT is_active AND NOT notify_email)
    OR NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = account_alert AND is_active AND notify_email AND NOT notify_sms)
  THEN RAISE EXCEPTION 'Unsubscribe changed an unrelated channel'; END IF;
  checks := checks + 1;

  SET LOCAL ROLE service_role;
  other_alert := (public.create_search_alert(account_request || '{"name":"Another area","frequency":"daily"}', actor)->>'id')::uuid;
  IF public.reserve_search_alert_digest(other_alert, 'sms', NULL, cursor_at, digest)->>'status' IS DISTINCT FROM 'queued'
  THEN RAISE EXCEPTION 'Could not queue an independent SMS proof'; END IF;
  answer := public.claim_search_alert_digest('daily', ARRAY['sms'], 1)->'jobs'->0;
  sms_job := (answer->>'id')::uuid;
  sms_lease := (answer->>'lease_token')::uuid;
  IF public.begin_search_alert_digest(sms_job, sms_lease)->>'status' IS DISTINCT FROM 'ready'
  THEN RAISE EXCEPTION 'Could not start eventual abandoned SMS'; END IF;
  RESET ROLE;
  UPDATE public.search_alert_digests SET due_at = clock_timestamp() - interval '1 second' WHERE id = sms_job;
  SET LOCAL ROLE service_role;
  answer := public.claim_search_alert_digest('recovery', ARRAY['email','sms'], 10);
  IF answer->'review' IS DISTINCT FROM '1'::jsonb OR answer->'jobs' IS DISTINCT FROM '[]'::jsonb
    OR public.finish_search_alert_digest(sms_job, sms_lease, 'accepted')->>'status' IS DISTINCT FROM 'stale'
  THEN RAISE EXCEPTION 'An abandoned begun SMS became eligible for a duplicate'; END IF;
  other_alert := (public.create_search_alert(account_request || '{"name":"Phone revocation case","frequency":"daily"}', actor)->>'id')::uuid;
  IF public.reserve_search_alert_digest(other_alert, 'sms', NULL, cursor_at, digest)->>'status' IS DISTINCT FROM 'queued'
  THEN RAISE EXCEPTION 'Could not queue backed SMS with existing phone proof'; END IF;
  answer := public.claim_search_alert_digest('daily', ARRAY['sms'], 1)->'jobs'->0;
  RESET ROLE;
  UPDATE auth.users SET phone_confirmed_at = NULL WHERE id = actor;
  SET LOCAL ROLE service_role;
  IF public.begin_search_alert_digest((answer->>'id')::uuid, (answer->>'lease_token')::uuid)->>'status' IS DISTINCT FROM 'stale'
  THEN RAISE EXCEPTION 'Revoked phone proof could still start delivery'; END IF;
  RESET ROLE;
  DELETE FROM public.search_alerts WHERE id = account_alert;
  IF EXISTS (SELECT 1 FROM public.search_alert_digests WHERE alert_id = account_alert)
  THEN RAISE EXCEPTION 'Deleting a search left its digest behind'; END IF;
  checks := checks + 1;

  -- An owner can resend a waiting confirmation after the private recipient
  -- cooldown. An unrelated account cannot learn the address or start a send.
  SET LOCAL ROLE service_role;
  other_alert := (public.create_search_alert(jsonb_build_object('email', 'pending-' || guest_email,
    'notify_email', true, 'name', 'Wait for email proof'), actor)->>'id')::uuid;
  IF other_alert IS NULL OR public.request_search_alert_confirmation(other_alert, stranger)->>'status' IS DISTINCT FROM 'unavailable'
    OR public.request_search_alert_confirmation(other_alert, actor)->>'status' IS DISTINCT FROM 'rate_limited'
  THEN RAISE EXCEPTION 'Pending confirmation leaked or bypassed its cooldown'; END IF;
  RESET ROLE;
  UPDATE public.search_alerts SET email_confirmation_requested_at = clock_timestamp() - interval '16 minutes'
  WHERE id = other_alert;
  SET LOCAL ROLE service_role;
  answer := public.request_search_alert_confirmation(other_alert, actor);
  IF answer->>'status' IS DISTINCT FROM 'requested' OR answer->>'email' IS DISTINCT FROM ('pending-' || guest_email)
    OR public.request_search_alert_confirmation(other_alert, actor)->>'status' IS DISTINCT FROM 'rate_limited'
  THEN RAISE EXCEPTION 'Owner could not resend confirmation or resend was again available immediately'; END IF;
  RESET ROLE;
  checks := checks + 1;

  SET LOCAL ROLE service_role;
  other_alert := (public.create_search_alert(jsonb_build_object('email', actor_email,
    'notify_email', true, 'frequency', 'instant', 'name', 'Withdrawn rental case'), actor)->>'id')::uuid;
  IF public.reserve_search_alert_digest(other_alert, 'email', NULL, cursor_at, digest)->>'status' IS DISTINCT FROM 'queued'
  THEN RAISE EXCEPTION 'Could not queue withdrawn listing fixture'; END IF;
  answer := public.claim_search_alert_digest('instant', ARRAY['email'], 1)->'jobs'->0;
  RESET ROLE;
  UPDATE public.listings SET status = 'paused' WHERE id = fixture_listing;
  SET LOCAL ROLE service_role;
  IF answer->>'alert_id' IS DISTINCT FROM other_alert::text
    OR public.begin_search_alert_digest((answer->>'id')::uuid, (answer->>'lease_token')::uuid)->>'status' IS DISTINCT FROM 'stale'
  THEN RAISE EXCEPTION 'A withdrawn listing still began its first send'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.search_alert_digests WHERE alert_id = other_alert AND status = 'cancelled' AND payload IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.search_alerts WHERE id = other_alert AND last_notified_at IS NULL AND last_sent_at IS NULL)
  THEN RAISE EXCEPTION 'Withdrawing an untouched digest lost a cursor or retained payload'; END IF;
  checks := checks + 1;

  RAISE EXCEPTION 'SEARCH_ALERTS_RESULT pass=% fail=0', checks;
END;
$test$;
