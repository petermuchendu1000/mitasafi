DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  stranger_id uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  first_id uuid;
  second_id uuid;
  ending date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date - 3;
  result jsonb;
  draft text;
  count_events int;
BEGIN
  IF has_function_privilege('authenticated','public.notify_lease_move_out_progress()','EXECUTE')
    OR has_function_privilege('service_role','public.notify_lease_move_out_progress()','EXECUTE') THEN
    RAISE EXCEPTION 'Notice creation must follow a valid statement transition';
  END IF;
  INSERT INTO auth.users(id,email) VALUES (owner_id,'move-out-notice-owner@test.invalid'),
    (renter_id,'move-out-notice-renter@test.invalid'),(stranger_id,'move-out-notice-stranger@test.invalid');
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (owner_id,renter_id,stranger_id);
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true);
  INSERT INTO public.tenants(id,created_by,user_id,full_name,phone)
    VALUES (tenant_id,owner_id,renter_id,'Move-out notice renter','+12025550128');
  INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency)
    VALUES (lease_id,owner_id,'Notice unit','1br',29000,'KES');
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,deposit_amount,deposit_status)
    VALUES (lease_id,lease_id,tenant_id,owner_id,ending-180,ending,29000,'expired',23000,'held');

  SET LOCAL ROLE service_role;
  draft := public.get_lease_move_out_settlements(owner_id,'landlord',lease_id)#>>'{rows,0,draft_scope}';
  result := public.publish_lease_move_out_settlement(owner_id,lease_id,23000,'[]',draft,'Sensitive owner observation');
  first_id := (result->>'id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'proposed' THEN RAISE EXCEPTION 'Could not publish: %',result; END IF;
  result := public.publish_lease_move_out_settlement(owner_id,lease_id,23000,'[]',draft,'Sensitive owner observation');
  IF result->>'outcome' IS DISTINCT FROM 'duplicate' THEN RAISE EXCEPTION 'Retry failed: %',result; END IF;
  result := public.decide_lease_move_out_settlement(stranger_id,first_id,'accept');
  IF result->>'outcome' IS DISTINCT FROM 'unavailable' THEN RAISE EXCEPTION 'Foreign response accepted: %',result; END IF;
  result := public.decide_lease_move_out_settlement(renter_id,first_id,'request_changes','Sensitive tenant observation');
  IF result->>'outcome' IS DISTINCT FROM 'changes_requested' THEN RAISE EXCEPTION 'Request failed: %',result; END IF;
  result := public.decide_lease_move_out_settlement(renter_id,first_id,'request_changes','Sensitive tenant observation');
  IF result->>'outcome' IS DISTINCT FROM 'changes_requested' THEN RAISE EXCEPTION 'Retry response failed: %',result; END IF;
  result := public.publish_lease_move_out_settlement(owner_id,lease_id,23000,'[]',draft,'Revised observation',first_id);
  second_id := (result->>'id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'proposed' THEN RAISE EXCEPTION 'Revision failed: %',result; END IF;
  result := public.decide_lease_move_out_settlement(renter_id,second_id,'accept');
  IF result->>'outcome' IS DISTINCT FROM 'agreed' THEN RAISE EXCEPTION 'Accept failed: %',result; END IF;
  result := public.decide_lease_move_out_settlement(renter_id,second_id,'accept');
  IF result->>'outcome' IS DISTINCT FROM 'agreed' THEN RAISE EXCEPTION 'Retry accept failed: %',result; END IF;
  RESET ROLE;

  SELECT count(*) INTO count_events FROM public.notifications AS notice WHERE notice.entity_id = lease_id
  AND notice.metadata->>'event' LIKE 'move_out_statement_%';
  IF count_events <> 4 THEN RAISE EXCEPTION 'Expected four in-app events, got %',count_events; END IF;
  IF (SELECT count(*) FROM public.notifications AS notice WHERE notice.entity_id = lease_id AND notice.user_id = renter_id
    AND notice.user_role = 'customer' AND notice.action_url = '/dashboard/rent/deposits/move-out?lease=' || lease_id::text
    AND notice.metadata->>'event' = 'move_out_statement_shared') <> 2
    OR (SELECT count(*) FROM public.notifications AS notice WHERE notice.entity_id = lease_id AND notice.user_id = owner_id
      AND notice.user_role = 'landlord' AND notice.action_url = '/dashboard/landlord/rent/deposits/move-out?lease=' || lease_id::text
      AND notice.metadata->>'event' IN ('move_out_statement_changes_requested','move_out_statement_agreed')) <> 2
    OR EXISTS (SELECT 1 FROM public.notifications AS notice WHERE notice.entity_id = lease_id
      AND notice.metadata->>'event' LIKE 'move_out_statement_%'
      AND (notice.in_app IS DISTINCT FROM true OR notice.email IS DISTINCT FROM false OR notice.sms IS DISTINCT FROM false
        OR concat(notice.title,notice.message,notice.metadata::text) ILIKE '%observation%')) THEN
    RAISE EXCEPTION 'A notice exposed private details, used the wrong channel or reached the wrong account';
  END IF;
  RAISE EXCEPTION 'LEASE_MOVE_OUT_NOTIFICATIONS_RESULT pass=3 fail=0';
END;
$test$;
