DO $test$
DECLARE
  passed int := 0;
  alice uuid := gen_random_uuid();
  bob uuid := gen_random_uuid();
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  tenant_a uuid := gen_random_uuid();
  tenant_b uuid := gen_random_uuid();
  tenant_other uuid := gen_random_uuid();
  unit_a uuid := gen_random_uuid();
  unit_b uuid := gen_random_uuid();
  unit_other uuid := gen_random_uuid();
  lease_a uuid := gen_random_uuid();
  lease_b uuid := gen_random_uuid();
  lease_other uuid := gen_random_uuid();
  lease_future uuid := gen_random_uuid();
  lease_pending uuid := gen_random_uuid();
  lease_expired uuid := gen_random_uuid();
  lease_replacement uuid := gen_random_uuid();
  signature text := 'public.report_tenant_repair(uuid,uuid,uuid,text,text,text,text,text,text)';
  today date := (clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  token uuid := gen_random_uuid();
  location_token uuid := gen_random_uuid();
  original_report uuid;
  other_report uuid;
  disposable_report uuid;
  outgoing_report uuid;
  original_revision timestamptz;
  response jsonb;
BEGIN
  IF has_function_privilege('anon', signature, 'EXECUTE')
    OR has_function_privilege('authenticated', signature, 'EXECUTE')
    OR NOT has_function_privilege('service_role', signature, 'EXECUTE')
    OR has_schema_privilege('authenticated', 'repair_intake_private', 'USAGE')
    OR has_table_privilege('service_role', 'repair_intake_private.submissions', 'SELECT') THEN
    RAISE EXCEPTION 'Intake RPC or retry ledger has an incorrect grant.';
  END IF;
  passed := passed + 1;

  IF has_column_privilege('authenticated', 'public.maintenance_requests', 'lease_id', 'INSERT')
    OR has_column_privilege('authenticated', 'public.maintenance_requests', 'lease_id', 'UPDATE') THEN
    RAISE EXCEPTION 'Client could change a repair reporting lease.';
  END IF;
  passed := passed + 1;

  INSERT INTO auth.users(id,email) VALUES
    (alice,'report-alice@test.invalid'), (bob,'report-bob@test.invalid'),
    (owner_a,'report-owner-a@test.invalid'), (owner_b,'report-owner-b@test.invalid');
  INSERT INTO public.profiles(id,email,full_name) VALUES
    (alice,'report-alice@test.invalid','Alice Example'), (bob,'report-bob@test.invalid','Bob Example'),
    (owner_a,'report-owner-a@test.invalid','Owner A'), (owner_b,'report-owner-b@test.invalid','Owner B');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES
    (owner_a,'landlord',true), (owner_b,'landlord',true);
  INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent) VALUES
    (unit_a,owner_a,'A12','1br',20000), (unit_b,owner_b,'B7','1br',40000), (unit_other,owner_b,'C8','1br',45000);
  INSERT INTO public.tenants(id,created_by,full_name,phone,user_id) VALUES
    (tenant_a,owner_a,'Alice Example','+254711100010',alice),
    (tenant_b,owner_b,'Alice Example','+254711100010',alice),
    (tenant_other,owner_b,'Bob Example','+254711100011',bob);
  INSERT INTO public.landlord_settings(landlord_id,tenant_maintenance_access) VALUES (owner_a,false);
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,status,start_date,end_date,monthly_rent) VALUES
    (lease_a,unit_a,tenant_a,owner_a,'active',today-5,today,20000),
    (lease_b,unit_b,tenant_b,owner_b,'active',today-4,NULL,40000),
    (lease_other,unit_other,tenant_other,owner_b,'active',today-3,NULL,45000),
    (lease_future,unit_a,tenant_a,owner_a,'active',today+1,NULL,20000),
    (lease_pending,unit_b,tenant_b,owner_b,'pending_signature',today,NULL,40000),
    (lease_expired,unit_a,tenant_a,owner_a,'active',today-12,today-1,20000);

  IF public.report_tenant_repair(bob,lease_a,token,'plumbing','Kitchen leak','Water is leaking near the tap',NULL,NULL,NULL)->>'status' IS DISTINCT FROM 'not_eligible'
    OR public.report_tenant_repair(alice,lease_other,token,'plumbing','Kitchen leak','Water is leaking near the tap',NULL,NULL,NULL)->>'status' IS DISTINCT FROM 'not_eligible' THEN
    RAISE EXCEPTION 'Another actor could choose the lease.';
  END IF;
  passed := passed + 1;

  IF public.report_tenant_repair(alice,lease_future,token,'plumbing','Kitchen leak','Water is leaking near the tap',NULL,NULL,NULL)->>'status' IS DISTINCT FROM 'not_eligible'
    OR public.report_tenant_repair(alice,lease_pending,token,'plumbing','Kitchen leak','Water is leaking near the tap',NULL,NULL,NULL)->>'status' IS DISTINCT FROM 'not_eligible'
    OR public.report_tenant_repair(alice,lease_expired,token,'plumbing','Kitchen leak','Water is leaking near the tap',NULL,NULL,NULL)->>'status' IS DISTINCT FROM 'not_eligible' THEN
    RAISE EXCEPTION 'A non-current lease could receive a new repair.';
  END IF;
  passed := passed + 1;

  IF public.report_tenant_repair(alice,lease_a,token,'bad_category','Kitchen leak','Water is leaking near the tap',NULL,NULL,NULL)->>'status' IS DISTINCT FROM 'invalid'
    OR public.report_tenant_repair(alice,lease_a,token,'plumbing','Kitchen leak','Water is leaking near the tap','overblown',NULL,NULL)->>'status' IS DISTINCT FROM 'invalid'
    OR public.report_tenant_repair(alice,lease_a,token,'plumbing','Sh','short',NULL,NULL,NULL)->>'status' IS DISTINCT FROM 'invalid'
    OR public.report_tenant_repair(alice,lease_a,token,'plumbing','Kitchen leak','Water is leaking near the tap',NULL,NULL,repeat('x',501))->>'status' IS DISTINCT FROM 'invalid' THEN
    RAISE EXCEPTION 'Invalid repair values passed validation.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.maintenance_requests WHERE landlord_id IN (owner_a,owner_b)) THEN
    RAISE EXCEPTION 'A rejected report modified records.';
  END IF;
  passed := passed + 1;

  -- The legacy tenant policy also applies to a linked tenant row. An
  -- authenticated caller supplying the owner fields must satisfy owner
  -- scope before that broader policy can allow any insert.
  PERFORM set_config('request.jwt.claim.sub', alice::text, true);
  BEGIN
    SET LOCAL ROLE authenticated;
    INSERT INTO public.maintenance_requests(unit_id,tenant_id,landlord_id,category,title,description)
    VALUES (unit_a,tenant_a,owner_a,'plumbing','Owner path denial','A linked tenant is still not the owner.');
    RESET ROLE;
    RAISE EXCEPTION 'Explicit old hints bypassed the ambiguous-home guard.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);
  BEGIN
    SET LOCAL ROLE authenticated;
    INSERT INTO public.maintenance_requests(unit_id,tenant_id,landlord_id,category,title,description)
    VALUES (unit_other,tenant_a,owner_a,'plumbing','Foreign unit denial','Owner cannot submit on another unit.');
    RESET ROLE;
    RAISE EXCEPTION 'Explicit owner intake accepted a different owner’s unit.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    SET LOCAL ROLE authenticated;
    INSERT INTO public.maintenance_requests(unit_id,tenant_id,landlord_id,category,title,description)
    VALUES (unit_a,tenant_other,owner_a,'plumbing','Foreign tenant denial','Owner cannot submit for another tenant.');
    RESET ROLE;
    RAISE EXCEPTION 'Explicit owner intake accepted a different owner’s tenant.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  response := public.report_tenant_repair(alice,lease_a,token,' plumbing ',' Kitchen leak ',
    ' Water is leaking near the tap ',NULL,' ',' Entry instruction stays private ');
  RESET ROLE;
  original_report := (response->>'repair_id')::uuid;
  IF response->>'status' IS DISTINCT FROM 'created'
    OR NOT EXISTS (
      SELECT 1 FROM public.maintenance_requests
      WHERE id = original_report AND lease_id = lease_a AND tenant_id = tenant_a
        AND landlord_id = owner_a AND unit_id = unit_a AND status = 'open'
        AND title = 'Kitchen leak' AND description = 'Water is leaking near the tap'
        AND category = 'plumbing' AND urgency = 'normal' AND preferred_time IS NULL
        AND access_instructions = 'Entry instruction stays private'
        AND estimated_cost IS NULL AND assigned_to IS NULL
    ) THEN RAISE EXCEPTION 'The report was not bound and saved as a new request.'; END IF;
  passed := passed + 1;

  IF (SELECT count(*) FROM public.notifications WHERE entity_id = original_report) <> 1
    OR NOT EXISTS (
      SELECT 1 FROM public.notifications
      WHERE entity_id = original_report AND user_id = owner_a AND user_role = 'landlord'
        AND type = 'maintenance_update' AND entity_type = 'maintenance' AND in_app IS TRUE
        AND email IS FALSE AND sms IS FALSE
        AND action_url = '/dashboard/landlord/maintenance/' || original_report::text
        AND metadata = '{"event":"tenant_repair_reported"}'::jsonb
        AND title = 'New repair request' AND message = 'Open Maintenance to review the request.'
    ) THEN RAISE EXCEPTION 'The saved report lacked its one generic notice to the proper owner.'; END IF;
  passed := passed + 1;

  response := public.report_tenant_repair(alice,lease_a,token,'plumbing','Kitchen leak',
    'Water is leaking near the tap','normal','', 'Entry instruction stays private');
  IF response->>'status' IS DISTINCT FROM 'existing'
    OR (response->>'repair_id')::uuid IS DISTINCT FROM original_report
    OR (SELECT count(*) FROM public.maintenance_requests WHERE lease_id = lease_a) <> 1
    OR (SELECT count(*) FROM public.notifications WHERE entity_id = original_report) <> 1 THEN
    RAISE EXCEPTION 'Retrying the canonical report duplicated or changed its result.';
  END IF;
  passed := passed + 1;

  IF public.report_tenant_repair(alice,lease_a,token,'plumbing','Changed title',
      'Water is leaking near the tap',NULL,NULL,'Entry instruction stays private')->>'status' IS DISTINCT FROM 'conflict'
    OR public.report_tenant_repair(alice,lease_b,token,'plumbing','Kitchen leak',
      'Water is leaking near the tap',NULL,NULL,'Entry instruction stays private')->>'status' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Token reuse did not bind the canonical report to its caller and lease.';
  END IF;
  response := public.report_tenant_repair(bob,lease_other,token,'plumbing','Kitchen leak',
    'Water is leaking near the tap',NULL,NULL,NULL);
  IF response->>'status' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'A different actor could not use an independent token.';
  END IF;
  other_report := (response->>'repair_id')::uuid;
  passed := passed + 1;

  SELECT updated_at INTO original_revision FROM public.maintenance_requests WHERE id = original_report;
  PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);
  BEGIN
    SET LOCAL ROLE authenticated;
    UPDATE public.maintenance_requests SET unit_id = unit_b, status = 'cancelled'
    WHERE id = original_report;
    RESET ROLE;
    RAISE EXCEPTION 'An owner could transfer the repair to a different unit.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    SET LOCAL ROLE authenticated;
    UPDATE public.maintenance_requests SET tenant_id = tenant_other WHERE id = original_report;
    RESET ROLE;
    RAISE EXCEPTION 'An owner could replace the renter bound to a repair.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    SET LOCAL ROLE authenticated;
    UPDATE public.maintenance_requests SET tenant_id = NULL WHERE id = original_report;
    RESET ROLE;
    RAISE EXCEPTION 'An owner could clear the renter from a lease-bound report.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.maintenance_requests WHERE id = original_report
      AND unit_id = unit_a AND tenant_id = tenant_a AND status = 'open'
      AND updated_at IS NOT DISTINCT FROM original_revision) THEN
    RAISE EXCEPTION 'A refused scope change affected status or revision.';
  END IF;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', alice::text, true);
  BEGIN
    SET LOCAL ROLE authenticated;
    INSERT INTO public.maintenance_requests(category,title,description)
    VALUES ('plumbing','Ambiguous repair','There are two eligible homes.');
    RESET ROLE;
    RAISE EXCEPTION 'The old intake silently chose one of several homes.';
  EXCEPTION WHEN invalid_authorization_specification THEN NULL;
  END;
  passed := passed + 1;

  SET LOCAL ROLE authenticated;
  IF NOT EXISTS (SELECT 1 FROM public.maintenance_requests WHERE id = original_report) THEN
    RAISE EXCEPTION 'The reporter cannot read the saved request.';
  END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', bob::text, true);
  SET LOCAL ROLE authenticated;
  IF EXISTS (SELECT 1 FROM public.maintenance_requests WHERE id = original_report) THEN
    RAISE EXCEPTION 'A separate renter can read the saved request.';
  END IF;
  RESET ROLE;
  passed := passed + 1;

  -- Same property and tenant, a different lease. The notice must keep the
  -- actual reporting lease while it is live, even when a newer lease qualifies.
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,status,start_date,monthly_rent)
  VALUES (lease_replacement,unit_a,tenant_a,owner_a,'active',today-1,20000);
  response := public.update_landlord_repair(
    owner_a,original_report,'open',
    (SELECT updated_at FROM public.maintenance_requests WHERE id = original_report),
    'acknowledge',NULL,NULL
  );
  IF response->>'status' IS DISTINCT FROM 'updated'
    OR NOT EXISTS (
      SELECT 1 FROM public.notifications
      WHERE entity_id = original_report AND user_id = alice
        AND action_url = '/dashboard/rent?lease=' || lease_a::text || '&tab=repairs&repair=' ||
          original_report::text || '#repair-' || original_report::text
    ) THEN RAISE EXCEPTION 'Repair progress reached the wrong lease.'; END IF;
  passed := passed + 1;

  UPDATE public.leases SET end_date = today-1 WHERE id = lease_a;
  IF public.report_tenant_repair(alice,lease_a,token,'plumbing','Kitchen leak','Water is leaking near the tap',
      NULL,NULL,'Entry instruction stays private')->>'status' IS DISTINCT FROM 'existing'
    OR public.report_tenant_repair(alice,lease_a,gen_random_uuid(),'plumbing','Kitchen leak',
      'Water is leaking near the tap',NULL,NULL,NULL)->>'status' IS DISTINCT FROM 'not_eligible' THEN
    RAISE EXCEPTION 'Ending the lease changed saved replay or permitted a new repair.';
  END IF;
  passed := passed + 1;

  response := public.update_landlord_repair(
    owner_a,original_report,'acknowledged',
    (SELECT updated_at FROM public.maintenance_requests WHERE id = original_report),
    'start',NULL,NULL
  );
  IF response->>'status' IS DISTINCT FROM 'updated'
    OR (SELECT count(*) FROM public.notifications WHERE entity_id = original_report AND user_id = alice) <> 1 THEN
    RAISE EXCEPTION 'Starting repair on the ended lease notified another tenancy.';
  END IF;
  passed := passed + 1;

  UPDATE public.leases SET status = 'expired' WHERE id = lease_b;
  PERFORM set_config('request.jwt.claim.sub', alice::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.maintenance_requests(category,title,description,status,parts_used,metadata)
  VALUES ('plumbing','Single eligible home','The pipe is leaking overnight.','completed',ARRAY['valve'],'{"supplied":true}')
  RETURNING id INTO outgoing_report;
  RESET ROLE;
  IF NOT EXISTS (
    SELECT 1 FROM public.maintenance_requests WHERE id = outgoing_report
      AND lease_id = lease_replacement AND unit_id = unit_a AND status = 'open'
      AND parts_used IS NULL AND metadata = '{}'::jsonb
  ) THEN RAISE EXCEPTION 'The legacy client could not file or set owner-only fields.'; END IF;
  passed := passed + 1;

  SET LOCAL ROLE authenticated;
  INSERT INTO public.maintenance_requests(landlord_id,tenant_id,unit_id,category,title,description,status,estimated_cost)
  VALUES (owner_a,tenant_a,unit_a,'plumbing','Exact legacy hints','One live home matches the supplied location.','completed',950)
  RETURNING id INTO outgoing_report;
  RESET ROLE;
  IF NOT EXISTS (
    SELECT 1 FROM public.maintenance_requests WHERE id = outgoing_report
      AND lease_id = lease_replacement AND unit_id = unit_a AND status = 'open'
      AND estimated_cost IS NULL
  ) THEN RAISE EXCEPTION 'Matching old hints did not use tenant intake safely.'; END IF;
  BEGIN
    SET LOCAL ROLE authenticated;
    INSERT INTO public.maintenance_requests(landlord_id,tenant_id,unit_id,category,title,description)
    VALUES (owner_a,tenant_other,unit_a,'plumbing','Mismatched hints','A different tenant was supplied.');
    RESET ROLE;
    RAISE EXCEPTION 'An explicit legacy tenant hint crossed reporting scope.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  passed := passed + 1;

  response := public.report_tenant_repair(alice,lease_replacement,location_token,'plumbing','Disposable repair',
    'The pipe is leaking overnight.',NULL,NULL,NULL);
  disposable_report := (response->>'repair_id')::uuid;
  DELETE FROM public.maintenance_requests WHERE id = disposable_report;
  IF public.report_tenant_repair(alice,lease_replacement,location_token,'plumbing','Disposable repair',
    'The pipe is leaking overnight.',NULL,NULL,NULL)->>'status' IS DISTINCT FROM 'not_eligible'
    OR EXISTS (SELECT 1 FROM public.maintenance_requests WHERE title = 'Disposable repair') THEN
    RAISE EXCEPTION 'Retry recreated a deleted report.';
  END IF;
  passed := passed + 1;

  UPDATE public.tenants SET user_id = NULL WHERE id = tenant_a;
  IF public.report_tenant_repair(alice,lease_a,token,'plumbing','Kitchen leak','Water is leaking near the tap',
      NULL,NULL,'Entry instruction stays private')->>'status' IS DISTINCT FROM 'not_eligible' THEN
    RAISE EXCEPTION 'An unlinked account could replay tenancy data.';
  END IF;
  passed := passed + 1;

  DELETE FROM public.leases WHERE id = lease_a;
  IF NOT EXISTS (SELECT 1 FROM public.maintenance_requests WHERE id = original_report AND lease_id = lease_a) THEN
    RAISE EXCEPTION 'Removing a lease erased the reporting link.';
  END IF;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.maintenance_requests(unit_id,tenant_id,landlord_id,category,title,description,status)
  VALUES (unit_a,tenant_a,owner_a,'plumbing','Owner work order','The owner logged this job directly.','assigned')
  RETURNING id INTO outgoing_report;
  RESET ROLE;
  IF NOT EXISTS (
    SELECT 1 FROM public.maintenance_requests WHERE id = outgoing_report AND status = 'assigned'
      AND lease_id IS NULL AND unit_id = unit_a AND tenant_id = tenant_a AND landlord_id = owner_a
  ) THEN RAISE EXCEPTION 'Authorized owner work order changed unexpectedly.'; END IF;
  passed := passed + 1;

  SET LOCAL ROLE authenticated;
  UPDATE public.maintenance_requests SET tenant_id = NULL WHERE id = outgoing_report;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.maintenance_requests WHERE id = outgoing_report AND tenant_id IS NULL) THEN
    RAISE EXCEPTION 'The lease-bound scope guard affected a legacy work order.';
  END IF;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', owner_b::text, true);
  SET LOCAL ROLE authenticated;
  DELETE FROM public.tenants WHERE id = tenant_other;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.tenants WHERE id = tenant_other)
    OR NOT EXISTS (SELECT 1 FROM public.maintenance_requests
      WHERE id = other_report AND tenant_id IS NULL AND lease_id = lease_other) THEN
    RAISE EXCEPTION 'The tenant deletion path could not clear its repair FK.';
  END IF;
  passed := passed + 1;

  RAISE EXCEPTION 'TENANT_REPAIR_INTAKE_RESULT pass=% fail=0', passed;
END;
$test$;
