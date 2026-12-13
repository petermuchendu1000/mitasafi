DO $test$
DECLARE
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  renter_a uuid := gen_random_uuid();
  renter_b uuid := gen_random_uuid();
  staff_a uuid := gen_random_uuid();
  tenant_a uuid := gen_random_uuid();
  tenant_b uuid := gen_random_uuid();
  building_a uuid := gen_random_uuid();
  unit_a uuid := gen_random_uuid();
  unit_b uuid := gen_random_uuid();
  unit_annex uuid := gen_random_uuid();
  lease_a uuid := gen_random_uuid();
  lease_b uuid := gen_random_uuid();
  lease_annex uuid := gen_random_uuid();
  owner_key uuid := gen_random_uuid();
  renter_key uuid := gen_random_uuid();
  first_message uuid;
  renter_message uuid;
  erase_owner_message uuid;
  erase_renter_message uuid;
  expired_message uuid;
  expired_key uuid := gen_random_uuid();
  old_receipt uuid;
  age_zero timestamptz := statement_timestamp();
  today date := (age_zero AT TIME ZONE 'Africa/Nairobi')::date;
  local_midnight timestamptz := today::timestamp AT TIME ZONE 'Africa/Nairobi';
  checked_function text;
  result jsonb;
  older jsonb;
  entry jsonb;
  cursor_id uuid;
  count_rows integer;
  pass integer := 0;
BEGIN
  FOREACH checked_function IN ARRAY ARRAY[
    'public.read_lease_conversation(uuid,uuid,uuid,boolean)',
    'public.send_lease_message(uuid,uuid,uuid,text)',
    'public.prune_lease_messages(integer)'
  ] LOOP
    IF has_function_privilege('anon', checked_function, 'EXECUTE')
      OR has_function_privilege('authenticated', checked_function, 'EXECUTE')
      OR NOT has_function_privilege('service_role', checked_function, 'EXECUTE')
    THEN RAISE EXCEPTION 'Wrong message function permissions for %', checked_function;
    END IF;
  END LOOP;
  IF has_schema_privilege('anon', 'lease_conversations_private', 'USAGE')
    OR has_schema_privilege('authenticated', 'lease_conversations_private', 'USAGE')
    OR has_schema_privilege('service_role', 'lease_conversations_private', 'USAGE')
    OR has_table_privilege('authenticated', 'lease_conversations_private.messages', 'SELECT')
    OR has_table_privilege('service_role', 'lease_conversations_private.messages', 'INSERT')
    OR has_function_privilege('service_role', 'public.account_export_profile(uuid,timestamptz,timestamptz)', 'EXECUTE')
  THEN RAISE EXCEPTION 'A direct table or helper path could bypass the conversation';
  END IF;
  pass := pass + 1;

  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id, email) VALUES
    (owner_a, 'conversation-owner-a@fixture.invalid'), (owner_b, 'conversation-owner-b@fixture.invalid'),
    (renter_a, 'conversation-resident-a@fixture.invalid'), (renter_b, 'conversation-resident-b@fixture.invalid'),
    (staff_a, 'conversation-staff-a@fixture.invalid');
  UPDATE auth.users SET phone = '254711000083', phone_confirmed_at = age_zero - interval '1 day' WHERE id = staff_a;
  INSERT INTO public.profiles(id, email, full_name) VALUES
    (owner_a, 'conversation-owner-a@fixture.invalid', 'Owner A'), (owner_b, 'conversation-owner-b@fixture.invalid', 'Owner B'),
    (renter_a, 'conversation-resident-a@fixture.invalid', 'Resident A'),
    (renter_b, 'conversation-resident-b@fixture.invalid', 'Resident B'),
    (staff_a, 'conversation-staff-a@fixture.invalid', 'Staff A');
  INSERT INTO public.user_roles(user_id, role, is_active, is_verified) VALUES
    (owner_a, 'landlord', true, true), (owner_b, 'landlord', true, true);
  INSERT INTO public.landlord_settings(landlord_id, enable_staff_access, enable_chat) VALUES (owner_a, true, true);
  INSERT INTO public.buildings(id, landlord_id, name, address, area, building_type)
    VALUES (building_a, owner_a, 'Fixture Court', 'Fixture Road', 'Kilimani', 'apartment');
  INSERT INTO public.units(id, landlord_id, building_id, unit_number, unit_type, monthly_rent) VALUES
    (unit_a, owner_a, building_a, 'A7', '1br', 20000), (unit_b, owner_b, NULL, 'B2', '1br', 20000),
    (unit_annex, owner_a, building_a, 'A9', '1br', 20000);
  INSERT INTO public.tenants(id, created_by, user_id, full_name, phone) VALUES
    (tenant_a, owner_a, renter_a, 'Resident A', '+254711000081'),
    (tenant_b, owner_b, renter_b, 'Resident B', '+254711000082');
  INSERT INTO public.leases(id, unit_id, tenant_id, landlord_id, start_date, end_date, monthly_rent, status) VALUES
    (lease_a, unit_a, tenant_a, owner_a, today - 10, today, 20000, 'active'),
    (lease_b, unit_b, tenant_b, owner_b, today, NULL, 20000, 'active'),
    (lease_annex, unit_annex, tenant_a, owner_a, today, NULL, 20000, 'active');
  PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.property_staff(first_name, last_name, email, phone, building_ids, access_property, access_messaging)
    VALUES ('Fixture', 'Staff', 'conversation-staff-a@fixture.invalid', '+254711000083', ARRAY[building_a], 'all', 'all');
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', staff_a::text, true);
  SET LOCAL ROLE authenticated;
  IF NOT EXISTS (SELECT 1 FROM public.buildings WHERE id = building_a) THEN
    RAISE EXCEPTION 'Staff fixture needs delegated building access';
  END IF;
  UPDATE public.landlord_settings SET lease_messaging_enabled = true WHERE landlord_id = owner_a;
  GET DIAGNOSTICS count_rows = ROW_COUNT;
  RESET ROLE;
  IF count_rows <> 0 OR NOT EXISTS (
    SELECT 1 FROM public.landlord_settings WHERE landlord_id = owner_a AND enable_chat AND NOT lease_messaging_enabled
  ) THEN RAISE EXCEPTION 'The legacy default or an unrelated staff member bypassed the opt-in';
  END IF;

  SET LOCAL ROLE service_role;
  IF public.read_lease_conversation(renter_a, lease_a) IS DISTINCT FROM
       '{"outcome":"ok","participant":"resident","building_name":"Fixture Court","unit_label":"A7",
         "can_send":false,"has_messages":false,"messages":[],"next_message_id":null}'::jsonb
    OR public.read_lease_conversation(owner_b, lease_b)->>'building_name' IS NOT NULL
    OR public.read_lease_conversation(owner_b, lease_b)->>'unit_label' IS DISTINCT FROM 'B2'
    OR public.send_lease_message(renter_a, lease_a, renter_key, 'Still disabled')->>'outcome' IS DISTINCT FROM 'disabled'
    OR public.send_lease_message(owner_b, lease_b, gen_random_uuid(), 'No settings record')->>'outcome' IS DISTINCT FROM 'disabled'
    OR public.read_lease_conversation(staff_a, lease_a) IS DISTINCT FROM '{"outcome":"not_available"}'
    OR public.send_lease_message(staff_a, lease_a, gen_random_uuid(), 'Delegated staff denied') IS DISTINCT FROM '{"outcome":"not_available"}'
    OR public.read_lease_conversation(owner_b, lease_a) IS DISTINCT FROM '{"outcome":"not_available"}'
    OR public.read_lease_conversation(renter_a, lease_b) IS DISTINCT FROM '{"outcome":"not_available"}'
    OR public.send_lease_message(renter_b, lease_a, gen_random_uuid(), 'Other resident') IS DISTINCT FROM '{"outcome":"not_available"}'
  THEN RAISE EXCEPTION 'Incorrect exact lease, standalone unit, consent, or staff access';
  END IF;
  RESET ROLE;
  pass := pass + 1;

  PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.landlord_settings(landlord_id, lease_messaging_enabled) VALUES (owner_a, true)
    ON CONFLICT (landlord_id) DO UPDATE SET lease_messaging_enabled = excluded.lease_messaging_enabled;
  PERFORM set_config('request.jwt.claim.sub', owner_b::text, true);
  INSERT INTO public.landlord_settings(landlord_id, lease_messaging_enabled) VALUES (owner_b, true)
    ON CONFLICT (landlord_id) DO UPDATE SET lease_messaging_enabled = excluded.lease_messaging_enabled;
  RESET ROLE;
  pass := pass + 1;

  SET LOCAL ROLE service_role;
  IF public.send_lease_message(renter_a, lease_a, NULL, 'No key')->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.send_lease_message(renter_a, lease_a, gen_random_uuid(), E'\r\n \t')->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.send_lease_message(renter_a, lease_a, gen_random_uuid(), repeat('é', 2001))->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.send_lease_message(renter_a, lease_a, gen_random_uuid(), E'Bad\001control')->>'outcome' IS DISTINCT FROM 'invalid'
  THEN RAISE EXCEPTION 'An invalid message or request key was accepted';
  END IF;
  result := public.send_lease_message(owner_a, lease_a, owner_key, E'  <b>Private code</b>\r\nTest line. ');
  first_message := (result->>'message_id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'sent' OR first_message IS NULL THEN
    RAISE EXCEPTION 'Owner failed to send a valid private message';
  END IF;
  result := public.send_lease_message(owner_a, lease_a, owner_key, E'<b>Private code</b>\nTest line.');
  IF result IS DISTINCT FROM jsonb_build_object('outcome', 'existing', 'message_id', first_message)
    OR public.send_lease_message(owner_a, lease_a, owner_key, 'Changed text')->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.send_lease_message(owner_a, lease_annex, owner_key, E'<b>Private code</b>\nTest line.')->>'outcome' IS DISTINCT FROM 'conflict'
  THEN RAISE EXCEPTION 'Retry created a duplicate, failed to normalize text or changed terms';
  END IF;
  result := public.send_lease_message(renter_a, lease_a, renter_key, repeat('é', 2000));
  renter_message := (result->>'message_id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'sent' OR renter_message IS NULL THEN
    RAISE EXCEPTION 'Roleless resident failed to send a valid boundary-length reply';
  END IF;
  result := public.read_lease_conversation(owner_a, lease_a);
  IF result->>'participant' IS DISTINCT FROM 'owner'
    OR result->'can_send' IS DISTINCT FROM 'true'
    OR result->'has_messages' IS DISTINCT FROM 'true'
    OR jsonb_array_length(result->'messages') <> 2
    OR result->'messages'->0->>'id' IS DISTINCT FROM renter_message::text
    OR result->'messages'->0->>'sender' IS DISTINCT FROM 'resident'
    OR result->'messages'->1->>'id' IS DISTINCT FROM first_message::text
    OR result->'messages'->1->>'body' IS DISTINCT FROM E'<b>Private code</b>\nTest line.'
    OR public.read_lease_conversation(renter_a, lease_annex)->'has_messages' IS DISTINCT FROM 'false'
  THEN RAISE EXCEPTION 'Conversation serialization, ordering, or same-resident lease isolation is wrong';
  END IF;
  RESET ROLE;
  pass := pass + 1;

  IF (SELECT count(*) FROM public.notifications WHERE entity_id = lease_a AND metadata->>'event' = 'lease_message') <> 2
    OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE entity_id = lease_a AND type = 'new_message'
      AND user_id = owner_a AND user_role = 'landlord'
      AND action_url = '/dashboard/landlord/leases/' || lease_a::text || '/messages')
    OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE entity_id = lease_a AND type = 'new_message'
      AND user_id = renter_a AND user_role = 'customer' AND action_url = '/dashboard/rent/messages/' || lease_a::text)
    OR EXISTS (SELECT 1 FROM public.notifications WHERE entity_id = lease_a AND metadata->>'event' = 'lease_message'
      AND (email IS DISTINCT FROM false OR sms IS DISTINCT FROM false OR in_app IS DISTINCT FROM true
        OR message IS DISTINCT FROM 'Open your lease conversation to read the message.'
        OR metadata IS DISTINCT FROM '{"event":"lease_message"}'::jsonb))
  THEN RAISE EXCEPTION 'Message notification leaked content, had an unsafe channel or duplicated';
  END IF;
  UPDATE public.landlord_settings SET lease_messaging_enabled = false WHERE landlord_id = owner_a;
  SET LOCAL ROLE service_role;
  result := public.read_lease_conversation(renter_a, lease_a, NULL, true);
  IF result->'has_messages' IS DISTINCT FROM 'true'
    OR result->'can_send' IS DISTINCT FROM 'false'
    OR result->'messages' IS DISTINCT FROM '[]'
    OR public.send_lease_message(renter_a, lease_a, renter_key, repeat('é', 2000))->>'outcome' IS DISTINCT FROM 'existing'
    OR public.send_lease_message(renter_a, lease_a, gen_random_uuid(), 'Read only')->>'outcome' IS DISTINCT FROM 'disabled'
    OR jsonb_array_length(public.read_lease_conversation(renter_a, lease_a)->'messages') <> 2
  THEN RAISE EXCEPTION 'Disabling did not preserve read-only history or repeat-safe receipts';
  END IF;
  RESET ROLE;
  UPDATE public.landlord_settings SET lease_messaging_enabled = true WHERE landlord_id = owner_a;
  pass := pass + 1;

  UPDATE public.leases SET end_date = today - 1 WHERE id = lease_a;
  UPDATE public.leases SET start_date = today + 1 WHERE id = lease_annex;
  UPDATE public.tenants SET status = 'blacklisted' WHERE id = tenant_b;
  SET LOCAL ROLE service_role;
  IF public.read_lease_conversation(renter_a, lease_a)->>'outcome' IS DISTINCT FROM 'not_available'
    OR public.send_lease_message(owner_a, lease_a, owner_key, E'<b>Private code</b>\nTest line.')->>'outcome'
      IS DISTINCT FROM 'not_available'
    OR public.read_lease_conversation(owner_a, lease_annex)->>'outcome' IS DISTINCT FROM 'not_available'
    OR public.read_lease_conversation(owner_b, lease_b)->>'outcome' IS DISTINCT FROM 'not_available'
  THEN RAISE EXCEPTION 'Lapsed, future, or blacklisted lease state retained the conversation';
  END IF;
  RESET ROLE;
  UPDATE public.leases SET end_date = today WHERE id = lease_a;
  UPDATE public.leases SET start_date = today WHERE id = lease_annex;
  UPDATE public.tenants SET status = 'active' WHERE id = tenant_b;
  UPDATE public.leases SET terminated_at = age_zero WHERE id = lease_b;
  SET LOCAL ROLE service_role;
  IF public.read_lease_conversation(renter_b, lease_b)->>'outcome' IS DISTINCT FROM 'not_available'
    OR public.send_lease_message(owner_b, lease_b, gen_random_uuid(), 'Lease terminated')->>'outcome'
      IS DISTINCT FROM 'not_available'
  THEN RAISE EXCEPTION 'Termination did not revoke the active-labelled lease';
  END IF;
  RESET ROLE;
  UPDATE public.leases SET terminated_at = NULL WHERE id = lease_b;
  UPDATE public.user_roles SET is_active = false WHERE user_id = owner_b AND role = 'landlord';
  SET LOCAL ROLE service_role;
  IF public.read_lease_conversation(renter_b, lease_b)->>'outcome' IS DISTINCT FROM 'not_available'
    OR public.send_lease_message(owner_b, lease_b, gen_random_uuid(), 'No owner role')->>'outcome'
      IS DISTINCT FROM 'not_available'
  THEN RAISE EXCEPTION 'Revoking the owner role did not revoke both parties';
  END IF;
  RESET ROLE;
  UPDATE public.user_roles SET is_active = true WHERE user_id = owner_b AND role = 'landlord';
  pass := pass + 1;

  INSERT INTO lease_conversations_private.messages
    (lease_id, landlord_id, renter_id, tenant_id, unit_id, building_id, sender, request_key, request_digest, body, sent_at)
  SELECT lease_annex, owner_a, renter_a, tenant_a, unit_annex, building_a,
    'owner', gen_random_uuid(), sha256(convert_to(n::text, 'UTF8')), 'Paged message ' || n,
    local_midnight - interval '2 days' - make_interval(secs => (n / 2))
  FROM generate_series(1, 53) AS numbers(n);
  SET LOCAL ROLE service_role;
  result := public.read_lease_conversation(renter_a, lease_annex);
  cursor_id := (result->>'next_message_id')::uuid;
  older := public.read_lease_conversation(renter_a, lease_annex, cursor_id);
  IF cursor_id IS NULL OR cursor_id::text IS DISTINCT FROM result->'messages'->49->>'id'
    OR jsonb_array_length(result->'messages') <> 50 OR jsonb_array_length(older->'messages') <> 3
    OR older->>'next_message_id' IS NOT NULL OR older->'has_messages' IS DISTINCT FROM 'true'
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(result->'messages') AS r(e)
      JOIN jsonb_array_elements(older->'messages') AS o(e) ON r.e->>'id' = o.e->>'id')
    OR public.read_lease_conversation(renter_a, lease_annex, first_message)->'messages' IS DISTINCT FROM result->'messages'
  THEN RAISE EXCEPTION 'Chronological keyset pages lost, duplicated, or crossed lease scope';
  END IF;
  RESET ROLE;
  pass := pass + 1;

  UPDATE lease_conversations_private.messages SET sent_at = local_midnight + interval '1 second'
    WHERE id = first_message;
  UPDATE lease_conversations_private.messages SET sent_at = local_midnight - interval '1 second'
    WHERE id = renter_message;
  SET LOCAL ROLE service_role;
  result := public.build_account_data_export(owner_a, ARRAY['account'], today, today)->'sections'->'account';
  entry := result->'sent_lease_messages'->0;
  IF jsonb_array_length(result->'sent_lease_messages') <> 1
    OR entry IS DISTINCT FROM jsonb_build_object('sent_at', local_midnight + interval '1 second', 'sender_role', 'owner')
    OR result->'resident_message_preferences' IS DISTINCT FROM '{"lease_messaging_enabled":true}'
    OR public.build_account_data_export(renter_a, ARRAY['account'], today, today)
      ->'sections'->'account'->'sent_lease_messages' IS DISTINCT FROM '[]'
    OR public.build_account_data_export(renter_a, ARRAY['account'], today - 1, today - 1)
      ->'sections'->'account'->'sent_lease_messages' IS DISTINCT FROM
        jsonb_build_array(jsonb_build_object('sent_at', local_midnight - interval '1 second', 'sender_role', 'resident'))
  THEN RAISE EXCEPTION 'Account export did not respect the author, local dates, or metadata-only shape';
  END IF;
  RESET ROLE;
  pass := pass + 1;

  SET LOCAL ROLE service_role;
  result := public.send_lease_message(owner_b, lease_b, expired_key, 'Hidden after 90 days');
  expired_message := (result->>'message_id')::uuid;
  result := public.send_lease_message(renter_b, lease_b, gen_random_uuid(), 'Receipt older than 180 days');
  old_receipt := (result->>'message_id')::uuid;
  RESET ROLE;
  UPDATE lease_conversations_private.messages SET sent_at = age_zero - interval '2160 hours' WHERE id = expired_message;
  UPDATE lease_conversations_private.messages SET sent_at = age_zero - interval '4320 hours' WHERE id = old_receipt;
  SET LOCAL ROLE service_role;
  IF public.read_lease_conversation(renter_b, lease_b)->'has_messages' IS DISTINCT FROM 'false'
    OR public.build_account_data_export(renter_b, ARRAY['account'])->'sections'->'account'->'sent_lease_messages'
      IS DISTINCT FROM '[]'
  THEN RAISE EXCEPTION 'Logical expiry exposed old content or old export metadata before prune';
  END IF;
  BEGIN
    PERFORM public.prune_lease_messages(501);
    RAISE EXCEPTION 'Prune accepted a batch above its limit';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF public.prune_lease_messages(1) IS DISTINCT FROM '{"processed":1,"scrubbed":0,"deleted":1,"remaining":true}'
    OR public.prune_lease_messages(1) IS DISTINCT FROM '{"processed":1,"scrubbed":1,"deleted":0,"remaining":false}'
    OR public.prune_lease_messages(1) IS DISTINCT FROM '{"processed":0,"scrubbed":0,"deleted":0,"remaining":false}'
    OR public.send_lease_message(owner_b, lease_b, expired_key, 'Hidden after 90 days')->>'outcome' IS DISTINCT FROM 'existing'
  THEN RAISE EXCEPTION 'Bounded prune did not expire content and retain eligible repeat receipts';
  END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM lease_conversations_private.messages WHERE id = old_receipt)
    OR NOT EXISTS (SELECT 1 FROM lease_conversations_private.messages
      WHERE id = expired_message AND body IS NULL AND request_digest IS NOT NULL)
  THEN RAISE EXCEPTION 'Retained too much content or lost a still-valid receipt';
  END IF;
  pass := pass + 1;

  SET LOCAL ROLE service_role;
  result := public.unlink_tenant_account(owner_a, tenant_a);
  IF result->>'status' IS DISTINCT FROM 'unlinked'
    OR public.read_lease_conversation(owner_a, lease_a)->>'outcome' IS DISTINCT FROM 'not_available'
    OR public.read_lease_conversation(renter_a, lease_annex)->>'outcome' IS DISTINCT FROM 'not_available'
  THEN RAISE EXCEPTION 'Tenant unlink did not close both participants and leases';
  END IF;
  RESET ROLE;
  UPDATE public.tenants SET user_id = renter_b WHERE id = tenant_a;
  SET LOCAL ROLE service_role;
  IF public.read_lease_conversation(renter_b, lease_a)->'has_messages' IS DISTINCT FROM 'false'
    OR public.read_lease_conversation(renter_a, lease_a)->>'outcome' IS DISTINCT FROM 'not_available'
  THEN RAISE EXCEPTION 'Replacement resident could inherit a conversation';
  END IF;
  RESET ROLE;
  UPDATE public.tenants SET user_id = renter_a WHERE id = tenant_a;
  SET LOCAL ROLE service_role;
  IF public.send_lease_message(owner_a, lease_a, owner_key, E'<b>Private code</b>\nTest line.')->>'outcome'
      IS DISTINCT FROM 'conflict'
    OR public.read_lease_conversation(renter_a, lease_a)->'has_messages' IS DISTINCT FROM 'false'
  THEN RAISE EXCEPTION 'Relink revived an earlier private message or accepted its retired request key';
  END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM lease_conversations_private.messages
    WHERE tenant_id = tenant_a AND (body IS NOT NULL OR request_digest IS NOT NULL))
  THEN RAISE EXCEPTION 'Unlink did not scrub a previous generation';
  END IF;
  pass := pass + 1;

  SET LOCAL ROLE service_role;
  result := public.send_lease_message(owner_a, lease_a, gen_random_uuid(), 'Scrub on transfer');
  first_message := (result->>'message_id')::uuid;
  RESET ROLE;
  UPDATE public.buildings SET landlord_id = owner_b WHERE id = building_a;
  SET LOCAL ROLE service_role;
  IF public.read_lease_conversation(renter_a, lease_a)->>'outcome' IS DISTINCT FROM 'not_available'
    OR public.read_lease_conversation(owner_b, lease_a)->>'outcome' IS DISTINCT FROM 'not_available'
  THEN RAISE EXCEPTION 'Building transfer exposed content across ownership';
  END IF;
  RESET ROLE;
  UPDATE public.buildings SET landlord_id = owner_a WHERE id = building_a;
  IF NOT EXISTS (SELECT 1 FROM lease_conversations_private.messages
    WHERE id = first_message AND body IS NULL AND request_digest IS NULL)
  THEN RAISE EXCEPTION 'Transfer away and back could restore previous private text';
  END IF;
  pass := pass + 1;

  SET LOCAL ROLE service_role;
  result := public.send_lease_message(owner_b, lease_b, gen_random_uuid(), 'Owner text to scrub after resident erasure');
  erase_owner_message := (result->>'message_id')::uuid;
  result := public.send_lease_message(renter_b, lease_b, gen_random_uuid(), 'Resident text to scrub');
  erase_renter_message := (result->>'message_id')::uuid;
  IF public.request_my_account_erasure(renter_b) IS DISTINCT FROM 'requested' THEN
    RAISE EXCEPTION 'Could not submit a normal erasure request';
  END IF;
  result := public.erase_account(renter_b, 'Lease conversation erasure fixture');
  IF result->>'erased_at' IS NULL
    OR public.read_lease_conversation(owner_b, lease_b)->>'outcome' IS DISTINCT FROM 'not_available'
    OR public.send_lease_message(renter_b, lease_b, gen_random_uuid(), 'Erased')->>'outcome' IS DISTINCT FROM 'not_available'
  THEN RAISE EXCEPTION 'Account erasure left either participant with an accessible conversation';
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM lease_conversations_private.messages
      WHERE id IN (erase_owner_message, erase_renter_message) AND body IS NULL AND request_digest IS NULL) <> 2
    OR EXISTS (SELECT 1 FROM lease_conversations_private.messages WHERE renter_id = renter_b AND request_digest IS NOT NULL)
  THEN RAISE EXCEPTION 'Erasure retained either party’s text or a replay fingerprint';
  END IF;
  pass := pass + 1;

  RAISE EXCEPTION 'LEASE_CONVERSATIONS_RESULT pass=% fail=0', pass;
END
$test$;
