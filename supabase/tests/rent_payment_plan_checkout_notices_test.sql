DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  renter_fixture uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  lease_fixture uuid := gen_random_uuid();
  bill_id uuid := gen_random_uuid();
  channel_id uuid := gen_random_uuid();
  transaction_id uuid := gen_random_uuid();
  accepted_plan uuid;
  initial_attempt uuid;
  reference text;
  result jsonb;
  observed_at constant timestamptz := statement_timestamp();
  today constant date := (observed_at AT TIME ZONE 'Africa/Nairobi')::date;
  billing_month constant date := date_trunc('month',today::timestamp)::date;
  yr constant integer := extract(year FROM today);
  mn constant integer := extract(month FROM today);
  afternoon constant timestamptz := (today::timestamp + interval '19 hours') AT TIME ZONE 'Africa/Nairobi';
  passed integer := 0;
BEGIN
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;
  INSERT INTO auth.users (id,email,email_confirmed_at)
    VALUES (owner_id,'fixture-plan-owner@test.invalid',observed_at),(renter_fixture,'fixture-plan-renter@test.invalid',observed_at);
  INSERT INTO public.profiles (id,email) SELECT id,email FROM auth.users WHERE id IN(owner_id,renter_fixture);
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (owner_id,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone)
    VALUES (tenant_id,owner_id,renter_fixture,'Plan payment fixture','+12025550168');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency)
    VALUES (unit_id,owner_id,'P2','1br',1000,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
    VALUES (lease_fixture,unit_id,tenant_id,owner_id,billing_month-10,1000,'active');
  INSERT INTO public.landlord_rent_billing (landlord_id,starts_on,activated_at)
    VALUES (owner_id,billing_month,observed_at);
  INSERT INTO public.landlord_palpluss_channels (landlord_id,channel_id,enabled,verified_at)
    VALUES (owner_id,channel_id,true,observed_at);
  INSERT INTO public.landlord_settings (landlord_id,accept_partial_payment,tenant_notify_invoice_due_soon,
    tenant_invoice_due_notice_days,tenant_notify_invoice_due_day) VALUES (owner_id,false,true,5,true);
  INSERT INTO public.rent_bills (id,lease_id,landlord_id,tenant_id,unit_id,period_start,due_on,grace_ends_on,amount,currency,issued_at)
    VALUES (bill_id,lease_fixture,owner_id,tenant_id,unit_id,billing_month,today,today+2,1000,'KES',observed_at);
  UPDATE public.rent_notice_rollout SET starts_at = (today-1)::timestamp AT TIME ZONE 'Africa/Nairobi';

  IF has_function_privilege('authenticated','public.prepare_tenant_rent_plan_payment(uuid,uuid,integer,integer,uuid,numeric,numeric,text,uuid)','EXECUTE')
    OR has_function_privilege('service_role','public.rent_notice_obligation(uuid,uuid,text,date,uuid,date)','EXECUTE') THEN
    RAISE EXCEPTION 'Plan charge and notice helpers were exposed';
  END IF;
  SET LOCAL ROLE service_role;
  PERFORM public.set_my_rent_notice_channel(renter_fixture,'email');
  PERFORM public.queue_rent_notices(10);
  result := public.propose_rent_payment_plan(owner_id,bill_id,jsonb_build_array(
    jsonb_build_object('due_on',today,'amount',400.25),jsonb_build_object('due_on',today+2,'amount',599.75)));
  accepted_plan := (result->>'plan_id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'proposed'
    OR public.get_tenant_rent_bill_checkout(renter_fixture,lease_fixture,yr,mn)->'plan' IS DISTINCT FROM 'null'::jsonb
    OR public.prepare_tenant_rent_plan_payment(renter_fixture,lease_fixture,yr,mn,bill_id,1000,400.25,'0712340987',accepted_plan)
      ->>'outcome' IS DISTINCT FROM 'plan_changed'
    OR public.decide_rent_payment_plan(renter_fixture,accepted_plan,'accept')->>'outcome' IS DISTINCT FROM 'accepted' THEN
    RAISE EXCEPTION 'Unaccepted schedule enabled a charge or failed approval: %', result;
  END IF;
  result := public.get_tenant_rent_bill_checkout(renter_fixture,lease_fixture,yr,mn);
  IF (result->>'amount')::numeric IS DISTINCT FROM 1000 OR (result->'plan'->>'amount')::numeric IS DISTINCT FROM 400.25
    OR result->'plan'->>'due_on' IS DISTINCT FROM today::text OR result->>'allow_partial_payment' IS DISTINCT FROM 'false'
    OR public.prepare_tenant_rent_bill_payment(renter_fixture,lease_fixture,yr,mn,bill_id,1000,300,'0712340987')
      ->>'outcome' IS DISTINCT FROM 'partial_not_allowed'
    OR public.prepare_tenant_rent_plan_payment(renter_fixture,lease_fixture,yr,mn,bill_id,1000,400,'0712340987',accepted_plan)
      ->>'outcome' IS DISTINCT FROM 'plan_changed' THEN
    RAISE EXCEPTION 'Accepted plan should unlock only the currently quoted amount: %',result;
  END IF;
  passed := passed + 1;

  PERFORM public.queue_rent_notices(10);
  PERFORM public.queue_rent_notices(10);
  RESET ROLE;
  IF (SELECT count(*) FROM public.rent_notices AS n WHERE n.plan_id = accepted_plan) <> 2
    OR NOT EXISTS (SELECT 1 FROM public.rent_notices AS n WHERE n.plan_id = accepted_plan AND n.kind = 'due_today' AND n.amount = 400.25)
    OR NOT EXISTS (SELECT 1 FROM public.rent_notices AS n WHERE n.plan_id = accepted_plan AND n.kind = 'due_soon' AND n.amount = 599.75) THEN
    RAISE EXCEPTION 'Plan installments lost independently deduplicated date milestones';
  END IF;
  UPDATE public.rent_notice_deliveries AS delivery SET next_attempt_at = afternoon - interval '1 minute'
  FROM public.rent_notices AS notice WHERE notice.id = delivery.notice_id AND notice.renter_id = renter_fixture;
  result := public.rent_notice_delivery_batch(10,ARRAY['email'],afternoon);
  IF jsonb_array_length(result) <> 2 OR EXISTS (SELECT 1 FROM jsonb_array_elements(result) AS claim
    WHERE claim->>'payment_plan' IS DISTINCT FROM 'true') THEN
    RAISE EXCEPTION 'Queued full-bill reminder remained eligible after plan acceptance: %',result;
  END IF;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  result := public.prepare_tenant_rent_plan_payment(renter_fixture,lease_fixture,yr,mn,bill_id,1000,400.25,'0712340987',accepted_plan);
  initial_attempt := (result->>'attempt_id')::uuid;
  reference := result->>'merchant_reference';
  IF result->>'outcome' IS DISTINCT FROM 'created' OR initial_attempt IS NULL
    OR public.prepare_tenant_rent_plan_payment(renter_fixture,lease_fixture,yr,mn,bill_id,1000,400.25,'0712340987',accepted_plan)
        ->>'attempt_id' IS DISTINCT FROM initial_attempt::text
    OR public.apply_tenant_rent_payment(transaction_id,reference,'SUCCESS',400.25,'KES','PLANPAY001',observed_at,channel_id)
      ->>'outcome' IS DISTINCT FROM 'posted' THEN
    RAISE EXCEPTION 'Installment did not reserve, retry and confirm through the original payment path: %',result;
  END IF;
  result := public.get_tenant_rent_bill_checkout(renter_fixture,lease_fixture,yr,mn);
  IF (result->>'amount')::numeric IS DISTINCT FROM 599.75 OR (result->'plan'->>'amount')::numeric IS DISTINCT FROM 599.75
    OR result->'plan'->>'due_on' IS DISTINCT FROM (today+2)::text THEN
    RAISE EXCEPTION 'Confirmed receipt did not advance the next installment: %', result;
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts AS attempt
      WHERE attempt.id = initial_attempt AND attempt.plan_id = accepted_plan AND attempt.status = 'paid')
    OR (SELECT count(*) FROM public.payments AS payment WHERE payment.lease_id = lease_fixture AND payment.mpesa_receipt = 'PLANPAY001') <> 1
    OR EXISTS (SELECT 1 FROM public.rent_notice_obligation(bill_id,renter_fixture,'due_today',today,accepted_plan,today)) THEN
    RAISE EXCEPTION 'A verified installment was duplicated or remained payable on its settled date';
  END IF;
  passed := passed + 1;

  RAISE EXCEPTION 'RENT_PAYMENT_PLAN_CHECKOUT_NOTICES_RESULT pass=% fail=0',passed;
END
$test$;
