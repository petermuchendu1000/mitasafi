-- The suite's verdict rolls back the fixtures and any notices written by them.
DO $visit_tests$
DECLARE
  renter uuid := gen_random_uuid();
  replacement uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  building_id uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  second_unit uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  second_lease uuid := gen_random_uuid();
  repair_id uuid;
  legacy_repair uuid;
  second_repair uuid;
  visit public.maintenance_requests%ROWTYPE;
  original_visit uuid;
  original_response_time timestamptz;
  owner_notice uuid;
  invite_code text;
  result jsonb;
  today date := (clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  response_event text := 'renter_repair_visit_responded';
  rpc text := 'public.respond_to_repair_visit(uuid,uuid,uuid,uuid,text)';
  field_name text;
  passed integer := 0;
BEGIN
  IF has_function_privilege('anon', rpc, 'EXECUTE')
    OR has_function_privilege('authenticated', rpc, 'EXECUTE')
    OR NOT has_function_privilege('service_role', rpc, 'EXECUTE')
  THEN RAISE EXCEPTION 'Repair visit response RPC must be service-only.'; END IF;
  FOREACH field_name IN ARRAY ARRAY['visit_version','visit_response','visit_responded_at'] LOOP
    IF has_column_privilege('authenticated', 'public.maintenance_requests', field_name, 'UPDATE')
      OR has_column_privilege('authenticated', 'public.maintenance_requests', field_name, 'INSERT')
      OR has_column_privilege('anon', 'public.maintenance_requests', field_name, 'SELECT')
    THEN RAISE EXCEPTION 'Incorrect response field privileges for %.', field_name; END IF;
  END LOOP;
  passed := passed + 1;

  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;
  INSERT INTO auth.users (id,email,email_confirmed_at) VALUES
    (renter,'visit-renter@test.invalid',now()), (replacement,'visit-replacement@test.invalid',now()),
    (owner_id,'visit-owner@test.invalid',now());
  INSERT INTO public.profiles(id,email,full_name) VALUES
    (renter,'visit-renter@test.invalid','Sample renter'),
    (replacement,'visit-replacement@test.invalid','Replacement renter'),
    (owner_id,'visit-owner@test.invalid','Sample landlord');
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (owner_id,'landlord',true);
  INSERT INTO public.buildings (id,landlord_id,name,address,area,building_type)
  VALUES (building_id,owner_id,'Visit Court','3 Sample Road','Example','apartment');
  INSERT INTO public.units (id,landlord_id,building_id,unit_number,unit_type,monthly_rent) VALUES
    (unit_id,owner_id,building_id,'A1','1br',20000),
    (second_unit,owner_id,building_id,'B1','1br',20000);
  INSERT INTO public.tenants (id,created_by,full_name,phone,user_id)
  VALUES (tenant_id,owner_id,'Sample renter','+254711555234',renter);
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,status,start_date,end_date,monthly_rent) VALUES
    (lease_id,unit_id,tenant_id,owner_id,'active',today-2,today+30,20000),
    (second_lease,second_unit,tenant_id,owner_id,'active',today-2,today+30,20000);

  SET LOCAL ROLE service_role;
  result := public.report_tenant_repair(renter,lease_id,gen_random_uuid(),'plumbing','Kitchen tap leak',
    'Water is leaking under the kitchen tap.',NULL,NULL,NULL);
  RESET ROLE;
  repair_id := (result->>'repair_id')::uuid;
  IF repair_id IS NULL THEN RAISE EXCEPTION 'Could not seed the repair via the renter intake RPC.'; END IF;
  INSERT INTO public.maintenance_requests (landlord_id,unit_id,tenant_id,title,description,category,scheduled_date)
  VALUES (owner_id,unit_id,tenant_id,'Older request','Existing unscoped repair','plumbing',today+5)
  RETURNING id INTO legacy_repair;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  original_visit := visit.visit_version;
  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_visit(renter,repair_id,lease_id,original_visit,'confirmed')->>'status' IS DISTINCT FROM 'changed'
    OR public.respond_to_repair_visit(renter,legacy_repair,lease_id,original_visit,'confirmed')->>'status' IS DISTINCT FROM 'not_eligible'
    OR public.respond_to_repair_visit(renter,repair_id,second_lease,original_visit,'confirmed')->>'status' IS DISTINCT FROM 'not_eligible'
    OR public.respond_to_repair_visit(replacement,repair_id,lease_id,original_visit,'confirmed')->>'status' IS DISTINCT FROM 'not_eligible'
    OR public.respond_to_repair_visit(owner_id,repair_id,lease_id,original_visit,'confirmed')->>'status' IS DISTINCT FROM 'not_eligible'
    OR public.respond_to_repair_visit(renter,repair_id,lease_id,original_visit,'skip')->>'status' IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'An unscheduled, foreign, legacy or invalid response reached the write path.'; END IF;
  result := public.update_landlord_repair(owner_id,repair_id,visit.status,visit.updated_at,'schedule',today+5,NULL);
  RESET ROLE;
  IF result->>'status' IS DISTINCT FROM 'updated' THEN RAISE EXCEPTION 'Could not schedule a day-only visit.'; END IF;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF visit.visit_version IS NOT DISTINCT FROM original_visit OR visit.visit_response IS NOT NULL
    OR visit.scheduled_date IS DISTINCT FROM today+5 OR visit.scheduled_time_slot IS NOT NULL
  THEN RAISE EXCEPTION 'The first schedule had the wrong version or response.'; END IF;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.maintenance_requests SET visit_response = 'confirmed', visit_responded_at = now()
    WHERE id = repair_id;
    RAISE EXCEPTION 'Owner can set a renter response directly.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.maintenance_requests SET visit_version = gen_random_uuid() WHERE id = repair_id;
    RAISE EXCEPTION 'Owner can set a visit version directly.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.maintenance_requests (landlord_id,unit_id,tenant_id,title,description,category,visit_response)
    VALUES (owner_id,unit_id,tenant_id,'Bad request','Forged confirmation','plumbing','confirmed');
    RAISE EXCEPTION 'Existing insert permissions allowed a forged response.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  result := public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed');
  IF result IS DISTINCT FROM jsonb_build_object('status','updated','unit_id',unit_id,'building_id',building_id)
    OR public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'unchanged'
  THEN RAISE EXCEPTION 'Confirmation results or their scope are wrong.'; END IF;
  RESET ROLE;
  original_visit := visit.visit_version;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  original_response_time := visit.visit_responded_at;
  IF visit.visit_response IS DISTINCT FROM 'confirmed' OR original_response_time IS NULL
    OR visit.visit_version IS DISTINCT FROM original_visit OR visit.scheduled_date IS DISTINCT FROM today+5
    OR (SELECT count(*) FROM public.notifications n WHERE n.entity_id = repair_id AND n.metadata->>'event' = response_event) <> 1
    OR NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.entity_id = repair_id AND n.metadata->>'event' = response_event
        AND n.metadata->>'response' = 'confirmed' AND n.user_id = owner_id AND n.user_role = 'landlord'
        AND n.type = 'maintenance_update' AND n.entity_type = 'maintenance'
        AND n.action_url = '/dashboard/landlord/maintenance/' || repair_id::text || '#repair-visit'
        AND n.in_app AND NOT n.email AND NOT n.sms AND n.read_at IS NULL
    )
  THEN RAISE EXCEPTION 'Confirmation must persist once and privately notify the correct owner.'; END IF;
  passed := passed + 1;

  SELECT id INTO owner_notice FROM public.notifications n
  WHERE n.entity_id = repair_id AND n.metadata->>'event' = response_event;
  PERFORM set_config('request.jwt.claim.sub', renter::text, true);
  SET LOCAL ROLE authenticated;
  IF EXISTS (SELECT 1 FROM public.notifications WHERE id = owner_notice)
  THEN RAISE EXCEPTION 'The renter can read the owner inbox.'; END IF;
  BEGIN
    INSERT INTO public.notifications (user_id,user_role,type,title,metadata)
    VALUES (renter,'customer','system','Forged visit change',jsonb_build_object('event',response_event));
    RAISE EXCEPTION 'A client forged the response event under a different type.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.notifications SET message = 'Forged information' WHERE id = owner_notice;
    RAISE EXCEPTION 'A client rewrote the contents of a response notice.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.notifications SET read_at = now() WHERE id = owner_notice;
  IF NOT FOUND THEN RAISE EXCEPTION 'The owner could not mark the notice as read.'; END IF;
  RESET ROLE;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,repair_id,visit.status,visit.updated_at,'acknowledge',NULL,NULL);
  RESET ROLE;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF result->>'status' IS DISTINCT FROM 'updated' OR visit.status IS DISTINCT FROM 'acknowledged'
    OR visit.visit_response IS DISTINCT FROM 'confirmed' OR visit.visit_version IS DISTINCT FROM original_visit
    OR visit.visit_responded_at IS DISTINCT FROM original_response_time
  THEN RAISE EXCEPTION 'Unrelated progress reset a live visit reply.'; END IF;

  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_visit(renter,repair_id,lease_id,original_visit,'change_requested')->>'status' IS DISTINCT FROM 'updated'
    OR public.respond_to_repair_visit(renter,repair_id,lease_id,original_visit,'change_requested')->>'status' IS DISTINCT FROM 'unchanged'
    OR public.respond_to_repair_visit(renter,repair_id,lease_id,original_visit,'confirmed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'Response change transition or idempotent retries are incorrect.'; END IF;
  RESET ROLE;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF visit.visit_response IS DISTINCT FROM 'change_requested' OR visit.visit_version IS DISTINCT FROM original_visit
    OR visit.visit_responded_at < original_response_time OR visit.scheduled_date IS DISTINCT FROM today+5
    OR (SELECT count(*) FROM public.notifications n WHERE n.entity_id = repair_id AND n.metadata->>'event' = response_event) <> 2
    OR NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.entity_id = repair_id AND n.user_id = owner_id
      AND n.metadata->>'event' = response_event AND n.metadata->>'response' = 'change_requested')
  THEN RAISE EXCEPTION 'Requesting another time changed the schedule or failed to notify the owner.'; END IF;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,repair_id,visit.status,visit.updated_at,'schedule',today+5,'afternoon');
  RESET ROLE;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF result->>'status' IS DISTINCT FROM 'updated' OR visit.visit_version IS NOT DISTINCT FROM original_visit
    OR visit.visit_response IS NOT NULL OR visit.visit_responded_at IS NOT NULL
  THEN RAISE EXCEPTION 'Changing just the visit window preserved a stale response.'; END IF;
  SET LOCAL ROLE service_role;
  IF public.respond_to_repair_visit(renter,repair_id,lease_id,original_visit,'confirmed')->>'status' IS DISTINCT FROM 'changed'
    OR public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'updated'
  THEN RAISE EXCEPTION 'The same-day changed window sent from a stale screen accepted the wrong response.'; END IF;
  RESET ROLE;
  original_visit := visit.visit_version;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,repair_id,visit.status,visit.updated_at,'schedule',today+5,'afternoon');
  RESET ROLE;
  IF result->>'status' IS DISTINCT FROM 'unchanged'
    OR NOT EXISTS (SELECT 1 FROM public.maintenance_requests WHERE id = repair_id
      AND visit_version = original_visit AND visit_response = 'confirmed')
  THEN RAISE EXCEPTION 'A no-op schedule invalidated a confirmed visit.'; END IF;
  passed := passed + 1;

  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,repair_id,visit.status,visit.updated_at,'clear_schedule',NULL,NULL);
  RESET ROLE;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF result->>'status' IS DISTINCT FROM 'updated' OR visit.visit_version IS NOT DISTINCT FROM original_visit
    OR visit.visit_response IS NOT NULL OR visit.scheduled_date IS NOT NULL
  THEN RAISE EXCEPTION 'Clearing the appointment retained a stale response.'; END IF;
  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,repair_id,visit.status,visit.updated_at,'schedule',today+5,'afternoon');
  RESET ROLE;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF result->>'status' IS DISTINCT FROM 'updated' OR visit.visit_version IS NOT DISTINCT FROM original_visit
    OR visit.visit_response IS NOT NULL
    OR public.respond_to_repair_visit(renter,repair_id,lease_id,original_visit,'confirmed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'Recreating a previously cleared identical visit accepted the old version.'; END IF;

  original_visit := visit.visit_version;
  IF public.respond_to_repair_visit(renter,repair_id,lease_id,original_visit,'confirmed')->>'status' IS DISTINCT FROM 'updated'
  THEN RAISE EXCEPTION 'Could not seed the terminal-status test.'; END IF;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,repair_id,visit.status,visit.updated_at,'complete',NULL,NULL);
  RESET ROLE;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF result->>'status' IS DISTINCT FROM 'updated' OR visit.status IS DISTINCT FROM 'completed'
    OR visit.visit_version IS NOT DISTINCT FROM original_visit OR visit.visit_response IS NOT NULL
    OR public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'change_requested')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'Completed repairs still accept or show a visit response.'; END IF;
  SET LOCAL ROLE service_role;
  result := public.update_landlord_repair(owner_id,repair_id,visit.status,visit.updated_at,'reopen',NULL,NULL);
  RESET ROLE;
  IF result->>'status' IS DISTINCT FROM 'updated' OR EXISTS (
    SELECT 1 FROM public.maintenance_requests WHERE id = repair_id
      AND (visit_version = original_visit OR visit_response IS NOT NULL OR scheduled_date IS NOT NULL)
  ) THEN RAISE EXCEPTION 'Reopening restored an obsolete visit response.'; END IF;
  passed := passed + 1;

  UPDATE public.maintenance_requests SET scheduled_date = today-1 WHERE id = repair_id RETURNING * INTO visit;
  IF public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'Past visit accepted a reply.'; END IF;
  UPDATE public.maintenance_requests SET scheduled_date = 'infinity' WHERE id = repair_id RETURNING * INTO visit;
  IF public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'Nonfinite date accepted a reply.'; END IF;
  UPDATE public.maintenance_requests SET scheduled_date = today+31 WHERE id = repair_id RETURNING * INTO visit;
  IF public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'Visit after move-out accepted a reply.'; END IF;
  UPDATE public.maintenance_requests SET scheduled_date = today WHERE id = repair_id RETURNING * INTO visit;
  UPDATE public.user_roles SET is_active = false WHERE user_id = owner_id AND role = 'landlord';
  IF public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'An inactive landlord received visit responses.'; END IF;
  UPDATE public.user_roles SET is_active = true WHERE user_id = owner_id AND role = 'landlord';
  UPDATE public.leases SET end_date = today-1 WHERE id = lease_id;
  IF public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'An ended reporting lease accepted a reply through another active lease.'; END IF;
  UPDATE public.leases SET end_date = today+30 WHERE id = lease_id;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'updated'
  THEN RAISE EXCEPTION 'A same-day live visit could not be confirmed.'; END IF;
  passed := passed + 1;

  original_visit := visit.visit_version;
  UPDATE public.leases SET monthly_rent = 21000, start_date = today-3 WHERE id = lease_id;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF visit.visit_version IS DISTINCT FROM original_visit OR visit.visit_response IS DISTINCT FROM 'confirmed'
  THEN RAISE EXCEPTION 'An unrelated lease edit invalidated a valid reply.'; END IF;
  UPDATE public.maintenance_requests SET scheduled_date = today+5 WHERE id = repair_id RETURNING * INTO visit;
  IF public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'updated'
  THEN RAISE EXCEPTION 'Could not confirm a future visit.'; END IF;
  original_visit := visit.visit_version;
  UPDATE public.leases SET end_date = today+3 WHERE id = lease_id;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF visit.visit_version IS NOT DISTINCT FROM original_visit OR visit.visit_response IS NOT NULL
    OR public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'Shortening an active lease left a now-ineligible confirmation.'; END IF;
  UPDATE public.leases SET end_date = today+30 WHERE id = lease_id;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'updated'
  THEN RAISE EXCEPTION 'The new lease range did not allow a fresh confirmation.'; END IF;
  original_visit := visit.visit_version;
  UPDATE public.leases SET status = 'terminated' WHERE id = lease_id;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF visit.visit_version IS NOT DISTINCT FROM original_visit OR visit.visit_response IS NOT NULL
    OR public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'Terminating the lease retained or accepted a confirmation.'; END IF;
  UPDATE public.leases SET status = 'active' WHERE id = lease_id;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'updated'
  THEN RAISE EXCEPTION 'The restored lease did not allow a fresh confirmation.'; END IF;
  passed := passed + 1;

  original_visit := visit.visit_version;
  UPDATE public.tenants SET status = 'blacklisted' WHERE id = tenant_id;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF visit.visit_version IS NOT DISTINCT FROM original_visit OR visit.visit_response IS NOT NULL
    OR public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'A blacklisted tenant retained or could set a visit response.'; END IF;
  UPDATE public.tenants SET status = 'active' WHERE id = tenant_id;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF public.respond_to_repair_visit(renter,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'updated'
  THEN RAISE EXCEPTION 'Restoring the renter did not allow a fresh confirmation.'; END IF;
  passed := passed + 1;

  original_visit := visit.visit_version;
  SET LOCAL ROLE service_role;
  IF public.unlink_tenant_account(owner_id,tenant_id)->>'status' IS DISTINCT FROM 'unlinked'
  THEN RAISE EXCEPTION 'Could not unlink the renter via the actual owner RPC.'; END IF;
  RESET ROLE;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF visit.visit_version IS NOT DISTINCT FROM original_visit OR visit.visit_response IS NOT NULL
    OR visit.visit_responded_at IS NOT NULL
    OR public.respond_to_repair_visit(renter,repair_id,lease_id,original_visit,'confirmed')->>'status' IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'Unlinking retained a previous renter response.'; END IF;
  original_visit := visit.visit_version;
  SET LOCAL ROLE service_role;
  invite_code := public.issue_tenant_account_invite(owner_id,tenant_id,'visit-replacement@test.invalid')->>'code';
  IF public.claim_tenant_account(replacement,invite_code)->>'status' IS DISTINCT FROM 'linked'
  THEN RAISE EXCEPTION 'Could not claim the rental through the verification flow.'; END IF;
  RESET ROLE;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF visit.visit_version IS NOT DISTINCT FROM original_visit OR visit.visit_response IS NOT NULL
    OR public.respond_to_repair_visit(replacement,repair_id,lease_id,original_visit,'confirmed')->>'status' IS DISTINCT FROM 'changed'
    OR public.respond_to_repair_visit(replacement,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'updated'
  THEN RAISE EXCEPTION 'Replacement account inherited a response or could not send its own.'; END IF;
  passed := passed + 1;

  result := public.report_tenant_repair(replacement,second_lease,gen_random_uuid(),'plumbing','Second home leak',
    'Water is collecting underneath another sink.',NULL,NULL,NULL);
  second_repair := (result->>'repair_id')::uuid;
  UPDATE public.maintenance_requests SET scheduled_date = today+4 WHERE id = second_repair
  RETURNING visit_version INTO original_visit;
  IF public.respond_to_repair_visit(replacement,second_repair,second_lease,original_visit,'confirmed')->>'status' IS DISTINCT FROM 'updated'
  THEN RAISE EXCEPTION 'Could not confirm the visit on a separate linked home.'; END IF;
  DELETE FROM public.leases WHERE id = second_lease;
  IF NOT EXISTS (SELECT 1 FROM public.maintenance_requests WHERE id = second_repair
      AND visit_version <> original_visit AND visit_response IS NULL AND visit_responded_at IS NULL)
    OR public.respond_to_repair_visit(replacement,second_repair,second_lease,original_visit,'confirmed')->>'status' IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'Deleting a lease retained a confirmation on its surviving repair.'; END IF;
  passed := passed + 1;

  original_visit := visit.visit_version;
  SET LOCAL ROLE service_role;
  PERFORM public.erase_account(replacement,'Repair visit response regression');
  RESET ROLE;
  SELECT * INTO visit FROM public.maintenance_requests WHERE id = repair_id;
  IF NOT FOUND OR visit.visit_version IS NOT DISTINCT FROM original_visit
    OR visit.visit_response IS NOT NULL OR visit.visit_responded_at IS NOT NULL
    OR public.respond_to_repair_visit(replacement,repair_id,lease_id,visit.visit_version,'confirmed')->>'status' IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'Erasure retained a renter response or removed the repair itself.'; END IF;
  passed := passed + 1;

  RAISE EXCEPTION 'REPAIR_VISIT_RESPONSES_RESULT pass=% fail=0', passed;
END;
$visit_tests$;
