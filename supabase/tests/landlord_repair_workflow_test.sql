-- The final verdict rolls back all illustrative lease and inbox rows.
DO $repair_workflow$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  renter uuid := gen_random_uuid();
  staff uuid := gen_random_uuid();
  home_building uuid := gen_random_uuid();
  other_building uuid := gen_random_uuid();
  home_unit uuid := gen_random_uuid();
  other_unit uuid := gen_random_uuid();
  solo_unit uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  repair_id uuid := gen_random_uuid();
  foreign_repair uuid := gen_random_uuid();
  mismatched_repair uuid := gen_random_uuid();
  legacy_repair uuid := gen_random_uuid();
  ended_repair uuid := gen_random_uuid();
  initial_revision timestamptz := '2026-01-01T00:00:00Z';
  local_day date := (clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  expected_notice_path text;
  notice public.notifications%ROWTYPE;
  repair public.maintenance_requests%ROWTYPE;
  result jsonb;
  revision_before_schedule timestamptz;
  first_acknowledgment timestamptz;
  finish_time timestamptz;
  written int;
  passed int := 0;
  rpc_signature text := 'public.update_landlord_repair(uuid,uuid,text,timestamptz,text,date,text)';
BEGIN
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users (id, email) VALUES
    (owner_id, 'workflow-owner@test.invalid'), (other_owner, 'workflow-other@test.invalid'),
    (renter, 'workflow-renter@test.invalid'), (staff, 'workflow-staff@test.invalid');
  UPDATE auth.users SET phone = '254711333201', phone_confirmed_at = now() - interval '1 day' WHERE id = staff;
  INSERT INTO public.profiles(id,email) VALUES
    (owner_id, 'workflow-owner@test.invalid'), (other_owner, 'workflow-other@test.invalid'),
    (renter, 'workflow-renter@test.invalid'), (staff, 'workflow-staff@test.invalid');
  INSERT INTO public.user_roles(user_id, role, is_active) VALUES
    (owner_id, 'landlord', true), (other_owner, 'landlord', true);
  INSERT INTO public.buildings(id,landlord_id,name,address,area,building_type) VALUES
    (home_building,owner_id,'Workflow Court','1 Test Road','Example','apartment'),
    (other_building,other_owner,'Other Court','2 Test Road','Example','apartment');
  INSERT INTO public.units(id,landlord_id,building_id,unit_number,unit_type,monthly_rent) VALUES
    (home_unit,owner_id,home_building,'A1','1br',24000),
    (other_unit,other_owner,other_building,'B1','1br',24000),
    (solo_unit,owner_id,NULL,'Standalone','1br',24000);
  INSERT INTO public.tenants(id,user_id,created_by,full_name,phone)
  VALUES (tenant_id,renter,owner_id,'Sample renter','+254711333202');
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
  VALUES (lease_id,home_unit,tenant_id,owner_id,local_day - 7,24000,'active');
  INSERT INTO public.maintenance_requests(id,unit_id,tenant_id,landlord_id,category,title,description,status,updated_at,estimated_cost,assigned_to,access_instructions) VALUES
    (repair_id,home_unit,tenant_id,owner_id,'plumbing','Private title','Private description','open',initial_revision,1500,'External plumber','Private access notes'),
    (foreign_repair,other_unit,NULL,other_owner,'plumbing','Other repair','Other portfolio','open',initial_revision,NULL,NULL,NULL),
    (mismatched_repair,other_unit,NULL,owner_id,'plumbing','Wrong unit','Inconsistent historical record','open',initial_revision,NULL,NULL,NULL),
    (legacy_repair,solo_unit,NULL,owner_id,'plumbing','Standalone repair','Legacy revision',NULL,NULL,NULL,NULL,NULL),
    (ended_repair,home_unit,tenant_id,owner_id,'plumbing','Old lease repair','No live lease later','open',initial_revision,NULL,NULL,NULL);
  expected_notice_path := '/dashboard/rent?lease=' || lease_id::text || '&tab=repairs&repair='
    || repair_id::text || '#repair-' || repair_id::text;

  IF has_function_privilege('anon', rpc_signature, 'EXECUTE')
    OR has_function_privilege('authenticated', rpc_signature, 'EXECUTE')
    OR NOT has_function_privilege('service_role', rpc_signature, 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.advance_maintenance_revision()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.guard_landlord_repair_notice()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Repair and notification authority must stay off the client surface';
  END IF;
  passed := passed + 1;

  IF public.update_landlord_repair(owner_id,foreign_repair,'open',initial_revision,'acknowledge',NULL,NULL)->>'status' <> 'changed'
    OR public.update_landlord_repair(owner_id,mismatched_repair,'open',initial_revision,'acknowledge',NULL,NULL)->>'status' <> 'changed'
    OR public.update_landlord_repair(staff,repair_id,'open',initial_revision,'acknowledge',NULL,NULL)->>'status' <> 'changed'
    OR public.update_landlord_repair(renter,repair_id,'open',initial_revision,'acknowledge',NULL,NULL)->>'status' <> 'changed' THEN
    RAISE EXCEPTION 'Owner role, exact repair ownership and consistent unit ownership must all be proven';
  END IF;
  passed := passed + 1;

  UPDATE public.user_roles SET is_active = false WHERE user_id = other_owner AND role = 'landlord';
  IF public.update_landlord_repair(other_owner,foreign_repair,'open',initial_revision,'acknowledge',NULL,NULL)->>'status' <> 'changed' THEN
    RAISE EXCEPTION 'An inactive owner role must not change a repair';
  END IF;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,repair_id,'open',initial_revision,'acknowledge',NULL,NULL);
  RESET ROLE;
  SELECT * INTO repair FROM public.maintenance_requests WHERE id = repair_id;
  IF result IS DISTINCT FROM jsonb_build_object('status','updated','unit_id',home_unit,'building_id',home_building)
    OR repair.status IS DISTINCT FROM 'acknowledged' OR repair.acknowledged_at IS NULL
    OR repair.updated_at <= initial_revision THEN
    RAISE EXCEPTION 'The scoped service action did not acknowledge the repair';
  END IF;
  first_acknowledgment := repair.acknowledged_at;
  passed := passed + 1;

  SELECT * INTO notice FROM public.notifications WHERE entity_id = repair_id;
  IF NOT FOUND OR notice.user_id IS DISTINCT FROM renter OR notice.user_role IS DISTINCT FROM 'customer'
    OR notice.type IS DISTINCT FROM 'maintenance_update' OR notice.entity_type IS DISTINCT FROM 'maintenance'
    OR notice.action_url IS DISTINCT FROM expected_notice_path
    OR notice.in_app IS DISTINCT FROM true OR notice.email IS DISTINCT FROM false OR notice.sms IS DISTINCT FROM false
    OR notice.metadata IS DISTINCT FROM '{"event":"landlord_repair_updated","action":"acknowledge"}'::jsonb
    OR notice.title LIKE '%Private%' OR notice.message LIKE '%Private%' THEN
    RAISE EXCEPTION 'A private in-app repair notification must link to the exact eligible lease and request';
  END IF;
  passed := passed + 1;

  IF public.update_landlord_repair(owner_id,repair_id,'open',initial_revision,'start',NULL,NULL)->>'status' <> 'changed'
    OR public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'close',NULL,NULL)->>'status' <> 'changed'
    OR public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'schedule',local_day - 1,'morning')->>'status' <> 'invalid'
    OR public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'schedule',NULL,'morning')->>'status' <> 'invalid'
    OR public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'schedule','infinity'::date,'morning')->>'status' <> 'invalid'
    OR public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'schedule',local_day,'night')->>'status' <> 'invalid'
    OR public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'start',local_day,NULL)->>'status' <> 'invalid'
    OR (SELECT count(*) FROM public.notifications WHERE entity_id = repair_id) <> 1 THEN
    RAISE EXCEPTION 'Invalid schedules and stale or illegal status updates must leave the inbox unchanged';
  END IF;
  passed := passed + 1;

  revision_before_schedule := repair.updated_at;
  result := public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'schedule',local_day,'morning');
  SELECT * INTO repair FROM public.maintenance_requests WHERE id = repair_id;
  IF result->>'status' <> 'updated' OR repair.status IS DISTINCT FROM 'acknowledged'
    OR repair.scheduled_date IS DISTINCT FROM local_day OR repair.scheduled_time_slot IS DISTINCT FROM 'morning'
    OR repair.updated_at <= revision_before_schedule
    OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE entity_id=repair_id
      AND metadata->>'action' = 'schedule' AND message LIKE '%in the morning.%') THEN
    RAISE EXCEPTION 'Scheduling today in Nairobi should keep status and advance the revision and inbox';
  END IF;
  passed := passed + 1;

  IF public.update_landlord_repair(owner_id,repair_id,repair.status,revision_before_schedule,'clear_schedule',NULL,NULL)->>'status' <> 'changed'
    OR public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'schedule',local_day,'morning')->>'status' <> 'unchanged'
    OR (SELECT count(*) FROM public.notifications WHERE entity_id = repair_id) <> 2
    OR (SELECT updated_at FROM public.maintenance_requests WHERE id = repair_id) IS DISTINCT FROM repair.updated_at THEN
    RAISE EXCEPTION 'Stale same-status schedules and confirmed no-ops must not alter the request or inbox';
  END IF;
  passed := passed + 1;

  result := public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'clear_schedule',NULL,NULL);
  SELECT * INTO repair FROM public.maintenance_requests WHERE id = repair_id;
  IF result->>'status' <> 'updated' OR repair.scheduled_date IS NOT NULL OR repair.scheduled_time_slot IS NOT NULL
    OR public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'clear_schedule',NULL,NULL)->>'status' <> 'unchanged'
    OR (SELECT count(*) FROM public.notifications WHERE entity_id = repair_id) <> 3 THEN
    RAISE EXCEPTION 'Only a real schedule removal should be saved and reported';
  END IF;
  passed := passed + 1;

  result := public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'start',NULL,NULL);
  SELECT * INTO repair FROM public.maintenance_requests WHERE id = repair_id;
  IF result->>'status' <> 'updated' OR repair.status IS DISTINCT FROM 'in_progress'
    OR repair.acknowledged_at IS DISTINCT FROM first_acknowledgment THEN
    RAISE EXCEPTION 'Starting work should preserve the original acknowledgment';
  END IF;
  passed := passed + 1;

  result := public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'complete',NULL,NULL);
  SELECT * INTO repair FROM public.maintenance_requests WHERE id = repair_id;
  finish_time := repair.completed_at;
  IF result->>'status' <> 'updated' OR repair.status IS DISTINCT FROM 'completed' OR finish_time IS NULL
    OR repair.acknowledged_at IS DISTINCT FROM first_acknowledgment
    OR repair.description IS DISTINCT FROM 'Private description' OR repair.estimated_cost IS DISTINCT FROM 1500
    OR repair.assigned_to IS DISTINCT FROM 'External plumber' OR repair.access_instructions IS DISTINCT FROM 'Private access notes' THEN
    RAISE EXCEPTION 'Completion must record a timestamp without rewriting unrelated fields';
  END IF;
  passed := passed + 1;

  result := public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'close',NULL,NULL);
  SELECT * INTO repair FROM public.maintenance_requests WHERE id = repair_id;
  IF result->>'status' <> 'updated' OR repair.status IS DISTINCT FROM 'closed'
    OR repair.completed_at IS DISTINCT FROM finish_time
    OR public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'schedule',local_day,NULL)->>'status' <> 'changed' THEN
    RAISE EXCEPTION 'Closing must preserve completion and stop scheduling';
  END IF;
  passed := passed + 1;

  -- A closed historical row may still carry an old visit.
  UPDATE public.maintenance_requests SET scheduled_date = local_day, scheduled_time_slot = 'afternoon' WHERE id = repair_id;
  SELECT * INTO repair FROM public.maintenance_requests WHERE id = repair_id;
  result := public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'reopen',NULL,NULL);
  SELECT * INTO repair FROM public.maintenance_requests WHERE id = repair_id;
  IF result->>'status' <> 'updated' OR repair.status IS DISTINCT FROM 'acknowledged'
    OR repair.completed_at IS NOT NULL OR repair.scheduled_date IS NOT NULL OR repair.scheduled_time_slot IS NOT NULL THEN
    RAISE EXCEPTION 'Reopening should discard completion and the old visit';
  END IF;
  passed := passed + 1;

  IF public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'schedule',local_day + 1,NULL)->>'status' <> 'updated' THEN
    RAISE EXCEPTION 'A visit can be scheduled without an optional time slot';
  END IF;
  SELECT * INTO repair FROM public.maintenance_requests WHERE id = repair_id;
  result := public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'cancel',NULL,NULL);
  SELECT * INTO repair FROM public.maintenance_requests WHERE id = repair_id;
  IF result->>'status' <> 'updated' OR repair.status IS DISTINCT FROM 'cancelled'
    OR repair.scheduled_date IS NOT NULL OR repair.scheduled_time_slot IS NOT NULL
    OR (SELECT count(*) FROM public.notifications WHERE entity_id = repair_id) <> 9 THEN
    RAISE EXCEPTION 'Cancellation should clear the visit and actual owner changes should each notify once';
  END IF;
  passed := passed + 1;

  result := public.update_landlord_repair(owner_id,legacy_repair,NULL,NULL,'complete',NULL,NULL);
  SELECT * INTO repair FROM public.maintenance_requests WHERE id = legacy_repair;
  IF result IS DISTINCT FROM jsonb_build_object('status','updated','unit_id',solo_unit,'building_id',NULL)
    OR repair.status IS DISTINCT FROM 'completed' OR repair.acknowledged_at IS NULL OR repair.completed_at IS NULL
    OR EXISTS (SELECT 1 FROM public.notifications WHERE entity_id = legacy_repair) THEN
    RAISE EXCEPTION 'Legacy nulls and owner-only requests should remain workable without a renter notice';
  END IF;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', other_owner::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO written FROM public.notifications WHERE entity_id = repair_id;
  RESET ROLE;
  IF written <> 0 THEN RAISE EXCEPTION 'Another account must not see the repair notices'; END IF;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', renter::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.notifications SET read_at = now() WHERE id = notice.id;
  GET DIAGNOSTICS written = ROW_COUNT;
  IF written <> 1 THEN RAISE EXCEPTION 'The recipient should still be able to mark the notice read'; END IF;
  BEGIN
    UPDATE public.notifications SET action_url = '/dashboard/rent' WHERE id = notice.id;
    RAISE EXCEPTION 'The recipient rewrote a system-generated repair notice';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.notifications(user_id,user_role,type,title,message,entity_type,entity_id,metadata)
    VALUES(renter,'customer','maintenance_update','Client sample','Client sample',
      'maintenance',repair_id,'{"event":"landlord_repair_updated"}'::jsonb);
    RAISE EXCEPTION 'The client supplied a system repair event';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  DELETE FROM public.notifications WHERE id = notice.id;
  GET DIAGNOSTICS written = ROW_COUNT;
  RESET ROLE;
  IF written <> 1 THEN RAISE EXCEPTION 'The recipient should still be able to dismiss the notice'; END IF;
  passed := passed + 1;

  -- Verify a genuine staff update and owner action cannot overwrite each
  -- other's displayed exact revision even while the status stays the same.
  UPDATE public.maintenance_requests SET status = 'acknowledged' WHERE id = repair_id;
  SELECT * INTO repair FROM public.maintenance_requests WHERE id = repair_id;
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.property_staff(first_name,last_name,phone,email,building_ids,access_maintenance)
  VALUES ('Sample','Repair Staff','+254711333201','workflow-staff@test.invalid',ARRAY[home_building],'all');
  RESET ROLE;
  result := public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'schedule',local_day,'afternoon');
  IF result->>'status' <> 'updated' THEN RAISE EXCEPTION 'The owner schedule fixture could not be saved'; END IF;
  PERFORM set_config('request.jwt.claim.sub', staff::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.maintenance_requests SET status = 'in_progress'
  WHERE id = repair_id AND status = repair.status AND updated_at = repair.updated_at;
  GET DIAGNOSTICS written = ROW_COUNT;
  IF written <> 0 THEN RAISE EXCEPTION 'A staff action used a stale owner schedule revision'; END IF;
  SELECT * INTO repair FROM public.maintenance_requests WHERE id = repair_id;
  UPDATE public.maintenance_requests SET status = 'in_progress'
  WHERE id = repair_id AND status = repair.status AND updated_at = repair.updated_at;
  GET DIAGNOSTICS written = ROW_COUNT;
  RESET ROLE;
  IF written <> 1 OR public.update_landlord_repair(owner_id,repair_id,repair.status,repair.updated_at,'cancel',NULL,NULL)->>'status' <> 'changed' THEN
    RAISE EXCEPTION 'A current team write should advance the revision and reject the stale owner action';
  END IF;
  passed := passed + 1;

  UPDATE public.leases SET start_date = local_day - 30, end_date = local_day - 1, status = 'expired' WHERE id = lease_id;
  IF public.update_landlord_repair(owner_id,ended_repair,'open',initial_revision,'acknowledge',NULL,NULL)->>'status' <> 'updated'
    OR EXISTS (SELECT 1 FROM public.notifications WHERE entity_id = ended_repair) THEN
    RAISE EXCEPTION 'The landlord can handle historical repairs without alerting an ended lease';
  END IF;
  passed := passed + 1;

  RAISE EXCEPTION 'LANDLORD_REPAIR_WORKFLOW_RESULT pass=% fail=0', passed;
END
$repair_workflow$;
