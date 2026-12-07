DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  foreign_owner uuid := gen_random_uuid();
  foreign_renter uuid := gen_random_uuid();
  renter_tenant uuid := gen_random_uuid();
  unit_fixture uuid := gen_random_uuid();
  foreign_unit uuid := gen_random_uuid();
  lease_fixture uuid := gen_random_uuid();
  unrelated_lease uuid := gen_random_uuid();
  channel uuid := gen_random_uuid();
  source_transaction uuid := gen_random_uuid();
  target_transaction uuid := gen_random_uuid();
  source_attempt uuid;
  source_reference text;
  target_reference text;
  source_bill uuid := gen_random_uuid();
  earlier_bill uuid := gen_random_uuid();
  newer_bill uuid := gen_random_uuid();
  other_bill uuid := gen_random_uuid();
  observed_at constant timestamptz := statement_timestamp();
  today constant date := (observed_at AT TIME ZONE 'Africa/Nairobi')::date;
  current_period constant date := date_trunc('month', today::timestamp)::date;
  source_period constant date := (current_period - interval '2 months')::date;
  target_period constant date := (current_period - interval '1 month')::date;
  source_year constant integer := EXTRACT(YEAR FROM source_period);
  source_month constant integer := EXTRACT(MONTH FROM source_period);
  target_year constant integer := EXTRACT(YEAR FROM target_period);
  target_month constant integer := EXTRACT(MONTH FROM target_period);
  verdict jsonb;
  passed integer := 0;
BEGIN
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  IF has_any_column_privilege('anon','public.rent_credit_lots','SELECT,INSERT,UPDATE')
    OR has_table_privilege('anon','public.rent_credit_lots','DELETE')
    OR has_column_privilege('authenticated','public.rent_credit_lots','payer_id','SELECT')
    OR has_table_privilege('service_role','public.rent_credit_lots','INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role','public.rent_credit_applications','INSERT,UPDATE,DELETE')
    OR has_function_privilege('authenticated','public.get_landlord_rent_credit_holds(uuid,uuid[])','EXECUTE')
    OR has_function_privilege('service_role','public.apply_rent_credits_for_lease(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Rent credit grants expose a payer or allow rewriting immutable credits';
  END IF;
  passed := passed + 1;

  INSERT INTO auth.users (id,email) VALUES (owner_id,'credit-owner@test.invalid'),
    (renter_id,'credit-renter@test.invalid'), (foreign_owner,'credit-other-owner@test.invalid'),
    (foreign_renter,'credit-other-renter@test.invalid');
  INSERT INTO public.profiles (id,email) SELECT id,email FROM auth.users
  WHERE id IN (owner_id,renter_id,foreign_owner,foreign_renter);
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (owner_id,'landlord',true),(foreign_owner,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone)
  VALUES (renter_tenant,owner_id,renter_id,'Rent credit test renter','+12025550178');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency)
  VALUES (unit_fixture,owner_id,'C1','1br',1000,'KES'),(foreign_unit,owner_id,'C2','1br',1000,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status)
  VALUES (lease_fixture,unit_fixture,renter_tenant,owner_id,source_period-45,today,1000,'terminated'),
    (unrelated_lease,foreign_unit,renter_tenant,owner_id,source_period-45,today,1000,'terminated');
  INSERT INTO public.landlord_rent_billing (landlord_id,starts_on,activated_at)
  VALUES (owner_id,source_period, source_period::timestamp AT TIME ZONE 'Africa/Nairobi');
  INSERT INTO public.landlord_palpluss_channels (landlord_id,channel_id,enabled,verified_at)
  VALUES (owner_id,channel,true,observed_at);
  INSERT INTO public.rent_bills (id,lease_id,landlord_id,tenant_id,unit_id,period_start,due_on,grace_ends_on,amount,currency)
  VALUES (source_bill,lease_fixture,owner_id,renter_tenant,unit_fixture,source_period,source_period,source_period,1000,'KES'),
    (earlier_bill,lease_fixture,owner_id,renter_tenant,unit_fixture,target_period,target_period,target_period,300,'KES'),
    (other_bill,unrelated_lease,owner_id,renter_tenant,foreign_unit,target_period,target_period,target_period,1000,'KES');

  SET LOCAL ROLE service_role;
  verdict := public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,source_year,source_month,
    source_bill,1000,1000,'0712000110');
  source_attempt := (verdict->>'attempt_id')::uuid;
  source_reference := verdict->>'merchant_reference';
  IF verdict->>'outcome' IS DISTINCT FROM 'created' OR source_attempt IS NULL THEN
    RAISE EXCEPTION 'Source bill could not reserve its full balance: %', verdict;
  END IF;
  PERFORM public.apply_tenant_rent_payment(source_transaction,source_reference,'FAILED',1000,'KES',NULL,NULL,channel);
  verdict := public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,target_year,target_month,
    earlier_bill,300,300,'0712000110');
  target_reference := verdict->>'merchant_reference';
  IF verdict->>'outcome' IS DISTINCT FROM 'created' OR target_reference IS NULL THEN
    RAISE EXCEPTION 'Target bill did not obtain a pending attempt: %', verdict;
  END IF;
  PERFORM public.record_landlord_rent_payment(owner_id,lease_fixture,500,'rent','cash',today,source_year,source_month);
  IF EXISTS (SELECT 1 FROM public.rent_credit_lots WHERE lease_id = lease_fixture) THEN
    RAISE EXCEPTION 'A manual payment created a carry-forward lot';
  END IF;

  verdict := public.apply_tenant_rent_payment(source_transaction,source_reference,'SUCCESS',1000,'KES',
    'CREDRENT01',observed_at,channel);
  IF verdict->>'outcome' IS DISTINCT FROM 'posted'
    OR (SELECT amount FROM public.rent_credit_lots WHERE attempt_id = source_attempt) IS DISTINCT FROM 500
    OR EXISTS (SELECT 1 FROM public.rent_credit_applications WHERE credit_attempt_id = source_attempt)
    OR public.issue_due_rent_bills(10)->>'credit_applications_recovered' IS DISTINCT FROM '0'
    OR public.apply_tenant_rent_payment(source_transaction,source_reference,'SUCCESS',1000,'KES',
      'CREDRENT01',observed_at,channel)->>'outcome' IS DISTINCT FROM 'already_paid' THEN
    RAISE EXCEPTION 'Late verified payment minted a wrong, duplicate, or prematurely allocated amount: %', verdict;
  END IF;
  verdict := public.get_tenant_rent_bill_checkout(renter_id,lease_fixture,target_year,target_month);
  IF (verdict->>'amount')::numeric IS DISTINCT FROM 300 OR (verdict->'credit_balances'->0->>'available')::numeric IS DISTINCT FROM 500
    OR (verdict->'credit_balances'->0->>'held')::numeric IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'Pending target did not keep its original amount and unapplied credit: %', verdict;
  END IF;
  IF to_regprocedure('public.request_tenant_rent_reversal(uuid,uuid,text)') IS NOT NULL THEN
    -- Keep both mutually exclusive case histories local to each subtransaction.
    BEGIN
      verdict := public.request_tenant_rent_reversal(renter_id,source_attempt,'duplicate');
      IF verdict->'request'->>'status' IS DISTINCT FROM 'requested'
        OR public.get_landlord_rent_credit_holds(owner_id,ARRAY[source_attempt])->0->>'is_held' IS DISTINCT FROM 'false'
        OR (public.get_tenant_rent_bill_checkout(renter_id,lease_fixture)->'credit_balances'->0->>'available')::numeric IS DISTINCT FROM 500 THEN
        RAISE EXCEPTION 'An unsubmitted reversal request held verified credit: %', verdict;
      END IF;
      verdict := public.update_tenant_rent_reversal(owner_id,source_attempt,'closed');
      IF verdict->'request'->>'status' IS DISTINCT FROM 'closed'
        OR public.get_landlord_rent_credit_holds(owner_id,ARRAY[source_attempt])->0->>'is_held' IS DISTINCT FROM 'false' THEN
        RAISE EXCEPTION 'Closing a case without sending it held verified credit: %', verdict;
      END IF;
      RAISE EXCEPTION 'reset test case' USING ERRCODE = 'RC001';
    EXCEPTION WHEN SQLSTATE 'RC001' THEN NULL;
    END;

    BEGIN
      PERFORM public.request_tenant_rent_reversal(renter_id,source_attempt,'duplicate');
      verdict := public.update_tenant_rent_reversal(owner_id,source_attempt,'submitted','QA-REV-001');
      IF verdict->'request'->>'status' IS DISTINCT FROM 'submitted'
        OR public.get_landlord_rent_credit_holds(owner_id,ARRAY[source_attempt])->0->>'is_held' IS DISTINCT FROM 'true' THEN
        RAISE EXCEPTION 'A submitted provider case left credit available to spend: %', verdict;
      END IF;
      verdict := public.update_tenant_rent_reversal(owner_id,source_attempt,'closed');
      PERFORM public.apply_tenant_rent_payment(target_transaction,target_reference,'CANCELLED',300,'KES',NULL,NULL,channel);
      IF verdict->'request'->>'status' IS DISTINCT FROM 'closed'
        OR public.get_landlord_rent_credit_holds(owner_id,ARRAY[source_attempt])->0->>'is_held' IS DISTINCT FROM 'true'
        OR (public.get_tenant_rent_bill_checkout(renter_id,lease_fixture)->'credit_balances'->0->>'held')::numeric IS DISTINCT FROM 500
        OR EXISTS (SELECT 1 FROM public.rent_credit_applications WHERE credit_attempt_id = source_attempt)
        OR public.issue_due_rent_bills(10)->>'credit_applications_recovered' IS DISTINCT FROM '0'
        OR public.get_tenant_rent_payment_receipt(renter_id,source_attempt)->>'receipt' IS DISTINCT FROM 'CREDRENT01' THEN
        RAISE EXCEPTION 'Closing the submitted case released held credit or rewrote the receipt: %', verdict;
      END IF;
      RAISE EXCEPTION 'reset test case' USING ERRCODE = 'RC002';
    EXCEPTION WHEN SQLSTATE 'RC002' THEN NULL;
    END;
    passed := passed + 1;
  END IF;
  RESET ROLE;
  passed := passed + 1;

  INSERT INTO public.rent_bills (id,lease_id,landlord_id,tenant_id,unit_id,period_start,due_on,grace_ends_on,amount,currency)
  VALUES (newer_bill,lease_fixture,owner_id,renter_tenant,unit_fixture,current_period,current_period,current_period,1000,'KES');
  IF EXISTS (SELECT 1 FROM public.rent_credit_applications WHERE credit_attempt_id = source_attempt) THEN
    RAISE EXCEPTION 'A newer bill took credit while an older invoice with priority still had a payment prompt';
  END IF;
  SET LOCAL ROLE service_role;
  PERFORM public.apply_tenant_rent_payment(target_transaction,target_reference,'CANCELLED',300,'KES',NULL,NULL,channel);
  IF (SELECT count(*) FROM public.rent_credit_applications WHERE credit_attempt_id = source_attempt) <> 2
    OR (SELECT amount FROM public.rent_credit_applications WHERE target_bill_id = earlier_bill) IS DISTINCT FROM 300
    OR (SELECT amount FROM public.rent_credit_applications WHERE target_bill_id = newer_bill) IS DISTINCT FROM 200
    OR EXISTS (SELECT 1 FROM public.rent_credit_applications WHERE target_bill_id = other_bill) THEN
    RAISE EXCEPTION 'Release did not apply book credit oldest first, within the right scope';
  END IF;
  verdict := public.get_tenant_rent_bill_checkout(renter_id,lease_fixture,target_year,target_month);
  IF verdict->>'outcome' IS DISTINCT FROM 'already_paid' OR (verdict->>'amount')::numeric IS DISTINCT FROM 0
    OR (verdict->'bills'->1->>'paid')::numeric IS DISTINCT FROM 0
    OR (verdict->'bills'->1->>'credit_applied')::numeric IS DISTINCT FROM 300
    OR jsonb_array_length(verdict->'credit_balances') <> 0
    OR public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,EXTRACT(YEAR FROM current_period)::integer,
      EXTRACT(MONTH FROM current_period)::integer,newer_bill,1000,1000,'0712000110')->>'outcome' IS DISTINCT FROM 'price_changed'
    OR (public.get_tenant_rent_bill_checkout(renter_id,lease_fixture)->>'amount')::numeric IS DISTINCT FROM 800 THEN
    RAISE EXCEPTION 'Checkout counted credit as cash or permitted a stale charge: %', verdict;
  END IF;
  IF public.get_landlord_rent_credit_holds(owner_id,ARRAY[source_attempt])->0->>'is_held' IS DISTINCT FROM 'false'
    OR public.get_landlord_rent_credit_holds(foreign_owner,ARRAY[source_attempt]) IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Scoped landlord could not confirm unapplied credit custody';
  END IF;
  IF to_regprocedure('public.request_tenant_rent_reversal(uuid,uuid,text)') IS NOT NULL THEN
    PERFORM public.request_tenant_rent_reversal(renter_id,source_attempt,'duplicate');
    PERFORM public.update_tenant_rent_reversal(owner_id,source_attempt,'submitted','QA-REV-002');
    IF (SELECT count(*) FROM public.rent_credit_applications WHERE credit_attempt_id = source_attempt) <> 2
      OR (public.get_tenant_rent_bill_checkout(renter_id,lease_fixture)->>'amount')::numeric IS DISTINCT FROM 800
      OR public.get_tenant_rent_payment_receipt(renter_id,source_attempt)->>'receipt' IS DISTINCT FROM 'CREDRENT01' THEN
      RAISE EXCEPTION 'Submitting a case erased credit already applied or changed the confirmed receipt';
    END IF;
    PERFORM public.update_tenant_rent_reversal(owner_id,source_attempt,'closed');
  END IF;
  RESET ROLE;
  IF public.rent_bill_credit_total(earlier_bill,today-1) <> 0
    OR (SELECT sum(amount) FROM public.payments WHERE lease_id = lease_fixture AND status = 'confirmed') IS DISTINCT FROM 1500 THEN
    RAISE EXCEPTION 'Credit appeared before its application day or changed actual collections';
  END IF;
  passed := passed + 1;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', renter_id::text, true);
  IF (SELECT count(attempt_id) FROM public.rent_credit_lots WHERE source_bill_id = source_bill) <> 1
    OR (SELECT count(id) FROM public.rent_credit_applications WHERE target_bill_id = newer_bill) <> 1 THEN
    RAISE EXCEPTION 'Tenant RLS hid their own credit or application';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  IF (SELECT count(attempt_id) FROM public.rent_credit_lots WHERE source_bill_id = source_bill) <> 1
    OR (SELECT count(id) FROM public.rent_credit_applications WHERE target_bill_id = newer_bill) <> 1 THEN
    RAISE EXCEPTION 'Landlord RLS hid their own credit or application';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', foreign_owner::text, true);
  IF EXISTS (SELECT 1 FROM public.rent_credit_lots WHERE source_bill_id = source_bill)
    OR EXISTS (SELECT 1 FROM public.rent_credit_applications WHERE target_bill_id = newer_bill) THEN
    RAISE EXCEPTION 'An unrelated landlord can read another portfolio credit';
  END IF;
  RESET ROLE;
  UPDATE public.tenants SET user_id = foreign_renter WHERE id = renter_tenant;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', foreign_renter::text, true);
  IF EXISTS (SELECT 1 FROM public.rent_credit_lots WHERE source_bill_id = source_bill)
    OR EXISTS (SELECT 1 FROM public.rent_credit_applications WHERE target_bill_id = newer_bill) THEN
    RAISE EXCEPTION 'A replacement linked account can read the previous payer credit';
  END IF;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  IF public.get_landlord_rent_credit_holds(owner_id,ARRAY[source_attempt])->0->>'is_held' IS DISTINCT FROM 'true'
    OR jsonb_array_length(public.get_tenant_rent_bill_checkout(foreign_renter,lease_fixture)->'credit_balances') <> 0 THEN
    RAISE EXCEPTION 'Relinking did not mark old payer funds held without exposing them to the replacement';
  END IF;
  RESET ROLE;
  RAISE EXCEPTION 'RENT_CREDIT_CARRY_FORWARD_RESULT pass=% fail=0', passed + 1;
END;
$test$;
