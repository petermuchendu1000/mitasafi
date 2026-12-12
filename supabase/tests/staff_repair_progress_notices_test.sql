-- The final verdict rolls fixtures, repairs and inbox changes back.
DO $staff_progress$
DECLARE
  owner_id uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  viewer uuid := gen_random_uuid();
  renter uuid := gen_random_uuid();
  building_id uuid := gen_random_uuid();
  other_building uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  other_unit uuid := gen_random_uuid();
  detached_unit uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  current_lease uuid := gen_random_uuid();
  past_lease uuid := gen_random_uuid();
  member_id uuid;
  viewer_member_id uuid;
  repair_id uuid := gen_random_uuid();
  past_repair uuid := gen_random_uuid();
  legacy_repair uuid := gen_random_uuid();
  wrong_category uuid := gen_random_uuid();
  wrong_building uuid := gen_random_uuid();
  detached_repair uuid := gen_random_uuid();
  direct_repair uuid := gen_random_uuid();
  owner_repair uuid := gen_random_uuid();
  phone_repair uuid := gen_random_uuid();
  visit_version uuid := gen_random_uuid();
  today date := (clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  initial_rev timestamptz := '2026-01-01 03:04:05.678901+03';
  started_rev timestamptz;
  completion_rev timestamptz;
  completion_time timestamptz;
  request_row public.maintenance_requests%ROWTYPE;
  notice_id uuid;
  result jsonb;
  seen integer;
  event_name constant text := 'staff_repair_updated';
  entry_point constant text := 'public.update_staff_repair_progress(uuid,uuid,uuid,text,timestamptz,text)';
  passed integer := 0;
BEGIN
  IF has_function_privilege('anon', entry_point, 'EXECUTE')
    OR has_function_privilege('authenticated', entry_point, 'EXECUTE')
    OR NOT has_function_privilege('service_role', entry_point, 'EXECUTE')
    OR has_schema_privilege('authenticated', 'staff_access_private', 'USAGE')
  THEN RAISE EXCEPTION 'The progress write must be service-only.'; END IF;
  passed := passed + 1;

  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email,phone,phone_confirmed_at) VALUES
    (owner_id,'progress-owner@test.invalid',NULL,NULL),
    (outsider,'progress-outsider@test.invalid',NULL,NULL),
    (actor,'progress-staff@test.invalid','254711999401',now()),
    (viewer,'progress-viewer@test.invalid','254711999402',now()),
    (renter,'progress-renter@test.invalid',NULL,NULL);
  INSERT INTO public.profiles(id,email,full_name) VALUES
    (owner_id,'progress-owner@test.invalid','Example landlord'),
    (outsider,'progress-outsider@test.invalid','Other account'),
    (actor,'progress-staff@test.invalid','Example staff'),
    (viewer,'progress-viewer@test.invalid','Read-only staff'),
    (renter,'progress-renter@test.invalid','Example renter');
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (owner_id,'landlord',true);
  INSERT INTO public.landlord_settings(landlord_id,enable_staff_access) VALUES (owner_id,false);
  INSERT INTO public.buildings(id,landlord_id,name,address,area,building_type) VALUES
    (building_id,owner_id,'Assigned Court','3 Example Road','Example','apartment'),
    (other_building,owner_id,'Other Court','6 Example Road','Example','apartment');
  INSERT INTO public.units(id,landlord_id,building_id,unit_number,unit_type,monthly_rent) VALUES
    (unit_id,owner_id,building_id,'A1','1br',20000),
    (other_unit,owner_id,other_building,'B1','1br',20000),
    (detached_unit,owner_id,NULL,'Standalone','1br',20000);
  INSERT INTO public.tenants(id,created_by,full_name,phone,user_id,status)
  VALUES (tenant_id,owner_id,'Example renter','+254711999403',renter,'active');
  INSERT INTO public.leases(id,tenant_id,unit_id,landlord_id,status,start_date,end_date,monthly_rent) VALUES
    (past_lease,tenant_id,unit_id,owner_id,'expired',today-300,today-2,20000),
    (current_lease,tenant_id,unit_id,owner_id,'active',today-1,today+30,20000);

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.property_staff
    (first_name,last_name,email,phone,building_ids,access_maintenance,maintenance_category_mode,maintenance_categories)
  VALUES ('Example','Staff','progress-staff@test.invalid','+254711999401',ARRAY[building_id],'all','specific',ARRAY['plumbing'])
  RETURNING id INTO member_id;
  INSERT INTO public.property_staff
    (first_name,last_name,email,phone,building_ids,access_maintenance)
  VALUES ('Read','Only','progress-viewer@test.invalid','+254711999402',ARRAY[building_id],'view')
  RETURNING id INTO viewer_member_id;
  RESET ROLE;

  INSERT INTO public.maintenance_requests
    (id,unit_id,landlord_id,tenant_id,lease_id,category,title,description,status,updated_at)
  VALUES
    (repair_id,unit_id,owner_id,tenant_id,current_lease,'plumbing','Kitchen tap','Sink leaks',NULL,initial_rev),
    (past_repair,unit_id,owner_id,tenant_id,past_lease,'plumbing','Prior repair','Older sink leak','open',initial_rev),
    (legacy_repair,unit_id,owner_id,tenant_id,NULL,'plumbing','Legacy repair','Older request','open',initial_rev),
    (wrong_category,unit_id,owner_id,tenant_id,current_lease,'electrical','Light','Hall light','open',initial_rev),
    (wrong_building,other_unit,owner_id,NULL,NULL,'plumbing','Other block','Sink leaks','open',initial_rev),
    (detached_repair,detached_unit,owner_id,NULL,NULL,'plumbing','Standalone','Sink leaks','open',initial_rev),
    (direct_repair,unit_id,owner_id,tenant_id,current_lease,'plumbing','Another tap','Water leaks','open',initial_rev),
    (owner_repair,unit_id,owner_id,tenant_id,current_lease,'plumbing','Another sink','Water leaks','open',initial_rev);
  UPDATE public.maintenance_requests
  SET scheduled_date = today+1, scheduled_time_slot = 'morning' WHERE id = repair_id;
  UPDATE public.maintenance_requests
  SET visit_response='confirmed', visit_responded_at=now() WHERE id = repair_id
  RETURNING updated_at, public.maintenance_requests.visit_version INTO initial_rev, visit_version;

  SET LOCAL ROLE service_role;
  IF public.update_staff_repair_progress(outsider,member_id,repair_id,NULL,initial_rev,'in_progress')->>'status' IS DISTINCT FROM 'changed'
    OR public.update_staff_repair_progress(owner_id,member_id,repair_id,NULL,initial_rev,'in_progress')->>'status' IS DISTINCT FROM 'changed'
    OR public.update_staff_repair_progress(actor,viewer_member_id,repair_id,NULL,initial_rev,'in_progress')->>'status' IS DISTINCT FROM 'changed'
    OR public.update_staff_repair_progress(viewer,viewer_member_id,repair_id,NULL,initial_rev,'in_progress')->>'status' IS DISTINCT FROM 'changed'
    OR public.update_staff_repair_progress(actor,member_id,wrong_category,'open','2026-01-01 03:04:05.678901+03','in_progress')->>'status' IS DISTINCT FROM 'changed'
    OR public.update_staff_repair_progress(actor,member_id,wrong_building,'open','2026-01-01 03:04:05.678901+03','in_progress')->>'status' IS DISTINCT FROM 'changed'
    OR public.update_staff_repair_progress(actor,member_id,detached_repair,'open','2026-01-01 03:04:05.678901+03','in_progress')->>'status' IS DISTINCT FROM 'changed'
    OR public.update_staff_repair_progress(actor,member_id,repair_id,NULL,initial_rev,'cancelled')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'Invalid actor, assignment, building, category or transition reached the write.'; END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.notifications WHERE metadata->>'event'=event_name)
  THEN RAISE EXCEPTION 'A denied change created a notice.'; END IF;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  SET LOCAL ROLE service_role;
  result := public.update_staff_repair_progress(actor,member_id,repair_id,NULL,initial_rev,'in_progress');
  IF result IS DISTINCT FROM jsonb_build_object('status','updated','renter_notified',true,'building_id',building_id)
    OR public.update_staff_repair_progress(actor,member_id,repair_id,NULL,initial_rev,'in_progress')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'Status and idempotent retry did not match the exact initial revision.'; END IF;
  RESET ROLE;
  SELECT * INTO request_row FROM public.maintenance_requests WHERE id=repair_id;
  started_rev := request_row.updated_at;
  IF request_row.status IS DISTINCT FROM 'in_progress' OR request_row.completed_at IS NOT NULL
    OR started_rev IS NOT DISTINCT FROM initial_rev OR request_row.visit_response IS DISTINCT FROM 'confirmed'
    OR request_row.visit_version IS DISTINCT FROM visit_version
    OR (SELECT count(*) FROM public.notifications WHERE entity_id=repair_id AND metadata->>'event'=event_name) <> 1
  THEN RAISE EXCEPTION 'Starting the repair must preserve its visit and create one notice.'; END IF;
  SELECT n.id INTO notice_id FROM public.notifications AS n WHERE n.entity_id=repair_id
    AND n.user_id=renter AND n.user_role='customer' AND n.type='maintenance_update' AND n.entity_type='maintenance'
    AND n.in_app AND NOT n.email AND NOT n.sms AND n.read_at IS NULL
    AND n.action_url='/dashboard/rent?lease='||current_lease::text||'&tab=repairs&repair='||repair_id::text||'#repair-'||repair_id::text
    AND n.metadata=jsonb_build_object('event',event_name,'action','start');
  IF notice_id IS NULL THEN RAISE EXCEPTION 'The notice was not private to the linked renter or did not open the exact repair.'; END IF;
  passed := passed + 1;

  SET LOCAL ROLE authenticated;
  IF EXISTS(SELECT 1 FROM public.notifications WHERE id=notice_id)
  THEN RAISE EXCEPTION 'The staff actor can read the renter inbox.'; END IF;
  BEGIN
    INSERT INTO public.notifications(user_id,user_role,type,title,metadata)
    VALUES (actor,'customer','system','Forged progress',jsonb_build_object('event',event_name));
    RAISE EXCEPTION 'An authenticated caller can forge this event under an unrelated notification type.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', renter::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.notifications SET action_url='/another-repair' WHERE id=notice_id;
    RAISE EXCEPTION 'A renter can rewrite the contents of a progress notice.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.notifications SET read_at=now() WHERE id=notice_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'The recipient lost the normal mark-as-read action.'; END IF;
  RESET ROLE;
  passed := passed + 1;

  -- A notice failure must roll the progress write back.
  ALTER TABLE public.notifications ADD CONSTRAINT staff_progress_fixture_failure
    CHECK (metadata->>'event' IS DISTINCT FROM 'staff_repair_updated') NOT VALID;
  BEGIN
    SET LOCAL ROLE service_role;
    PERFORM public.update_staff_repair_progress(actor,member_id,repair_id,'in_progress',started_rev,'completed');
    RAISE EXCEPTION 'The status committed despite a notice failure.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  RESET ROLE;
  ALTER TABLE public.notifications DROP CONSTRAINT staff_progress_fixture_failure;
  IF NOT EXISTS(SELECT 1 FROM public.maintenance_requests WHERE id=repair_id
    AND status='in_progress' AND updated_at=started_rev AND completed_at IS NULL AND visit_response='confirmed')
  THEN RAISE EXCEPTION 'The failed transaction changed the repair or visit.'; END IF;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  result := public.update_staff_repair_progress(actor,member_id,repair_id,'in_progress',started_rev,'completed');
  IF result->>'status' IS DISTINCT FROM 'updated' OR result->>'renter_notified' IS DISTINCT FROM 'true'
  THEN RAISE EXCEPTION 'The staff member could not complete and notify the repair.'; END IF;
  RESET ROLE;
  SELECT * INTO request_row FROM public.maintenance_requests WHERE id=repair_id;
  completion_rev := request_row.updated_at;
  completion_time := request_row.completed_at;
  IF completion_time IS NULL OR request_row.visit_response IS NOT NULL
    OR request_row.visit_version IS NOT DISTINCT FROM visit_version OR request_row.status IS DISTINCT FROM 'completed'
    OR (SELECT count(*) FROM public.notifications WHERE entity_id=repair_id AND metadata->>'event'=event_name) <> 2
    OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE entity_id=repair_id AND metadata->>'event'=event_name
      AND metadata->>'action'='complete' AND user_id=renter)
  THEN RAISE EXCEPTION 'Completing the repair must record a date, reset the visit and notify once.'; END IF;
  SET LOCAL ROLE service_role;
  IF public.update_staff_repair_progress(actor,member_id,repair_id,'completed',completion_rev,'completed')->>'status' IS DISTINCT FROM 'changed'
    OR public.update_staff_repair_progress(actor,member_id,repair_id,'in_progress',started_rev,'completed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'A retry was accepted as a new completion.'; END IF;
  RESET ROLE;
  IF NOT EXISTS(SELECT 1 FROM public.maintenance_requests WHERE id=repair_id AND completed_at=completion_time)
  THEN RAISE EXCEPTION 'A retry altered the original completion time.'; END IF;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  IF public.update_staff_repair_progress(actor,member_id,past_repair,'open','2026-01-01 03:04:05.678901+03','in_progress')
    IS DISTINCT FROM jsonb_build_object('status','updated','renter_notified',false,'building_id',building_id)
    OR public.update_staff_repair_progress(actor,member_id,legacy_repair,'open','2026-01-01 03:04:05.678901+03','in_progress')
    IS DISTINCT FROM jsonb_build_object('status','updated','renter_notified',false,'building_id',building_id)
  THEN RAISE EXCEPTION 'A historical or legacy repair without a current exact lease was not updated safely.'; END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.notifications WHERE entity_id IN (past_repair,legacy_repair) AND metadata->>'event'=event_name)
  THEN RAISE EXCEPTION 'A legacy or historical repair used another active lease as its notice destination.'; END IF;
  passed := passed + 1;

  -- Existing writers keep their scoped direct access. Owner RPC still sends
  -- precisely its own one event while a direct owner write stays unchanged.
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.maintenance_requests SET status='in_progress' WHERE id=direct_repair;
  GET DIAGNOSTICS seen=ROW_COUNT;
  IF seen<>1 THEN RAISE EXCEPTION 'The scoped direct staff writer stopped working.'; END IF;
  UPDATE public.maintenance_requests SET status='in_progress' WHERE id=direct_repair;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.maintenance_requests SET status='acknowledged' WHERE id=owner_repair;
  RESET ROLE;
  SELECT updated_at INTO started_rev FROM public.maintenance_requests WHERE id=owner_repair;
  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,owner_repair,'acknowledged',started_rev,'start',NULL,NULL);
  RESET ROLE;
  IF result->>'status' IS DISTINCT FROM 'updated'
    OR (SELECT count(*) FROM public.notifications WHERE entity_id=direct_repair AND metadata->>'event'=event_name) <> 1
    OR (SELECT count(*) FROM public.notifications WHERE entity_id=owner_repair AND metadata->>'event'='landlord_repair_updated') <> 1
    OR EXISTS (SELECT 1 FROM public.notifications WHERE entity_id=owner_repair AND metadata->>'event'=event_name)
  THEN RAISE EXCEPTION 'Staff and owner writes did not keep their distinct atomic inbox events.'; END IF;
  passed := passed + 1;

  UPDATE auth.users SET phone_confirmed_at=NULL WHERE id=actor;
  SELECT updated_at INTO started_rev FROM public.maintenance_requests WHERE id=direct_repair;
  SET LOCAL ROLE service_role;
  IF public.update_staff_repair_progress(actor,member_id,direct_repair,'in_progress',started_rev,'completed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'A revoked phone proof retained write access.'; END IF;
  RESET ROLE;
  UPDATE auth.users SET phone_confirmed_at=now() WHERE id=actor;
  UPDATE public.property_staff SET status='suspended' WHERE id=member_id;
  SET LOCAL ROLE service_role;
  IF public.update_staff_repair_progress(actor,member_id,direct_repair,'in_progress',started_rev,'completed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'A suspended roster assignment retained write access.'; END IF;
  RESET ROLE;
  UPDATE public.property_staff SET status='active', all_properties=true WHERE id=member_id;
  UPDATE public.user_roles SET is_active=false WHERE user_id=owner_id AND role='landlord';
  SET LOCAL ROLE service_role;
  IF public.update_staff_repair_progress(actor,member_id,direct_repair,'in_progress',started_rev,'completed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'An inactive owner retained staff maintenance authority.'; END IF;
  RESET ROLE;
  UPDATE public.user_roles SET is_active=true WHERE user_id=owner_id AND role='landlord';
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  result := public.update_staff_repair_progress(actor,member_id,detached_repair,'open','2026-01-01 03:04:05.678901+03','in_progress');
  RESET ROLE;
  IF result IS DISTINCT FROM jsonb_build_object('status','updated','renter_notified',false,'building_id',NULL)
  THEN RAISE EXCEPTION 'An all-property assignment could not update a standalone unit.'; END IF;
  passed := passed + 1;

  UPDATE public.tenants SET user_id=NULL WHERE id=tenant_id;
  SET LOCAL ROLE service_role;
  result := public.update_staff_repair_progress(actor,member_id,direct_repair,'in_progress',started_rev,'completed');
  RESET ROLE;
  IF result->>'status' IS DISTINCT FROM 'updated' OR result->>'renter_notified' IS DISTINCT FROM 'false'
    OR (SELECT count(*) FROM public.notifications WHERE entity_id=direct_repair AND metadata->>'event'=event_name) <> 1
  THEN RAISE EXCEPTION 'An unlinked renter received a subsequent notice or blocked the valid repair update.'; END IF;
  passed := passed + 1;

  -- A new verified assignment can exist before the old roster row is edited.
  -- The direct writer must accept the valid assignment and ignore the stale one.
  UPDATE public.tenants SET user_id=renter WHERE id=tenant_id;
  UPDATE auth.users SET phone='254711999405', phone_confirmed_at=now() WHERE id=actor;
  INSERT INTO public.property_staff
    (id,landlord_id,first_name,last_name,email,phone,building_ids,access_maintenance)
  VALUES ('ffffffff-ffff-ffff-ffff-ffffffffffff',owner_id,'Current','Staff',
    'progress-staff@test.invalid','+254711999405',ARRAY[building_id],'all');
  INSERT INTO public.maintenance_requests
    (id,unit_id,landlord_id,tenant_id,lease_id,category,title,description,status)
  VALUES (phone_repair,unit_id,owner_id,tenant_id,current_lease,'plumbing','New leak','Water leaks','open');
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.maintenance_requests SET status='in_progress' WHERE id=phone_repair;
  GET DIAGNOSTICS seen=ROW_COUNT;
  RESET ROLE;
  IF seen<>1 OR (SELECT count(*) FROM public.notifications WHERE entity_id=phone_repair
    AND metadata->>'event'=event_name AND user_id=renter)<>1
  THEN RAISE EXCEPTION 'A stale staff phone hid a different current assignment from the direct writer.'; END IF;
  passed := passed + 1;

  RAISE EXCEPTION 'STAFF_REPAIR_PROGRESS_RESULT pass=% fail=0', passed;
END;
$staff_progress$;
