DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  other_renter uuid := gen_random_uuid();
  tenant_fixture uuid := gen_random_uuid();
  unit_fixture uuid := gen_random_uuid();
  lease_fixture uuid := gen_random_uuid();
  channel uuid := gen_random_uuid();
  bill uuid;
  older_bill uuid := gen_random_uuid();
  plan uuid;
  stale_plan uuid;
  revision_plan uuid;
  pending_tx uuid := gen_random_uuid();
  pending_ref text;
  source_tx uuid := gen_random_uuid();
  source_ref text;
  observed_at constant timestamptz := statement_timestamp();
  today constant date := (observed_at AT TIME ZONE 'Africa/Nairobi')::date;
  current_month constant date := date_trunc('month',today::timestamp)::date;
  previous_month constant date := (current_month - interval '1 month')::date;
  yr constant integer := EXTRACT(YEAR FROM today);
  mn constant integer := EXTRACT(MONTH FROM today);
  terms jsonb := jsonb_build_array(jsonb_build_object('due_on',today,'amount','3000.05'),
    jsonb_build_object('due_on',today+10,'amount',2999.98),jsonb_build_object('due_on',today+30,'amount',4000.22));
  revised jsonb;
  verdict jsonb;
  summary jsonb;
  passed integer := 0;
BEGIN
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  IF has_table_privilege('anon','public.rent_payment_plans','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated','public.rent_payment_plan_installments','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role','public.rent_payment_plans','INSERT,UPDATE,DELETE')
    OR has_function_privilege('authenticated','public.get_rent_payment_plans(uuid,text,uuid)','EXECUTE')
    OR has_function_privilege('service_role','public.rent_active_payment_plan(uuid)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.decide_rent_payment_plan(uuid,uuid,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Plan terms or decisions were exposed outside the scoped RPC';
  END IF;
  passed := passed + 1;

  INSERT INTO auth.users (id,email) VALUES (owner_id,'plan-owner@test.invalid'),(renter_id,'plan-renter@test.invalid'),
    (other_owner,'plan-other-owner@test.invalid'),(other_renter,'plan-other-renter@test.invalid');
  INSERT INTO public.profiles (id,email) SELECT id,email FROM auth.users WHERE id IN (owner_id,renter_id,other_owner,other_renter);
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (owner_id,'landlord',true),(other_owner,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone)
  VALUES (tenant_fixture,owner_id,renter_id,'Synthetic plan tenant','+12025550199');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency)
  VALUES (unit_fixture,owner_id,'PP9','1br',10000.25,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
  VALUES (lease_fixture,unit_fixture,tenant_fixture,owner_id,previous_month-30,10000.25,'active');
  INSERT INTO public.landlord_palpluss_channels (landlord_id,channel_id,enabled,verified_at)
  VALUES (owner_id,channel,true,observed_at);

  SET LOCAL ROLE service_role;
  PERFORM public.activate_landlord_rent_billing(owner_id,current_month);
  verdict := public.get_tenant_rent_bill_checkout(renter_id,lease_fixture);
  bill := (verdict->>'bill_id')::uuid;
  summary := public.get_rent_payment_plans(owner_id,'landlord',bill);
  IF summary->>'today' IS DISTINCT FROM today::text OR summary->'eligible_bills'->0->>'id' IS DISTINCT FROM bill::text
    OR summary->'eligible_bills'->0->>'unit_label' IS DISTINCT FROM 'PP9'
    OR jsonb_array_length(public.get_rent_payment_plans(other_owner,'landlord',bill)->'eligible_bills') <> 0
    OR jsonb_array_length(public.get_rent_payment_plans(renter_id,'tenant',bill)->'eligible_bills') <> 0
    OR public.propose_rent_payment_plan(other_owner,bill,terms)->>'outcome' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'Landlord picker returned unscoped bills or wrong Nairobi date: %', summary;
  END IF;
  BEGIN
    PERFORM public.propose_rent_payment_plan(owner_id,bill,jsonb_build_array(jsonb_build_object('due_on',today,'amount',5000),
      jsonb_build_object('due_on',today,'amount',5000.25)));
    RAISE EXCEPTION 'An installment reused the prior date';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.propose_rent_payment_plan(owner_id,bill,jsonb_build_array(jsonb_build_object('due_on',today-1,'amount',5000),
      jsonb_build_object('due_on',today+365,'amount',5000.25)));
    RAISE EXCEPTION 'An installment was due before the current Nairobi day';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.propose_rent_payment_plan(owner_id,bill,jsonb_build_array(jsonb_build_object('due_on',today,'amount','5000.001'),
      jsonb_build_object('due_on',today+366,'amount',5000.24)));
    RAISE EXCEPTION 'An installment was malformed or outside the horizon';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF public.propose_rent_payment_plan(owner_id,bill,jsonb_set(terms,'{1,amount}','2999.97'))->>'outcome' IS DISTINCT FROM 'stale' THEN
    RAISE EXCEPTION 'Plan could propose a stale total';
  END IF;
  RESET ROLE;
  UPDATE public.landlord_palpluss_channels SET enabled = false WHERE landlord_id = owner_id;
  SET LOCAL ROLE service_role;
  IF jsonb_array_length(public.get_rent_payment_plans(owner_id,'landlord',bill)->'eligible_bills') <> 0
    OR public.propose_rent_payment_plan(owner_id,bill,terms)->>'outcome' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'An enabled, verified way to pay was not required to propose installments';
  END IF;
  RESET ROLE;
  UPDATE public.landlord_palpluss_channels SET enabled = true WHERE landlord_id = owner_id;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  verdict := public.propose_rent_payment_plan(owner_id,bill,terms);
  plan := (verdict->>'plan_id')::uuid;
  IF verdict->>'outcome' IS DISTINCT FROM 'proposed' OR plan IS NULL
    OR public.propose_rent_payment_plan(owner_id,bill,terms)->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.decide_rent_payment_plan(other_renter,plan,'accept')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.decide_rent_payment_plan(owner_id,plan,'accept')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.decide_rent_payment_plan(other_owner,plan,'withdraw')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR jsonb_array_length(public.get_rent_payment_plans(other_renter,'tenant',bill)->'plans') <> 0 THEN
    RAISE EXCEPTION 'Initial plan can be duplicated or acted on by an unrelated account: %',verdict;
  END IF;
  summary := public.get_rent_payment_plans(renter_id,'tenant',bill)->'plans'->0;
  IF summary->>'lease_id' IS DISTINCT FROM lease_fixture::text OR summary->>'status' IS DISTINCT FROM 'proposed'
    OR (summary->'installments'->0->>'remaining')::numeric IS DISTINCT FROM 3000.05 THEN
    RAISE EXCEPTION 'Proposal was not visible with immutable terms and exact lease: %',summary;
  END IF;
  IF public.decide_rent_payment_plan(renter_id,plan,'decline')->>'outcome' IS DISTINCT FROM 'declined'
    OR public.decide_rent_payment_plan(renter_id,plan,'decline')->>'outcome' IS DISTINCT FROM 'declined'
    OR public.decide_rent_payment_plan(renter_id,plan,'accept')->>'outcome' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Tenant decision retry could change terminal outcome';
  END IF;
  verdict := public.propose_rent_payment_plan(owner_id,bill,terms);
  plan := (verdict->>'plan_id')::uuid;
  IF public.decide_rent_payment_plan(owner_id,plan,'withdraw')->>'outcome' IS DISTINCT FROM 'withdrawn'
    OR public.decide_rent_payment_plan(renter_id,plan,'accept')->>'outcome' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Owner withdrawal allowed later tenant acceptance';
  END IF;
  verdict := public.propose_rent_payment_plan(owner_id,bill,terms);
  stale_plan := (verdict->>'plan_id')::uuid;
  PERFORM public.record_landlord_rent_payment(owner_id,lease_fixture,1000,'rent','cash',today,yr,mn);
  IF public.decide_rent_payment_plan(renter_id,stale_plan,'accept')->>'outcome' IS DISTINCT FROM 'stale' THEN
    RAISE EXCEPTION 'A verified cash change did not invalidate the old proposal';
  END IF;
  RESET ROLE;
  passed := passed + 1;

  revised := jsonb_set(terms,'{0,amount}','2000.05');
  SET LOCAL ROLE service_role;
  verdict := public.propose_rent_payment_plan(owner_id,bill,revised);
  revision_plan := (verdict->>'plan_id')::uuid;
  verdict := public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,yr,mn,bill,9000.25,250,'0712000301');
  pending_ref := verdict->>'merchant_reference';
  IF verdict->>'outcome' IS DISTINCT FROM 'created' OR public.decide_rent_payment_plan(renter_id,revision_plan,'accept')
      ->>'outcome' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Tenant accepted while a payment prompt might change the plan balance: %',verdict;
  END IF;
  PERFORM public.apply_tenant_rent_payment(pending_tx,pending_ref,'CANCELLED',250,'KES',NULL,NULL,channel);
  IF public.decide_rent_payment_plan(renter_id,revision_plan,'accept')->>'outcome' IS DISTINCT FROM 'accepted'
    OR public.decide_rent_payment_plan(renter_id,revision_plan,'accept')->>'outcome' IS DISTINCT FROM 'accepted'
    OR public.decide_rent_payment_plan(owner_id,revision_plan,'withdraw')->>'outcome' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Tenant could not accept a current plan exactly once';
  END IF;
  RESET ROLE;

  UPDATE public.landlord_palpluss_channels SET enabled = false WHERE landlord_id = owner_id;
  IF public.rent_active_payment_plan(bill)->>'id' IS DISTINCT FROM revision_plan::text THEN
    RAISE EXCEPTION 'A temporary payment destination outage erased an accepted schedule';
  END IF;
  UPDATE public.landlord_palpluss_channels SET enabled = true WHERE landlord_id = owner_id;
  summary := public.rent_active_payment_plan(bill);
  IF (summary->>'next_amount')::numeric IS DISTINCT FROM 2000.05 OR (summary->>'balance')::numeric IS DISTINCT FROM 9000.25
    OR jsonb_array_length(summary->'installments') <> 3 THEN
    RAISE EXCEPTION 'Pre-acceptance rent was applied twice or wrong amount shown: %',summary;
  END IF;
  UPDATE public.landlord_rent_billing SET starts_on = previous_month,
    activated_at = previous_month::timestamp AT TIME ZONE 'Africa/Nairobi' WHERE landlord_id = owner_id;
  INSERT INTO public.rent_bills (id,lease_id,landlord_id,tenant_id,unit_id,period_start,due_on,grace_ends_on,amount,currency,issued_at)
  VALUES (older_bill,lease_fixture,owner_id,tenant_fixture,unit_fixture,previous_month,previous_month,previous_month,10000.25,'KES',observed_at);
  SET LOCAL ROLE service_role;
  verdict := public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,EXTRACT(YEAR FROM previous_month)::integer,
    EXTRACT(MONTH FROM previous_month)::integer,older_bill,10000.25,10000.25,'0712000301');
  source_ref := verdict->>'merchant_reference';
  PERFORM public.record_landlord_rent_payment(owner_id,lease_fixture,500,'rent','cash',today,
    EXTRACT(YEAR FROM previous_month)::integer,EXTRACT(MONTH FROM previous_month)::integer);
  verdict := public.apply_tenant_rent_payment(source_tx,source_ref,'SUCCESS',10000.25,'KES','RENTPLAN01',observed_at,channel);
  IF verdict->>'outcome' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'Credit origin fixture could not settle: %',verdict; END IF;
  PERFORM public.record_landlord_rent_payment(owner_id,lease_fixture,1750.05,'rent','cash',today,yr,mn);
  RESET ROLE;
  summary := public.rent_active_payment_plan(bill);
  IF (summary->>'next_amount')::numeric IS DISTINCT FROM 2749.98
    OR summary->>'next_due_on' IS DISTINCT FROM (today+10)::text
    OR (summary->'installments'->0->>'amount')::numeric IS DISTINCT FROM 2000.05
    OR (summary->'installments'->0->>'remaining')::numeric IS DISTINCT FROM 0
    OR (summary->>'balance')::numeric IS DISTINCT FROM 6750.20
    OR (SELECT count(*) FROM public.payments WHERE lease_id = lease_fixture) <> 4 THEN
    RAISE EXCEPTION 'Real bill credits/cash did not advance the same immutable terms oldest first: %',summary;
  END IF;
  passed := passed + 1;

  UPDATE public.tenants SET user_id = other_renter WHERE id = tenant_fixture;
  IF public.rent_active_payment_plan(bill) IS NOT NULL THEN RAISE EXCEPTION 'Replacement tenant inherited an accepted plan'; END IF;
  SET LOCAL ROLE service_role;
  IF jsonb_array_length(public.get_rent_payment_plans(other_renter,'tenant',bill)->'plans') <> 0
    OR jsonb_array_length(public.get_rent_payment_plans(renter_id,'tenant',bill)->'plans') <> 0
    OR public.decide_rent_payment_plan(other_renter,revision_plan,'accept')->>'outcome' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'Reassigned linked account could see or mutate another tenant plan';
  END IF;
  RESET ROLE;
  UPDATE public.tenants SET user_id = renter_id WHERE id = tenant_fixture;
  SET LOCAL ROLE service_role;
  PERFORM public.record_landlord_rent_payment(owner_id,lease_fixture,6750.20,'rent','cash',today,yr,mn);
  summary := public.get_rent_payment_plans(renter_id,'tenant',bill)->'plans'->0;
  IF summary->>'status' IS DISTINCT FROM 'complete' OR (summary->>'balance')::numeric IS DISTINCT FROM 0
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(summary->'installments') AS item WHERE (item->>'remaining')::numeric <> 0)
    OR jsonb_array_length(public.get_rent_payment_plans(owner_id,'landlord',bill)->'plans') <> 4 THEN
    RAISE EXCEPTION 'Full bill payment failed to complete the plan or retain prior proposals: %',summary;
  END IF;
  RESET ROLE;
  IF public.rent_active_payment_plan(bill) IS NOT NULL THEN RAISE EXCEPTION 'Paid plan is still externally payable'; END IF;
  RAISE EXCEPTION 'RENT_PAYMENT_PLANS_RESULT pass=% fail=0',passed+1;
END;
$test$;
