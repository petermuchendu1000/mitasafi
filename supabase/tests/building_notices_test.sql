DO $test$
DECLARE
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  renter_a uuid := gen_random_uuid();
  renter_b uuid := gen_random_uuid();
  tenant_a uuid := gen_random_uuid();
  tenant_b uuid := gen_random_uuid();
  building_a uuid := gen_random_uuid();
  building_b uuid := gen_random_uuid();
  building_annex uuid := gen_random_uuid();
  building_roleless uuid := gen_random_uuid();
  unit_a uuid := gen_random_uuid();
  unit_b uuid := gen_random_uuid();
  lease_a uuid := gen_random_uuid();
  lease_b uuid := gen_random_uuid();
  key_a uuid := gen_random_uuid();
  expired_key uuid := gen_random_uuid();
  notice_a uuid;
  transfer_notice uuid;
  erased_notice uuid;
  first_page_cursor uuid;
  earliest_notice uuid;
  inactive_cursor uuid;
  cap_expired_notice uuid;
  expired_notice uuid;
  old_receipt uuid;
  local_day date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  as_of timestamptz := statement_timestamp();
  line text := '<b>Water supply</b>' || E'\n' || 'Use the alternative tap.';
  response jsonb;
  entry jsonb;
  withdrawal text;
  checked_function text;
  pass integer := 0;
BEGIN
  FOREACH checked_function IN ARRAY ARRAY[
    'public.publish_building_notice(uuid,uuid,uuid,text,text)',
    'public.withdraw_building_notice(uuid,uuid,uuid)',
    'public.list_building_notices_for_owner(uuid,uuid,uuid)',
    'public.list_building_notices_for_resident(uuid,uuid,uuid)',
    'public.prune_building_notices(integer)'
  ] LOOP
    IF has_function_privilege('anon', checked_function, 'EXECUTE')
      OR has_function_privilege('authenticated', checked_function, 'EXECUTE')
      OR NOT has_function_privilege('service_role', checked_function, 'EXECUTE')
    THEN RAISE EXCEPTION 'FAIL wrong function permissions for %', checked_function;
    END IF;
  END LOOP;
  IF has_schema_privilege('anon', 'building_notices_private', 'USAGE')
    OR has_schema_privilege('authenticated', 'building_notices_private', 'USAGE')
    OR has_schema_privilege('service_role', 'building_notices_private', 'USAGE')
    OR has_table_privilege('authenticated', 'building_notices_private.notices', 'SELECT')
    OR has_table_privilege('authenticated', 'building_notices_private.notices', 'INSERT')
  THEN RAISE EXCEPTION 'FAIL a direct table path could bypass notice audience';
  END IF;
  pass := pass + 1;

  INSERT INTO auth.users(id, email) VALUES
    (owner_a, 'notice-owner-a@fixture.invalid'), (owner_b, 'notice-owner-b@fixture.invalid'),
    (renter_a, 'notice-renter-a@fixture.invalid'), (renter_b, 'notice-renter-b@fixture.invalid');
  INSERT INTO public.profiles(id, email, full_name) VALUES
    (owner_a, 'notice-owner-a@fixture.invalid', 'Owner A'), (owner_b, 'notice-owner-b@fixture.invalid', 'Owner B'),
    (renter_a, 'notice-renter-a@fixture.invalid', 'Renter A'), (renter_b, 'notice-renter-b@fixture.invalid', 'Renter B');
  INSERT INTO public.user_roles(user_id, role, is_active, is_verified) VALUES
    (owner_a, 'landlord', true, true), (owner_b, 'landlord', true, true);
  INSERT INTO public.buildings(id, landlord_id, name, address, area, building_type) VALUES
    (building_a, owner_a, 'Kilimani Court', 'Fixture Road', 'Kilimani', 'apartment'),
    (building_b, owner_b, 'Westlands Court', 'Fixture Road', 'Westlands', 'apartment'),
    (building_annex, owner_a, 'Kilimani Annex', 'Fixture Road', 'Kilimani', 'apartment'),
    (building_roleless, renter_a, 'Roleless Lot', 'Fixture Road', 'Kilimani', 'apartment');
  INSERT INTO public.units(id, landlord_id, building_id, unit_number, unit_type, monthly_rent) VALUES
    (unit_a, owner_a, building_a, 'A7', '1br', 20000), (unit_b, owner_b, building_b, 'B2', '1br', 20000);
  INSERT INTO public.tenants(id, created_by, user_id, full_name, phone) VALUES
    (tenant_a, owner_a, renter_a, 'Resident A', '+254711000041'),
    (tenant_b, owner_b, renter_b, 'Resident B', '+254711000042');
  INSERT INTO public.leases(id, unit_id, tenant_id, landlord_id, start_date, end_date, monthly_rent, status) VALUES
    (lease_a, unit_a, tenant_a, owner_a, local_day - 10, local_day, 20000, 'active'),
    (lease_b, unit_b, tenant_b, owner_b, local_day, NULL, 20000, 'active');

  SET LOCAL ROLE service_role;
  IF public.list_building_notices_for_owner(owner_b, building_a) IS DISTINCT FROM '{"outcome":"not_available"}'
    OR public.publish_building_notice(owner_a, building_b, gen_random_uuid(), 'Wrong building', 'Wrong building')
      IS DISTINCT FROM '{"outcome":"not_available"}'
    OR public.publish_building_notice(renter_a, building_roleless, gen_random_uuid(), 'Role missing', 'Role missing')
      IS DISTINCT FROM '{"outcome":"not_available"}'
    OR public.list_building_notices_for_owner(owner_a, building_a) IS DISTINCT FROM '{"outcome":"ok","notices":[],"next_notice_id":null}'
    OR public.list_building_notices_for_resident(renter_a, lease_a) IS DISTINCT FROM
      '{"outcome":"ok","building_name":"Kilimani Court","unit_label":"A7","notices":[],"next_notice_id":null}'
  THEN RAISE EXCEPTION 'FAIL wrong owner or empty audience access contract';
  END IF;
  pass := pass + 1;

  IF public.publish_building_notice(owner_a, building_a, gen_random_uuid(), repeat('x', 81), 'Message')->>'outcome'
      IS DISTINCT FROM 'invalid'
    OR public.publish_building_notice(owner_a, building_a, gen_random_uuid(), 'Title', repeat('x', 1001))->>'outcome'
      IS DISTINCT FROM 'invalid'
    OR public.publish_building_notice(owner_a, building_a, gen_random_uuid(), E'Title\nSecond line', 'Message')->>'outcome'
      IS DISTINCT FROM 'invalid'
    OR public.publish_building_notice(owner_a, building_a, gen_random_uuid(), E' \t ', E' \r\n ')->>'outcome'
      IS DISTINCT FROM 'invalid'
  THEN RAISE EXCEPTION 'FAIL invalid text or field bounds passed';
  END IF;
  response := public.publish_building_notice(owner_a, building_a, key_a, '  Water service  ',
    E'  <b>Water supply</b>\r\nUse the alternative tap.  ');
  notice_a := (response->>'notice_id')::uuid;
  IF response->>'outcome' IS DISTINCT FROM 'published' OR notice_a IS NULL THEN
    RAISE EXCEPTION 'FAIL owned notice could not be published: %', response;
  END IF;
  response := public.list_building_notices_for_resident(renter_a, lease_a);
  entry := response->'notices'->0;
  IF response->>'building_name' IS DISTINCT FROM 'Kilimani Court'
    OR response->>'unit_label' IS DISTINCT FROM 'A7'
    OR jsonb_array_length(response->'notices') <> 1
    OR entry->>'id' IS DISTINCT FROM notice_a::text
    OR entry->>'title' IS DISTINCT FROM 'Water service'
    OR entry->>'body' IS DISTINCT FROM line
    OR (entry->>'expires_at')::timestamptz - (entry->>'published_at')::timestamptz IS DISTINCT FROM interval '720 hours'
    OR entry ? 'request_digest'
    OR entry ? 'landlord_id'
    OR public.list_building_notices_for_resident(renter_b, lease_a) IS DISTINCT FROM '{"outcome":"not_available"}'
    OR public.list_building_notices_for_resident(renter_a, lease_b) IS DISTINCT FROM '{"outcome":"not_available"}'
    OR public.list_building_notices_for_resident(renter_b, lease_b)->'notices' IS DISTINCT FROM '[]'
  THEN RAISE EXCEPTION 'FAIL notice leaks across leases or loses requested plain text: %', response;
  END IF;
  pass := pass + 1;

  IF public.publish_building_notice(owner_a, building_a, key_a, 'Water service', line)
      IS DISTINCT FROM jsonb_build_object('outcome', 'existing', 'notice_id', notice_a)
    OR public.publish_building_notice(owner_a, building_a, key_a, 'Water service', 'Changed body')
      IS DISTINCT FROM '{"outcome":"conflict"}'
    OR public.publish_building_notice(owner_a, building_annex, key_a, 'Water service', line)
      IS DISTINCT FROM '{"outcome":"conflict"}'
    OR jsonb_array_length(public.list_building_notices_for_owner(owner_a, building_a)->'notices') <> 1
    OR public.withdraw_building_notice(owner_a, building_annex, notice_a) IS DISTINCT FROM '{"outcome":"not_available"}'
    OR public.withdraw_building_notice(owner_b, building_a, notice_a) IS DISTINCT FROM '{"outcome":"not_available"}'
  THEN RAISE EXCEPTION 'FAIL request retry invented another notice or reassigned its target';
  END IF;
  IF EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id IN (owner_a, owner_b, renter_a, renter_b)) THEN
    RAISE EXCEPTION 'FAIL notice publication copied an alert to an audience';
  END IF;
  pass := pass + 1;

  UPDATE public.leases SET start_date = local_day + 1, end_date = local_day + 3 WHERE id = lease_a;
  IF public.list_building_notices_for_resident(renter_a, lease_a) IS DISTINCT FROM '{"outcome":"not_available"}' THEN
    RAISE EXCEPTION 'FAIL future lease revealed a notice';
  END IF;
  UPDATE public.leases SET start_date = local_day - 10, end_date = local_day - 1 WHERE id = lease_a;
  IF public.list_building_notices_for_resident(renter_a, lease_a) IS DISTINCT FROM '{"outcome":"not_available"}' THEN
    RAISE EXCEPTION 'FAIL end-dated lease revealed a notice';
  END IF;
  UPDATE public.leases SET end_date = local_day + 1, status = 'terminated' WHERE id = lease_a;
  IF public.list_building_notices_for_resident(renter_a, lease_a) IS DISTINCT FROM '{"outcome":"not_available"}' THEN
    RAISE EXCEPTION 'FAIL terminated lease revealed a notice';
  END IF;
  UPDATE public.leases SET status = 'active' WHERE id = lease_a;
  UPDATE public.tenants SET status = 'blacklisted' WHERE id = tenant_a;
  IF public.list_building_notices_for_resident(renter_a, lease_a) IS DISTINCT FROM '{"outcome":"not_available"}' THEN
    RAISE EXCEPTION 'FAIL blacklisted resident retained building audience access';
  END IF;
  UPDATE public.tenants SET status = 'active', user_id = NULL WHERE id = tenant_a;
  IF public.list_building_notices_for_resident(renter_a, lease_a) IS DISTINCT FROM '{"outcome":"not_available"}' THEN
    RAISE EXCEPTION 'FAIL unlinked resident retained building audience access';
  END IF;
  UPDATE public.tenants SET user_id = renter_a WHERE id = tenant_a;
  pass := pass + 1;

  IF public.withdraw_building_notice(owner_a, building_a, notice_a)
    IS DISTINCT FROM jsonb_build_object('outcome', 'withdrawn', 'notice_id', notice_a)
  THEN RAISE EXCEPTION 'FAIL owner could not withdraw the notice';
  END IF;
  entry := public.list_building_notices_for_owner(owner_a, building_a)->'notices'->0;
  withdrawal := entry->>'withdrawn_at';
  IF withdrawal IS NULL OR entry->>'title' IS NOT NULL OR entry->>'body' IS NOT NULL
    OR public.list_building_notices_for_resident(renter_a, lease_a)->'notices' IS DISTINCT FROM '[]'
  THEN RAISE EXCEPTION 'FAIL withdrawn notice content was still readable';
  END IF;
  IF public.withdraw_building_notice(owner_a, building_a, notice_a)->>'outcome' IS DISTINCT FROM 'withdrawn'
    OR public.publish_building_notice(owner_a, building_a, key_a, 'Water service', line)->>'outcome'
      IS DISTINCT FROM 'existing'
  THEN RAISE EXCEPTION 'FAIL withdrawal or original publication retry was rejected';
  END IF;
  IF public.list_building_notices_for_owner(owner_a, building_a)->'notices'->0->>'withdrawn_at'
    IS DISTINCT FROM withdrawal
  THEN RAISE EXCEPTION 'FAIL repeat withdrawal changed the original receipt';
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM building_notices_private.notices n WHERE n.id = notice_a
    AND n.title IS NULL AND n.body IS NULL AND octet_length(n.request_digest) = 32)
  THEN RAISE EXCEPTION 'FAIL withdrawal did not physically scrub the stored text';
  END IF;
  SET LOCAL ROLE service_role;
  pass := pass + 1;

  response := public.publish_building_notice(owner_a, building_a, gen_random_uuid(), 'Original owner', 'Transfer test');
  transfer_notice := (response->>'notice_id')::uuid;
  UPDATE public.buildings SET landlord_id = owner_b WHERE id = building_a;
  IF public.list_building_notices_for_owner(owner_a, building_a) IS DISTINCT FROM '{"outcome":"not_available"}'
    OR public.list_building_notices_for_owner(owner_b, building_a)->'notices' IS DISTINCT FROM '[]'
    OR public.list_building_notices_for_resident(renter_a, lease_a) IS DISTINCT FROM '{"outcome":"not_available"}'
  THEN RAISE EXCEPTION 'FAIL old owner, new owner or old lease could see transferred notice content';
  END IF;
  UPDATE public.buildings SET landlord_id = owner_a WHERE id = building_a;
  IF public.list_building_notices_for_resident(renter_a, lease_a)->'notices' IS DISTINCT FROM '[]' THEN
    RAISE EXCEPTION 'FAIL transfer back republished a previous notice';
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM building_notices_private.notices n WHERE n.id = transfer_notice
    AND n.title IS NULL AND n.body IS NULL AND n.withdrawn_at IS NOT NULL) THEN
    RAISE EXCEPTION 'FAIL transfer did not permanently scrub previous owner content';
  END IF;
  SET LOCAL ROLE service_role;
  pass := pass + 1;

  response := public.publish_building_notice(owner_a, building_a, expired_key, 'Expired receipt', 'Expired content');
  expired_notice := (response->>'notice_id')::uuid;
  response := public.publish_building_notice(owner_a, building_annex, gen_random_uuid(), 'Old receipt', 'Old content');
  old_receipt := (response->>'notice_id')::uuid;
  RESET ROLE;
  UPDATE building_notices_private.notices SET published_at = as_of - interval '720 hours', expires_at = as_of
    WHERE id = expired_notice;
  UPDATE building_notices_private.notices SET published_at = as_of - interval '2184 hours',
    expires_at = as_of - interval '1464 hours' WHERE id = old_receipt;
  SET LOCAL ROLE service_role;

  IF public.list_building_notices_for_resident(renter_a, lease_a)->'notices' IS DISTINCT FROM '[]'
    OR public.list_building_notices_for_owner(owner_a, building_annex)->'notices' IS DISTINCT FROM '[]'
  THEN RAISE EXCEPTION 'FAIL exact expiry or receipt horizon was exceeded';
  END IF;
  SELECT n FROM jsonb_array_elements(public.list_building_notices_for_owner(owner_a, building_a)->'notices') AS n
    WHERE n->>'id' = expired_notice::text INTO STRICT entry;
  IF entry->>'title' IS NOT NULL OR entry->>'body' IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL owner archive showed expired plaintext before pruning';
  END IF;
  BEGIN
    PERFORM public.prune_building_notices(501);
    RAISE EXCEPTION 'FAIL prune accepted a batch above the limit';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  response := public.prune_building_notices(1);
  IF response IS DISTINCT FROM '{"processed":1,"scrubbed":0,"deleted":1,"remaining":true}' THEN
    RAISE EXCEPTION 'FAIL retire old receipt within combined batch limit: %', response;
  END IF;
  response := public.prune_building_notices(1);
  IF response IS DISTINCT FROM '{"processed":1,"scrubbed":1,"deleted":0,"remaining":false}' THEN
    RAISE EXCEPTION 'FAIL scrub expired plaintext within combined batch limit: %', response;
  END IF;
  IF public.publish_building_notice(owner_a, building_a, expired_key, 'Expired receipt', 'Expired content')
      IS DISTINCT FROM jsonb_build_object('outcome', 'existing', 'notice_id', expired_notice)
  THEN RAISE EXCEPTION 'FAIL scrubbed receipt no longer recognized exact retry';
  END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM building_notices_private.notices WHERE id = old_receipt)
    OR NOT EXISTS (SELECT 1 FROM building_notices_private.notices WHERE id = expired_notice
      AND title IS NULL AND body IS NULL AND withdrawn_at IS NULL)
  THEN RAISE EXCEPTION 'FAIL physical retention cleanup left old content or removed a live receipt';
  END IF;
  SET LOCAL ROLE service_role;
  pass := pass + 1;

  FOR i IN 1..51 LOOP
    response := public.publish_building_notice(owner_b, building_b, gen_random_uuid(),
      'Notice ' || i::text, 'Fixture contents');
    IF response->>'outcome' IS DISTINCT FROM 'published' THEN RAISE EXCEPTION 'FAIL cap fixture could not publish'; END IF;
    erased_notice := (response->>'notice_id')::uuid;
    IF i = 1 THEN earliest_notice := erased_notice; END IF;
  END LOOP;
  response := public.list_building_notices_for_owner(owner_b, building_b);
  first_page_cursor := (response->>'next_notice_id')::uuid;
  IF jsonb_array_length(response->'notices') <> 50 OR first_page_cursor IS NULL
    OR response->'notices'->49->>'id' IS DISTINCT FROM first_page_cursor::text
  THEN RAISE EXCEPTION 'FAIL owner list cap did not yield a continuation';
  END IF;
  response := public.list_building_notices_for_resident(renter_b, lease_b);
  IF jsonb_array_length(response->'notices') <> 50
    OR response->>'next_notice_id' IS DISTINCT FROM first_page_cursor::text
    OR response->'notices'->0->>'id' IS DISTINCT FROM erased_notice::text
  THEN RAISE EXCEPTION 'FAIL resident list did not return latest chronologically';
  END IF;

  response := public.list_building_notices_for_owner(owner_b, building_b, first_page_cursor);
  IF jsonb_array_length(response->'notices') <> 1
    OR response->>'next_notice_id' IS NOT NULL
    OR response->'notices'->0->>'id' IS DISTINCT FROM earliest_notice::text
    OR public.list_building_notices_for_resident(renter_b, lease_b, first_page_cursor)
        ->'notices'->0->>'id' IS DISTINCT FROM earliest_notice::text
  THEN RAISE EXCEPTION 'FAIL earlier active notice was inaccessible beyond the page cap';
  END IF;

  inactive_cursor := first_page_cursor;
  IF public.withdraw_building_notice(owner_b, building_b, inactive_cursor)->>'outcome' IS DISTINCT FROM 'withdrawn' THEN
    RAISE EXCEPTION 'FAIL could not withdraw the notice used as a cursor';
  END IF;
  response := public.list_building_notices_for_resident(renter_b, lease_b, inactive_cursor);
  IF jsonb_array_length(response->'notices') <> 1
    OR response->'notices'->0->>'id' IS DISTINCT FROM earliest_notice::text
    OR public.list_building_notices_for_resident(renter_b, lease_b, notice_a)
        ->'notices'->0->>'id' IS DISTINCT FROM erased_notice::text
    OR public.list_building_notices_for_owner(owner_b, building_b, gen_random_uuid())
        ->'notices'->0->>'id' IS DISTINCT FROM erased_notice::text
  THEN RAISE EXCEPTION 'FAIL inactive, foreign or unknown cursor handling';
  END IF;
  IF public.withdraw_building_notice(owner_b, building_b, earliest_notice)->>'outcome' IS DISTINCT FROM 'withdrawn' THEN
    RAISE EXCEPTION 'FAIL owner could not withdraw the older notice found beyond the first page';
  END IF;
  response := public.list_building_notices_for_owner(owner_b, building_b, inactive_cursor);
  IF response->'notices'->0->>'id' IS DISTINCT FROM earliest_notice::text
    OR response->'notices'->0->>'body' IS NOT NULL
    OR response->'notices'->0->>'withdrawn_at' IS NULL
    OR public.list_building_notices_for_resident(renter_b, lease_b, inactive_cursor)->'notices' IS DISTINCT FROM '[]'
  THEN RAISE EXCEPTION 'FAIL owner pagination lost a receipt or resident exposed a hidden notice';
  END IF;

  response := public.publish_building_notice(owner_b, building_b, gen_random_uuid(), 'Expired cursor', 'Fixture contents');
  cap_expired_notice := (response->>'notice_id')::uuid;
  RESET ROLE;
  UPDATE building_notices_private.notices SET published_at = as_of - interval '744 hours',
    expires_at = as_of - interval '24 hours' WHERE id = cap_expired_notice;
  SET LOCAL ROLE service_role;
  IF public.list_building_notices_for_resident(renter_b, lease_b, cap_expired_notice)->'notices' IS DISTINCT FROM '[]'
    OR public.list_building_notices_for_owner(owner_b, building_b, cap_expired_notice)->'notices' IS DISTINCT FROM '[]'
  THEN RAISE EXCEPTION 'FAIL a valid expired cursor reset the page or exposed resident history';
  END IF;
  pass := pass + 1;

  IF public.request_my_account_erasure(owner_b) IS DISTINCT FROM 'requested' THEN
    RAISE EXCEPTION 'FAIL could not submit the normal account erasure request';
  END IF;
  response := public.erase_account(owner_b, 'Building notice erasure fixture');
  IF response->>'erased_at' IS NULL
    OR public.list_building_notices_for_owner(owner_b, building_b) IS DISTINCT FROM '{"outcome":"not_available"}'
    OR public.list_building_notices_for_resident(renter_b, lease_b)->'notices' IS DISTINCT FROM '[]'
  THEN RAISE EXCEPTION 'FAIL a tombstoned landlord or resident retained access to erased content';
  END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM building_notices_private.notices n WHERE n.landlord_id = owner_b
    AND (n.title IS NOT NULL OR n.body IS NOT NULL OR n.withdrawn_at IS NULL))
    OR NOT EXISTS (SELECT 1 FROM building_notices_private.notices WHERE id = erased_notice)
  THEN RAISE EXCEPTION 'FAIL privacy erasure did not retain a non-content receipt while scrubbing notices';
  END IF;
  pass := pass + 1;

  RAISE EXCEPTION 'BUILDING_NOTICES_RESULT pass=% fail=0', pass;
END
$test$;
