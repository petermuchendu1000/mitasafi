DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  replacement_id uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  building_id uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  current_month constant date := date_trunc('month',statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  next_month constant date := (current_month + interval '1 month')::date;
  schedule_id uuid;
  internet_id uuid;
  invoice_id uuid;
  result jsonb;
  checked integer := 0;
BEGIN
  IF has_function_privilege('authenticated','public.save_utility_fixed_schedule(uuid,uuid,text,numeric,integer)','EXECUTE')
    OR has_function_privilege('anon','public.issue_due_utility_invoices(integer)','EXECUTE')
    OR has_table_privilege('service_role','public.utility_fixed_schedules','SELECT,INSERT,UPDATE,DELETE')
    OR NOT has_function_privilege('service_role','public.issue_due_utility_invoices(integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Schedule data is available outside the server contract';
  END IF;
  checked := checked + 1;

  INSERT INTO auth.users(id,email) VALUES (owner_id,'utility-schedule-owner@test.invalid'),
    (other_owner_id,'utility-schedule-other@test.invalid'),(renter_id,'utility-schedule-renter@test.invalid'),
    (replacement_id,'utility-schedule-replacement@test.invalid');
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (owner_id,other_owner_id,renter_id,replacement_id);
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true),(other_owner_id,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone)
    VALUES (tenant_id,owner_id,renter_id,'Schedule renter','+12025550150');
  INSERT INTO public.buildings(id,landlord_id,name,building_type,address,area)
    VALUES (building_id,owner_id,'Garden Court','apartment','Sample address','Sample area');
  INSERT INTO public.units(id,building_id,landlord_id,unit_number,unit_type,monthly_rent,currency)
    VALUES (unit_id,building_id,owner_id,'B2','1br',17000,'KES');
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
    VALUES (lease_id,unit_id,tenant_id,owner_id,current_month-30,17000,'active');

  SET LOCAL ROLE service_role;
  IF public.save_utility_fixed_schedule(other_owner_id,lease_id,'garbage',140.50,15)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.save_utility_fixed_schedule(owner_id,lease_id,'heating',140,15)->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.save_utility_fixed_schedule(owner_id,lease_id,'garbage',140,29)->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.save_utility_fixed_schedule(owner_id,lease_id,'garbage',140.005,15)->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.save_utility_fixed_schedule(owner_id,lease_id,'garbage',10000001,15)->>'outcome' IS DISTINCT FROM 'invalid' THEN
    RAISE EXCEPTION 'Invalid or unrelated fixed utility schedule accepted';
  END IF;
  checked := checked + 1;

  result := public.save_utility_fixed_schedule(owner_id,lease_id,'garbage',140.50,15);
  schedule_id := (result->>'id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'saved' OR schedule_id IS NULL THEN
    RAISE EXCEPTION 'Could not save first schedule: %',result;
  END IF;
  result := public.get_utility_fixed_schedules(owner_id,lease_id);
  IF result->>'count' IS DISTINCT FROM '1'
    OR public.get_utility_fixed_schedules(owner_id,lease_id,25)->'schedules' IS DISTINCT FROM '[]'::jsonb
    OR public.get_utility_fixed_schedules(owner_id,lease_id,25)->>'count' IS DISTINCT FROM '1'
    OR result#>>'{schedules,0,starts_on}' IS DISTINCT FROM next_month::text
    OR result#>>'{schedules,0,current_occupancy}' IS DISTINCT FROM 'true'
    OR result#>>'{eligible_leases,0,id}' IS DISTINCT FROM lease_id::text
    OR public.get_utility_fixed_schedules(other_owner_id,lease_id)->'schedules' IS DISTINCT FROM '[]'::jsonb
    OR public.stop_utility_fixed_schedule(other_owner_id,schedule_id)->>'outcome' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'Schedule start date, lease scope or owner boundary incorrect: %',result;
  END IF;
  result := public.issue_due_utility_invoices(10);
  IF result->>'issued' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'Future-month schedule billed now: %',result; END IF;
  checked := checked + 1;

  RESET ROLE;
  -- Move the approved start date in the fixture to exercise the first live billing cycle.
  UPDATE public.utility_fixed_schedules SET starts_on = current_month WHERE id = schedule_id;
  SET LOCAL ROLE service_role;
  result := public.save_utility_fixed_schedule(owner_id,lease_id,'garbage',140.50,15);
  IF result->>'id' IS DISTINCT FROM schedule_id::text THEN RAISE EXCEPTION 'Retry created a new schedule: %',result; END IF;
  result := public.issue_due_utility_invoices(10);
  IF result->>'issued' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'Worker did not create one invoice: %',result; END IF;
  result := public.get_utility_invoices(renter_id,'tenant');
  invoice_id := (result#>>'{rows,0,id}')::uuid;
  IF result->>'count' IS DISTINCT FROM '1' OR invoice_id IS NULL
    OR (result#>>'{rows,0,amount}')::numeric IS DISTINCT FROM 140.50
    OR result#>>'{rows,0,due_on}' IS DISTINCT FROM (current_month + 14)::text THEN
    RAISE EXCEPTION 'Worker charge did not preserve the approved amount and due day: %',result;
  END IF;
  result := public.issue_due_utility_invoices(10);
  IF result->>'issued' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'Second worker duplicated billing: %',result; END IF;
  checked := checked + 1;

  result := public.save_utility_fixed_schedule(owner_id,lease_id,'garbage',160,20);
  IF result->>'id' IS DISTINCT FROM schedule_id::text THEN RAISE EXCEPTION 'Could not amend schedule: %',result; END IF;
  result := public.get_utility_fixed_schedules(owner_id,lease_id);
  IF result#>>'{schedules,0,starts_on}' IS DISTINCT FROM next_month::text THEN RAISE EXCEPTION 'New terms took effect too early'; END IF;
  result := public.get_utility_invoices(renter_id,'tenant');
  IF (result#>>'{rows,0,amount}')::numeric IS DISTINCT FROM 140.50 THEN RAISE EXCEPTION 'Past invoice was overwritten'; END IF;
  result := public.void_utility_invoice(owner_id,invoice_id);
  IF result->>'outcome' IS DISTINCT FROM 'void' THEN RAISE EXCEPTION 'Could not cancel the open invoice: %',result; END IF;
  RESET ROLE;
  UPDATE public.utility_fixed_schedules SET starts_on = current_month WHERE id = schedule_id;
  SET LOCAL ROLE service_role;
  result := public.issue_due_utility_invoices(10);
  IF result->>'issued' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'Worker reissued an intentionally cancelled invoice: %',result; END IF;
  checked := checked + 1;

  result := public.save_utility_fixed_schedule(owner_id,lease_id,'internet',300,28);
  internet_id := (result->>'id')::uuid;
  IF internet_id IS NULL THEN RAISE EXCEPTION 'Second category could not be activated: %',result; END IF;
  RESET ROLE;
  UPDATE public.utility_fixed_schedules SET starts_on = current_month WHERE id = internet_id;
  UPDATE public.tenants AS linked_tenant SET user_id = replacement_id WHERE linked_tenant.id = tenant_id;
  SET LOCAL ROLE service_role;
  result := public.issue_due_utility_invoices(10);
  IF result->>'issued' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'Previous occupancy schedule charged the new renter: %',result; END IF;
  result := public.get_utility_fixed_schedules(owner_id,lease_id);
  IF NOT (result->'schedules' @> jsonb_build_array(jsonb_build_object('id',internet_id,'current_occupancy',false))) THEN
    RAISE EXCEPTION 'Paused occupancy is missing from the schedule list: %',result;
  END IF;
  result := public.stop_utility_fixed_schedule(owner_id,internet_id);
  IF result->>'outcome' IS DISTINCT FROM 'stopped' THEN RAISE EXCEPTION 'Owner could not stop schedule: %',result; END IF;
  RESET ROLE;
  UPDATE public.tenants AS linked_tenant SET user_id = renter_id WHERE linked_tenant.id = tenant_id;
  SET LOCAL ROLE service_role;
  result := public.issue_due_utility_invoices(10);
  IF result->>'issued' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'Stopped schedule restarted automatically: %',result; END IF;
  RESET ROLE;
  checked := checked + 1;

  RAISE EXCEPTION 'UTILITY_FIXED_SCHEDULES_RESULT pass=% fail=0',checked;
END;
$test$;
