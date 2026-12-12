DO $completion_tests$
DECLARE
  renter uuid := gen_random_uuid();
  replacement uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  building_id uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  other_unit uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  other_lease uuid := gen_random_uuid();
  repair_id uuid;
  legacy_id uuid;
  scope_id uuid;
  request_row public.maintenance_requests%ROWTYPE;
  completion_id uuid;
  earlier_version uuid;
  completion_time timestamptz;
  observed_response_time timestamptz;
  notice_id uuid;
  event_name text := 'renter_repair_completion_responded';
  rpc_name text := 'public.respond_to_repair_completion(uuid,uuid,uuid,uuid,text)';
  field_name text;
  result jsonb;
  today date := (clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  passed integer := 0;
BEGIN
  IF has_function_privilege('anon', rpc_name, 'EXECUTE')
    OR has_function_privilege('authenticated', rpc_name, 'EXECUTE')
    OR NOT has_function_privilege('service_role', rpc_name, 'EXECUTE')
  THEN RAISE EXCEPTION 'Only the service role may invoke the renter response RPC.'; END IF;
  FOREACH field_name IN ARRAY ARRAY['completion_version', 'completion_response', 'completion_responded_at'] LOOP
    IF has_column_privilege('authenticated', 'public.maintenance_requests', field_name, 'UPDATE')
      OR has_column_privilege('authenticated', 'public.maintenance_requests', field_name, 'INSERT')
      OR has_column_privilege('anon', 'public.maintenance_requests', field_name, 'SELECT')
    THEN RAISE EXCEPTION 'Incorrect SQL privilege on %.', field_name; END IF;
  END LOOP;
  passed := passed + 1;

  INSERT INTO auth.users(id,email) VALUES
    (renter,'completion-renter@example.invalid'),(replacement,'completion-replacement@example.invalid'),
    (owner_id,'completion-owner@example.invalid');
  INSERT INTO public.profiles(id,email,full_name) VALUES
    (renter,'completion-renter@example.invalid','Sample renter'),
    (replacement,'completion-replacement@example.invalid','Replacement renter'),
    (owner_id,'completion-owner@example.invalid','Sample landlord');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true);
  INSERT INTO public.buildings(id,landlord_id,name,address,area,building_type)
    VALUES (building_id,owner_id,'Completion Court','4 Sample Road','Example','apartment');
  INSERT INTO public.units(id,landlord_id,building_id,unit_number,unit_type,monthly_rent) VALUES
    (unit_id,owner_id,building_id,'A1','1br',20000),(other_unit,owner_id,building_id,'B1','1br',20000);
  INSERT INTO public.tenants(id,created_by,full_name,phone,user_id)
    VALUES (tenant_id,owner_id,'Sample renter','+254711441256',renter);
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,status,start_date,end_date,monthly_rent) VALUES
    (lease_id,unit_id,tenant_id,owner_id,'active',today-3,today+30,20000),
    (other_lease,other_unit,tenant_id,owner_id,'active',today-3,today+30,20000);

  SET LOCAL ROLE service_role;
  result := public.report_tenant_repair(renter,lease_id,gen_random_uuid(),'plumbing','Kitchen tap leak',
    'Water is leaking under the kitchen tap.',NULL,NULL,NULL);
  RESET ROLE;
  repair_id := (result->>'repair_id')::uuid;
  IF repair_id IS NULL THEN RAISE EXCEPTION 'Could not seed a real renter repair.'; END IF;
  INSERT INTO public.maintenance_requests(landlord_id,unit_id,tenant_id,title,description,category,status,completed_at)
    VALUES (owner_id,unit_id,tenant_id,'Older repair','Original lease is unknown','plumbing','completed',now())
    RETURNING id INTO legacy_id;

  SELECT * INTO request_row FROM public.maintenance_requests WHERE id=repair_id;
  earlier_version := request_row.completion_version;
  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_completion(renter,repair_id,lease_id,earlier_version,'fixed')->>'status' IS DISTINCT FROM 'changed'
    OR public.respond_to_repair_completion(renter,legacy_id,lease_id,earlier_version,'fixed')->>'status' IS DISTINCT FROM 'not_eligible'
    OR public.respond_to_repair_completion(renter,repair_id,other_lease,earlier_version,'fixed')->>'status' IS DISTINCT FROM 'not_eligible'
    OR public.respond_to_repair_completion(replacement,repair_id,lease_id,earlier_version,'fixed')->>'status' IS DISTINCT FROM 'not_eligible'
    OR public.respond_to_repair_completion(owner_id,repair_id,lease_id,earlier_version,'fixed')->>'status' IS DISTINCT FROM 'not_eligible'
    OR public.respond_to_repair_completion(renter,repair_id,lease_id,earlier_version,'invalid')->>'status' IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'An open, legacy, foreign, owner or invalid request reached the mutation.'; END IF;
  result := public.update_landlord_repair(owner_id,repair_id,request_row.status,request_row.updated_at,'schedule',today+1,'morning');
  RESET ROLE;
  IF result->>'status' IS DISTINCT FROM 'updated' THEN RAISE EXCEPTION 'Could not schedule the repair.'; END IF;
  SELECT * INTO request_row FROM public.maintenance_requests WHERE id=repair_id;
  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,repair_id,request_row.status,request_row.updated_at,'complete',NULL,NULL);
  RESET ROLE;
  SELECT * INTO request_row FROM public.maintenance_requests WHERE id=repair_id;
  completion_id := request_row.completion_version;
  completion_time := request_row.completed_at;
  IF result->>'status' IS DISTINCT FROM 'updated' OR request_row.status IS DISTINCT FROM 'completed'
    OR completion_id IS NOT DISTINCT FROM earlier_version OR completion_time IS NULL
    OR request_row.completion_response IS NOT NULL
  THEN RAISE EXCEPTION 'Owner completion did not create a fresh response window.'; END IF;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.maintenance_requests SET completion_response='fixed', completion_responded_at=now() WHERE id=repair_id;
    RAISE EXCEPTION 'Authenticated owner can forge a renter response.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.maintenance_requests SET completion_version=gen_random_uuid() WHERE id=repair_id;
    RAISE EXCEPTION 'Authenticated owner can replace the version directly.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.maintenance_requests(landlord_id,unit_id,tenant_id,title,description,category,completion_response)
      VALUES (owner_id,unit_id,tenant_id,'False completion','Unauthorized reply','plumbing','fixed');
    RAISE EXCEPTION 'Authenticated insert accepted a forged reply.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  passed := passed + 1;

  ALTER TABLE public.notifications ADD CONSTRAINT completion_fixture_notice_failure
    CHECK (metadata->>'event' IS DISTINCT FROM 'renter_repair_completion_responded') NOT VALID;
  BEGIN
    SET LOCAL ROLE service_role;
    PERFORM public.respond_to_repair_completion(renter,repair_id,lease_id,completion_id,'needs_attention');
    RAISE EXCEPTION 'A reply committed without its notification.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  RESET ROLE;
  ALTER TABLE public.notifications DROP CONSTRAINT completion_fixture_notice_failure;
  IF NOT EXISTS(SELECT 1 FROM public.maintenance_requests WHERE id=repair_id
    AND status='completed' AND completed_at=completion_time AND scheduled_date=today+1
    AND scheduled_time_slot='morning' AND completion_version=completion_id AND completion_response IS NULL)
    OR EXISTS(SELECT 1 FROM public.notifications n WHERE n.entity_id=repair_id AND n.metadata->>'event'=event_name)
  THEN RAISE EXCEPTION 'Notification failure partially mutated repair or visit.'; END IF;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,repair_id,request_row.status,request_row.updated_at,'close',NULL,NULL);
  RESET ROLE;
  IF result->>'status' IS DISTINCT FROM 'updated'
    OR NOT EXISTS(SELECT 1 FROM public.maintenance_requests WHERE id=repair_id AND status='closed'
      AND completion_version=completion_id AND completed_at=completion_time AND completion_response IS NULL)
  THEN RAISE EXCEPTION 'Closing a completed repair invalidated its pending renter response.'; END IF;

  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_completion(renter,repair_id,lease_id,completion_id,'fixed')->>'status' IS DISTINCT FROM 'updated'
    OR public.respond_to_repair_completion(renter,repair_id,lease_id,completion_id,'fixed')->>'status' IS DISTINCT FROM 'unchanged'
    OR public.respond_to_repair_completion(renter,repair_id,lease_id,completion_id,'needs_attention')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'Fixed response or duplicate handling was incorrect.'; END IF;
  RESET ROLE;
  SELECT * INTO request_row FROM public.maintenance_requests WHERE id=repair_id;
  observed_response_time := request_row.completion_responded_at;
  SELECT id INTO notice_id FROM public.notifications n
  WHERE n.entity_id=repair_id AND n.metadata->>'event'=event_name AND n.metadata->>'response'='fixed'
    AND n.user_id=owner_id AND n.user_role='landlord' AND n.type='maintenance_update'
    AND n.entity_type='maintenance' AND n.in_app AND NOT n.email AND NOT n.sms AND n.read_at IS NULL
    AND n.title='Renter confirmed the repair is fixed'
    AND n.action_url='/dashboard/landlord/maintenance/' || repair_id::text || '#repair-outcome';
  IF request_row.status IS DISTINCT FROM 'closed' OR request_row.completed_at IS DISTINCT FROM completion_time
    OR request_row.completion_version IS DISTINCT FROM completion_id OR request_row.completion_response IS DISTINCT FROM 'fixed'
    OR observed_response_time IS NULL OR notice_id IS NULL
    OR (SELECT count(*) FROM public.notifications n WHERE n.entity_id=repair_id AND n.metadata->>'event'=event_name)<>1
  THEN RAISE EXCEPTION 'Fixed response did not preserve closure and privately send one owner notice.'; END IF;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', renter::text, true);
  SET LOCAL ROLE authenticated;
  IF EXISTS(SELECT 1 FROM public.notifications WHERE id=notice_id)
  THEN RAISE EXCEPTION 'Renter can read the landlord inbox.'; END IF;
  BEGIN
    INSERT INTO public.notifications(user_id,user_role,type,title,metadata)
      VALUES (renter,'customer','system','False completion',jsonb_build_object('event',event_name));
    RAISE EXCEPTION 'Authenticated caller can forge the completion event with a different type.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.notifications SET action_url='/other-repair' WHERE id=notice_id;
    RAISE EXCEPTION 'Notice recipient can rewrite the destination.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.notifications SET read_at=now() WHERE id=notice_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recipient lost the normal mark-as-read action.'; END IF;
  RESET ROLE;
  passed := passed + 1;

  UPDATE public.tenants SET user_id=replacement WHERE id=tenant_id;
  IF NOT EXISTS(SELECT 1 FROM public.maintenance_requests WHERE id=repair_id
    AND completion_response='fixed' AND completion_responded_at=observed_response_time
    AND completion_version=completion_id)
  THEN RAISE EXCEPTION 'Relinking the tenancy erased the historical outcome.'; END IF;
  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_completion(renter,repair_id,lease_id,completion_id,'fixed')->>'status' IS DISTINCT FROM 'not_eligible'
    OR public.respond_to_repair_completion(replacement,repair_id,lease_id,completion_id,'needs_attention')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'A previous account still has authority or a fresh link can overwrite historical completion.'; END IF;
  result := public.update_landlord_repair(owner_id,repair_id,request_row.status,request_row.updated_at,'reopen',NULL,NULL);
  RESET ROLE;
  SELECT * INTO request_row FROM public.maintenance_requests WHERE id=repair_id;
  IF result->>'status' IS DISTINCT FROM 'updated' OR request_row.status IS DISTINCT FROM 'acknowledged'
    OR request_row.completion_response IS NOT NULL OR request_row.completion_responded_at IS NOT NULL
    OR request_row.completion_version IS NOT DISTINCT FROM completion_id
  THEN RAISE EXCEPTION 'Manual reopening retained an outdated completion window.'; END IF;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,repair_id,request_row.status,request_row.updated_at,'schedule',today+2,'afternoon');
  RESET ROLE;
  SELECT * INTO request_row FROM public.maintenance_requests WHERE id=repair_id;
  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,repair_id,request_row.status,request_row.updated_at,'complete',NULL,NULL);
  RESET ROLE;
  SELECT * INTO request_row FROM public.maintenance_requests WHERE id=repair_id;
  earlier_version := completion_id;
  completion_id := request_row.completion_version;
  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_completion(replacement,repair_id,lease_id,earlier_version,'fixed')->>'status' IS DISTINCT FROM 'changed'
    OR public.respond_to_repair_completion(replacement,repair_id,lease_id,completion_id,'needs_attention')->>'status' IS DISTINCT FROM 'updated'
    OR public.respond_to_repair_completion(replacement,repair_id,lease_id,completion_id,'needs_attention')->>'status' IS DISTINCT FROM 'unchanged'
    OR public.respond_to_repair_completion(replacement,repair_id,lease_id,completion_id,'fixed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'A follow-up failed, crossed the stale completion or allowed a different second outcome.'; END IF;
  RESET ROLE;
  SELECT * INTO request_row FROM public.maintenance_requests WHERE id=repair_id;
  observed_response_time := request_row.completion_responded_at;
  IF request_row.status IS DISTINCT FROM 'acknowledged' OR request_row.completed_at IS NOT NULL
    OR request_row.scheduled_date IS NOT NULL OR request_row.scheduled_time_slot IS NOT NULL
    OR request_row.visit_response IS NOT NULL OR request_row.completion_version IS DISTINCT FROM completion_id
    OR request_row.completion_response IS DISTINCT FROM 'needs_attention' OR observed_response_time IS NULL
    OR NOT EXISTS(SELECT 1 FROM public.notifications n WHERE n.entity_id=repair_id AND n.user_id=owner_id
      AND n.metadata->>'event'=event_name AND n.metadata->>'response'='needs_attention'
      AND n.title='Renter says the repair still needs attention' AND n.in_app AND NOT n.email AND NOT n.sms
      AND n.action_url='/dashboard/landlord/maintenance/' || repair_id::text || '#repair-outcome')
    OR (SELECT count(*) FROM public.notifications n WHERE n.entity_id=repair_id AND n.metadata->>'event'=event_name)<>2
  THEN RAISE EXCEPTION 'An unresolved outcome did not reopen, clear the obsolete visit and notify once.'; END IF;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,repair_id,request_row.status,request_row.updated_at,'start',NULL,NULL);
  IF public.respond_to_repair_completion(replacement,repair_id,lease_id,completion_id,'needs_attention')->>'status' IS DISTINCT FROM 'unchanged'
  THEN RAISE EXCEPTION 'A retry could not reconcile while follow-up work was underway.'; END IF;
  RESET ROLE;
  SELECT * INTO request_row FROM public.maintenance_requests WHERE id=repair_id;
  IF result->>'status' IS DISTINCT FROM 'updated' OR request_row.status IS DISTINCT FROM 'in_progress'
    OR request_row.completion_version IS DISTINCT FROM completion_id
    OR request_row.completion_response IS DISTINCT FROM 'needs_attention'
    OR request_row.completion_responded_at IS DISTINCT FROM observed_response_time
  THEN RAISE EXCEPTION 'Progress erased the active follow-up context.'; END IF;
  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,repair_id,request_row.status,request_row.updated_at,'complete',NULL,NULL);
  RESET ROLE;
  SELECT * INTO request_row FROM public.maintenance_requests WHERE id=repair_id;
  IF result->>'status' IS DISTINCT FROM 'updated' OR request_row.completion_version IS NOT DISTINCT FROM completion_id
    OR request_row.completion_response IS NOT NULL OR request_row.completion_responded_at IS NOT NULL
  THEN RAISE EXCEPTION 'A renewed completion retained the previous outcome.'; END IF;
  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_completion(replacement,repair_id,lease_id,completion_id,'needs_attention')->>'status' IS DISTINCT FROM 'changed'
    OR public.respond_to_repair_completion(replacement,repair_id,lease_id,request_row.completion_version,'fixed')->>'status' IS DISTINCT FROM 'updated'
  THEN RAISE EXCEPTION 'Fresh completion cannot be confirmed or older outcome still works.'; END IF;
  RESET ROLE;
  passed := passed + 1;

  INSERT INTO public.maintenance_requests(landlord_id,unit_id,tenant_id,lease_id,title,description,category,status,completed_at)
    VALUES (owner_id,other_unit,tenant_id,other_lease,'Date scope','Historical completion','plumbing','completed',NULL)
    RETURNING id, completion_version INTO scope_id, completion_id;
  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_completion(replacement,scope_id,other_lease,completion_id,'fixed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'A completion without a recorded timestamp was accepted.'; END IF;
  RESET ROLE;
  UPDATE public.maintenance_requests SET completed_at='infinity' WHERE id=scope_id RETURNING completion_version INTO completion_id;
  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_completion(replacement,scope_id,other_lease,completion_id,'fixed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'An infinity completion timestamp was accepted.'; END IF;
  RESET ROLE;
  UPDATE public.maintenance_requests SET completed_at=(today-4)::timestamp AT TIME ZONE 'Africa/Nairobi'
    WHERE id=scope_id RETURNING completion_version INTO completion_id;
  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_completion(replacement,scope_id,other_lease,completion_id,'fixed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'A completion outside the reporting lease dates was accepted.'; END IF;
  RESET ROLE;
  UPDATE public.maintenance_requests SET completed_at=(today+1)::timestamp AT TIME ZONE 'Africa/Nairobi'
    WHERE id=scope_id RETURNING completion_version INTO completion_id;
  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_completion(replacement,scope_id,other_lease,completion_id,'fixed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'A future Nairobi completion was accepted.'; END IF;
  RESET ROLE;
  UPDATE public.maintenance_requests SET completed_at=now() WHERE id=scope_id RETURNING completion_version INTO completion_id;
  UPDATE public.leases SET end_date=today-1 WHERE id=other_lease;
  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_completion(replacement,scope_id,other_lease,completion_id,'fixed')->>'status' IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'An expired lease could decide the repair outcome.'; END IF;
  RESET ROLE;
  UPDATE public.leases SET end_date=today+30 WHERE id=other_lease;
  UPDATE public.tenants SET status='blacklisted' WHERE id=tenant_id;
  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_completion(replacement,scope_id,other_lease,completion_id,'fixed')->>'status' IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'A blacklisted tenancy could decide the repair outcome.'; END IF;
  RESET ROLE;
  UPDATE public.tenants SET status='active' WHERE id=tenant_id;
  UPDATE public.user_roles SET is_active=false WHERE user_id=owner_id AND role='landlord';
  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_completion(replacement,scope_id,other_lease,completion_id,'fixed')->>'status' IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'The renter could send a notice to an inactive owner.'; END IF;
  RESET ROLE;
  IF EXISTS(SELECT 1 FROM public.notifications n WHERE n.entity_id IN (scope_id,legacy_id) AND n.metadata->>'event'=event_name)
  THEN RAISE EXCEPTION 'An ineligible repair created an owner notice.'; END IF;
  passed := passed + 1;

  RAISE EXCEPTION 'RENTER_REPAIR_COMPLETION_RESULT pass=% fail=0', passed;
END;
$completion_tests$;
