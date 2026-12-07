DO $test$
DECLARE
  landlord uuid := gen_random_uuid();
  other_landlord uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  other_actor uuid := gen_random_uuid();
  tenant uuid := gen_random_uuid();
  other_tenant uuid := gen_random_uuid();
  lease uuid := gen_random_uuid();
  future_lease uuid := gen_random_uuid();
  draft_lease uuid := gen_random_uuid();
  old_lease uuid := gen_random_uuid();
  new_lease uuid := gen_random_uuid();
  second_new_lease uuid := gen_random_uuid();
  collectible_unit uuid := gen_random_uuid();
  foreign_lease uuid := gen_random_uuid();
  replacement_lease uuid := gen_random_uuid();
  foreign_unit uuid := gen_random_uuid();
  channel uuid := gen_random_uuid();
  charge uuid := gen_random_uuid();
  today constant date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  month_start constant date := date_trunc('month', today::timestamp)::date;
  prior_month constant date := (month_start - interval '1 month')::date;
  next_month constant date := (month_start + interval '1 month')::date;
  yr constant integer := EXTRACT(YEAR FROM today);
  mo constant integer := EXTRACT(MONTH FROM today);
  verdict jsonb;
  bill uuid;
  bill_attempt uuid;
  bill_reference text;
  passes integer := 0;
BEGIN
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  INSERT INTO auth.users (id,email) VALUES
    (landlord,'bill-owner@test.invalid'),(other_landlord,'bill-owner-other@test.invalid'),
    (actor,'bill-tenant@test.invalid'),(other_actor,'bill-tenant-other@test.invalid');
  INSERT INTO public.profiles (id,email) VALUES
    (landlord,'bill-owner@test.invalid'),(other_landlord,'bill-owner-other@test.invalid'),
    (actor,'bill-tenant@test.invalid'),(other_actor,'bill-tenant-other@test.invalid');
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES
    (landlord,'landlord',true),(other_landlord,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone) VALUES
    (tenant,landlord,actor,'Billing test tenant','+12025550160'),
    (other_tenant,other_landlord,other_actor,'Other billing test tenant','+12025550161');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency) VALUES
    (collectible_unit,landlord,'A1','1br',20000.25,'KES'),
    (lease,landlord,'A2','1br',10000,'KES'),
    (foreign_unit,other_landlord,'B1','1br',1000,'KES'),
    (future_lease,landlord,'C1','1br',2000,'KES'),
    (draft_lease,landlord,'C2','1br',2000,'KES'),
    (old_lease,landlord,'C3','1br',3000,'KES'),
    (new_lease,landlord,'C4','1br',3000,'USD'),
    (second_new_lease,landlord,'C5','1br',4500,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,rent_due_day,grace_period_days,status) VALUES
    (lease,collectible_unit,tenant,landlord,today-60,NULL,20000.25,5,3,'active'),
    (future_lease,future_lease,tenant,landlord,today+1,NULL,2000,1,0,'active'),
    (draft_lease,draft_lease,tenant,landlord,today-60,NULL,2000,1,0,'draft'),
    (old_lease,old_lease,tenant,landlord,today-120,prior_month,3000,5,0,'expired'),
    (foreign_lease,foreign_unit,other_tenant,other_landlord,today-60,NULL,1000,5,0,'active');
  INSERT INTO public.landlord_palpluss_channels (landlord_id,channel_id,enabled,verified_at)
  VALUES (landlord,channel,true,statement_timestamp() - interval '1 second');
  INSERT INTO public.payments (lease_id,amount,payment_type,payment_date,payment_method,period_year,period_month,status)
  VALUES (lease,5000,'rent',today,'cash',yr,mo,'confirmed'),
    (lease,1000,'water',today,'cash',yr,mo,'confirmed'),
    (lease,600,'rent',today,'cash',yr,mo,'pending'),
    (lease,9000,'rent',today+1,'cash',yr,mo,'confirmed'),
    (lease,1100,'rent',today,'cash',EXTRACT(YEAR FROM prior_month),EXTRACT(MONTH FROM prior_month),'confirmed');

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  BEGIN
    PERFORM public.activate_landlord_rent_billing(landlord,month_start);
    RAISE EXCEPTION 'Client role called landlord billing enrollment';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.activate_landlord_rent_billing(actor,month_start);
    RAISE EXCEPTION 'Tenant was able to enroll an account as landlord';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.activate_landlord_rent_billing(landlord,prior_month);
    RAISE EXCEPTION 'An enrollment was backdated';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  verdict := public.activate_landlord_rent_billing(landlord,month_start);
  SELECT id INTO bill FROM public.rent_bills WHERE lease_id = lease AND period_start = month_start;
  IF bill IS NULL OR verdict->>'starts_on' IS DISTINCT FROM month_start::text
    OR (SELECT count(*) FROM public.rent_bills) <> 1
    OR public.activate_landlord_rent_billing(landlord,month_start) IS DISTINCT FROM verdict THEN
    RAISE EXCEPTION 'Owner enrollment generated false history, failed to issue, or was not idempotent: %', verdict;
  END IF;
  BEGIN
    PERFORM public.activate_landlord_rent_billing(landlord,next_month);
    RAISE EXCEPTION 'Enrollment start could be rewritten';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', landlord::text, true);
  BEGIN
    UPDATE public.rent_bills SET amount = 1 WHERE id = bill;
    RAISE EXCEPTION 'A signed-in account could mutate an issued bill';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF (SELECT count(*) FROM public.landlord_rent_billing) <> 1 THEN
    RAISE EXCEPTION 'Owner could not see their enrollment';
  END IF;
  RESET ROLE;
  passes := passes + 1;

  SET LOCAL ROLE service_role;
  verdict := public.activate_landlord_rent_billing(other_landlord,next_month);
  IF verdict->>'starts_on' IS DISTINCT FROM next_month::text
    OR public.issue_my_rent_bills(other_landlord,8)->>'issued' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'Future enrollment billed early or identified another landlord’s bill: %', verdict;
  END IF;
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', other_landlord::text, true);
  IF EXISTS (SELECT 1 FROM public.rent_bills) THEN
    RAISE EXCEPTION 'Another landlord can see the bill';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  IF NOT EXISTS (SELECT 1 FROM public.rent_bills AS rent WHERE rent.id = bill)
    OR EXISTS (SELECT 1 FROM public.landlord_rent_billing) THEN
    RAISE EXCEPTION 'Tenant cannot see their bill, or can see landlord policy';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', other_actor::text, true);
  IF EXISTS (SELECT 1 FROM public.rent_bills) THEN
    RAISE EXCEPTION 'Another tenant can see the bill';
  END IF;
  RESET ROLE;
  IF has_function_privilege('authenticated', 'public.issue_due_rent_bills(integer)', 'execute')
    OR has_function_privilege('anon', 'public.activate_landlord_rent_billing(uuid,date)', 'execute')
    OR has_function_privilege('authenticated', 'public.issue_my_rent_bills(uuid,integer)', 'execute')
    OR has_function_privilege('authenticated', 'public.get_tenant_rent_bill_checkout(uuid,uuid,integer,integer)', 'execute') THEN
    RAISE EXCEPTION 'Provider authority was granted to an untrusted role';
  END IF;
  passes := passes + 1;

  SET LOCAL ROLE service_role;
  verdict := public.get_tenant_rent_bill_checkout(actor, lease);
  IF verdict->>'outcome' IS DISTINCT FROM 'available' OR verdict->>'billing_enabled' IS DISTINCT FROM 'true'
    OR (verdict->>'bill_id')::uuid IS DISTINCT FROM bill OR (verdict->>'amount')::numeric IS DISTINCT FROM 15000.25
    OR jsonb_array_length(verdict->'bills') <> 1
    OR (verdict->'bills'->0->>'amount')::numeric IS DISTINCT FROM 20000.25
    OR (verdict->'bills'->0->>'paid')::numeric IS DISTINCT FROM 5000
    OR (verdict->'bills'->0->>'grace_ends_on')::date IS DISTINCT FROM month_start + 7
    OR public.get_tenant_rent_bill_checkout(other_actor, lease) IS DISTINCT FROM '{"outcome":"unavailable"}'::jsonb THEN
    RAISE EXCEPTION 'Bill scope, Nairobi month, precision, grace or confirmed allocations were wrong: %', verdict;
  END IF;
  verdict := public.get_tenant_rent_bill_checkout(other_actor, foreign_lease);
  IF verdict->>'billing_enabled' IS DISTINCT FROM 'false' OR verdict->>'billing_starts_on' IS DISTINCT FROM next_month::text
    OR jsonb_array_length(verdict->'bills') <> 0 THEN
    RAISE EXCEPTION 'Scheduled policy was either absent or considered active immediately: %', verdict;
  END IF;
  verdict := public.get_tenant_rent_bill_checkout(actor, lease, EXTRACT(YEAR FROM prior_month)::int, EXTRACT(MONTH FROM prior_month)::int);
  IF verdict->>'outcome' IS DISTINCT FROM 'unavailable' OR verdict->>'bill_id' IS NOT NULL THEN
    RAISE EXCEPTION 'An active billing portfolio could fabricate a historical bill: %', verdict;
  END IF;
  RESET ROLE;
  passes := passes + 1;

  UPDATE public.leases SET monthly_rent = 29000, rent_due_day = 15 WHERE id = lease;
  SET LOCAL ROLE service_role;
  verdict := public.get_tenant_rent_bill_checkout(actor, lease, yr, mo);
  IF (verdict->>'amount')::numeric IS DISTINCT FROM 15000.25
    OR (verdict->'bills'->0->>'due_on')::date IS DISTINCT FROM month_start + 4
    OR public.prepare_tenant_rent_payment(actor,lease,yr,mo,24000,'0712000001')->>'outcome' IS DISTINCT FROM 'price_changed' THEN
    RAISE EXCEPTION 'An edit retroactively changed an issued bill: %', verdict;
  END IF;
  verdict := public.prepare_tenant_rent_payment(actor,lease,yr,mo,15000.25,'0712000001');
  bill_attempt := (verdict->>'attempt_id')::uuid;
  bill_reference := verdict->>'merchant_reference';
  IF verdict->>'outcome' IS DISTINCT FROM 'created'
    OR public.prepare_tenant_rent_payment(actor,lease,yr,mo,15000.25,'0712000001')->>'outcome' IS DISTINCT FROM 'existing'
    OR public.bind_tenant_rent_payment(bill_attempt,charge,bill_reference,channel,15000.25,'KES')->>'outcome' IS DISTINCT FROM 'bound' THEN
    RAISE EXCEPTION 'Issued bill did not reserve exactly one payment: %', verdict;
  END IF;
  RESET ROLE;
  UPDATE public.units SET currency = 'USD' WHERE id = collectible_unit;
  SET LOCAL ROLE service_role;
  IF public.apply_tenant_rent_payment(charge,bill_reference,'SUCCESS',15000.25,'KES','BILL000001',statement_timestamp(),channel)->>'outcome' IS DISTINCT FROM 'posted'
    OR public.apply_tenant_rent_payment(charge,bill_reference,'SUCCESS',15000.25,'KES','BILL000001',statement_timestamp(),channel)->>'outcome' IS DISTINCT FROM 'already_paid' THEN
    RAISE EXCEPTION 'Issued bill could not settle one verified Palpluss payment: %', verdict;
  END IF;
  verdict := public.get_tenant_rent_bill_checkout(actor,lease,yr,mo);
  IF verdict->>'outcome' IS DISTINCT FROM 'already_paid'
    OR (verdict->'bills'->0->>'balance')::numeric IS DISTINCT FROM 0
    OR (verdict->'bills'->0->>'paid')::numeric IS DISTINCT FROM 20000.25 THEN
    RAISE EXCEPTION 'The verified receipt did not close the issued balance: %', verdict;
  END IF;
  RESET ROLE;
  passes := passes + 1;

  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,rent_due_day,status) VALUES
    (new_lease,new_lease,tenant,landlord,today,3000,1,'active'),
    (second_new_lease,second_new_lease,tenant,landlord,today,4500,1,'active');
  SET LOCAL ROLE service_role;
  verdict := public.issue_my_rent_bills(landlord,1);
  IF verdict->>'issued' IS DISTINCT FROM '1' OR verdict->>'remaining' IS DISTINCT FROM 'true'
    OR (SELECT count(*) FROM public.rent_bills) <> 2 THEN
    RAISE EXCEPTION 'Tenant-scoped bounded scheduler lost work or crossed scope: %', verdict;
  END IF;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  verdict := public.issue_due_rent_bills(200);
  IF verdict->>'issued' IS DISTINCT FROM '1' OR verdict->>'remaining' IS DISTINCT FROM 'false'
    OR public.issue_due_rent_bills(200)->>'issued' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'Service scheduler failed to drain its backlog once: %', verdict;
  END IF;
  verdict := public.get_tenant_rent_bill_checkout(actor,new_lease);
  IF verdict->>'outcome' IS DISTINCT FROM 'unavailable'
    OR verdict->'bills'->0->>'currency' IS DISTINCT FROM 'USD'
    OR (verdict->'bills'->0->>'due_on')::date IS DISTINCT FROM today THEN
    RAISE EXCEPTION 'Currency separation or move-in date was lost: %', verdict;
  END IF;
  RESET ROLE;
  passes := passes + 1;

  UPDATE public.leases SET status = 'terminated',end_date = today,terminated_at = statement_timestamp()
  WHERE id = second_new_lease;
  SET LOCAL ROLE service_role;
  verdict := public.get_tenant_rent_bill_checkout(actor,second_new_lease);
  IF verdict->>'outcome' IS DISTINCT FROM 'available' OR (verdict->>'amount')::numeric IS DISTINCT FROM 4500
    OR public.prepare_tenant_rent_payment(actor,second_new_lease,EXTRACT(YEAR FROM next_month)::int,
      EXTRACT(MONTH FROM next_month)::int,4500,'0712000001')->>'outcome' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'Ending a lease lost the open bill or opened a future charge: %', verdict;
  END IF;
  RESET ROLE;
  BEGIN
    UPDATE public.leases SET unit_id = collectible_unit WHERE id = second_new_lease;
    RAISE EXCEPTION 'An issued bill could be transferred to a different unit';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  passes := passes + 1;

  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
  VALUES (replacement_lease,second_new_lease,tenant,landlord,today,5000,'active');
  SET LOCAL ROLE service_role;
  verdict := public.get_tenant_rent_bill_checkout(actor,replacement_lease);
  IF jsonb_array_length(verdict->'bills') IS DISTINCT FROM 0
    OR public.get_tenant_rent_bill_checkout(actor,second_new_lease)->>'outcome' IS DISTINCT FROM 'available' THEN
    RAISE EXCEPTION 'A mid-month renewal double-billed the same tenancy or hid its original bill: %', verdict;
  END IF;
  RESET ROLE;
  UPDATE public.leases SET end_date = prior_month WHERE id = second_new_lease;
  SET LOCAL ROLE service_role;
  verdict := public.get_tenant_rent_bill_checkout(actor,second_new_lease);
  IF verdict->>'outcome' IS DISTINCT FROM 'unavailable'
    OR verdict->>'unavailable_reason' IS DISTINCT FROM 'lease_dates_changed'
    OR (verdict->'bills'->0->>'amount')::numeric IS DISTINCT FROM 4500 THEN
    RAISE EXCEPTION 'An inconsistent end date removed evidence or permitted a charge: %', verdict;
  END IF;
  RESET ROLE;
  passes := passes + 1;

  -- Simulate a qualifying lease and enrollment already in force before this
  -- isolated test ran. A scheduler missed the prior cycle and must recover it.
  UPDATE public.landlord_rent_billing SET starts_on = prior_month,
    activated_at = prior_month::timestamp AT TIME ZONE 'Africa/Nairobi'
  WHERE landlord_id = landlord;
  ALTER TABLE public.leases DISABLE TRIGGER leases_preserve_issued_rent_bills;
  UPDATE public.leases SET status = 'active',end_date = NULL,
    start_date = prior_month - 25, rent_billing_active_from = prior_month
  WHERE id = old_lease;
  ALTER TABLE public.leases ENABLE TRIGGER leases_preserve_issued_rent_bills;
  SET LOCAL ROLE service_role;
  verdict := public.issue_due_rent_bills(200);
  IF verdict->>'issued' IS DISTINCT FROM '2' OR verdict->>'remaining' IS DISTINCT FROM 'false'
    OR public.issue_due_rent_bills(200)->>'issued' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'A missed cycle could not catch up exactly once: %', verdict;
  END IF;
  verdict := public.get_tenant_rent_bill_checkout(actor,old_lease,
    EXTRACT(YEAR FROM prior_month)::int,EXTRACT(MONTH FROM prior_month)::int);
  IF verdict->>'outcome' IS DISTINCT FROM 'available' OR (verdict->>'amount')::numeric IS DISTINCT FROM 3000
    OR (verdict->>'period_month')::int IS DISTINCT FROM EXTRACT(MONTH FROM prior_month)::int
    OR jsonb_array_length(verdict->'bills') IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'Selecting an issued older bill did not return that exact balance: %', verdict;
  END IF;
  verdict := public.prepare_tenant_rent_payment(actor,old_lease,yr,mo,3000,'0712000001');
  bill_attempt := (verdict->>'attempt_id')::uuid;
  IF verdict->>'outcome' IS DISTINCT FROM 'created' OR bill_attempt IS NULL
    OR (public.prepare_tenant_rent_payment(actor,old_lease,EXTRACT(YEAR FROM prior_month)::int,
      EXTRACT(MONTH FROM prior_month)::int,3000,'0712000001')->>'attempt_id')::uuid IS DISTINCT FROM bill_attempt THEN
    RAISE EXCEPTION 'A different month started a second payment on the same lease: %', verdict;
  END IF;
  RESET ROLE;
  passes := passes + 1;

  -- Lease statements keep their original receipt and bill evidence through
  -- the app's existing in-place account erasure.
  BEGIN
    DELETE FROM public.leases WHERE id = lease;
    RAISE EXCEPTION 'Removing a lease destroyed its billing history';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  PERFORM public.erase_account(actor,'Recurring billing test');
  IF NOT EXISTS (SELECT 1 FROM public.rent_bills WHERE id = bill)
    OR NOT EXISTS (SELECT 1 FROM public.payments WHERE lease_id = lease AND mpesa_receipt = 'BILL000001') THEN
    RAISE EXCEPTION 'Account erasure removed immutable bill or counterparty records';
  END IF;
  SET LOCAL ROLE service_role;
  IF public.get_tenant_rent_bill_checkout(actor,lease) IS DISTINCT FROM '{"outcome":"unavailable"}'::jsonb THEN
    RAISE EXCEPTION 'Erased actor could still open its old checkout';
  END IF;
  RESET ROLE;
  passes := passes + 1;

  RAISE EXCEPTION 'RECURRING_RENT_BILLS_RESULT pass=% fail=0',passes;
END;
$test$;
