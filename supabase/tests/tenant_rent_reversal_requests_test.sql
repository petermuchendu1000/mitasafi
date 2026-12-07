DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  replacement_renter uuid := gen_random_uuid();
  rental_tenant uuid := gen_random_uuid();
  other_tenant uuid := gen_random_uuid();
  first_lease uuid := gen_random_uuid();
  second_lease uuid := gen_random_uuid();
  unsettled_lease uuid := gen_random_uuid();
  first_unit uuid := gen_random_uuid();
  second_unit uuid := gen_random_uuid();
  unsettled_unit uuid := gen_random_uuid();
  other_unit uuid := gen_random_uuid();
  channel uuid := gen_random_uuid();
  first_transaction uuid := gen_random_uuid();
  second_transaction uuid := gen_random_uuid();
  first_attempt uuid;
  second_attempt uuid;
  unsettled_attempt uuid;
  first_reference text;
  observed_at constant timestamptz := statement_timestamp();
  today constant date := (observed_at AT TIME ZONE 'Africa/Nairobi')::date;
  bill_year constant integer := EXTRACT(YEAR FROM today);
  bill_month constant integer := EXTRACT(MONTH FROM today);
  first_receipt constant text := 'REVRENT001';
  second_receipt constant text := 'REVRENT002';
  ledger_before jsonb;
  receipts_before jsonb;
  original_request jsonb;
  visible_case jsonb;
  listed jsonb;
  result jsonb;
  test_role text;
  passes integer := 0;
BEGIN
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  FOREACH test_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_table_privilege(test_role, 'public.tenant_rent_reversal_requests', 'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege(test_role, 'public.tenant_rent_reversal_events', 'SELECT,INSERT,UPDATE,DELETE')
      OR has_function_privilege(test_role, 'public.get_tenant_rent_reversal(uuid,uuid)', 'EXECUTE') IS DISTINCT FROM (test_role = 'service_role')
      OR has_function_privilege(test_role, 'public.request_tenant_rent_reversal(uuid,uuid,text)', 'EXECUTE') IS DISTINCT FROM (test_role = 'service_role')
      OR has_function_privilege(test_role, 'public.update_tenant_rent_reversal(uuid,uuid,text,text)', 'EXECUTE') IS DISTINCT FROM (test_role = 'service_role')
      OR has_function_privilege(test_role, 'public.list_landlord_rent_reversals(uuid,integer,integer,text)', 'EXECUTE') IS DISTINCT FROM (test_role = 'service_role') THEN
      RAISE EXCEPTION 'Incorrect reversal grants for %', test_role;
    END IF;
  END LOOP;
  passes := passes + 1;

  INSERT INTO auth.users (id,email) VALUES (owner_id,'reversal-owner@test.invalid'),
    (renter_id,'reversal-renter@test.invalid'), (other_owner,'reversal-other-owner@test.invalid'),
    (replacement_renter,'reversal-replacement@test.invalid');
  INSERT INTO public.profiles (id,email) SELECT id,email FROM auth.users
  WHERE id IN (owner_id,renter_id,other_owner,replacement_renter);
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (owner_id,'landlord',true),(other_owner,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone)
  VALUES (rental_tenant,owner_id,renter_id,'Reversal renter','+12025550177'),
    (other_tenant,other_owner,replacement_renter,'Replacement renter','+12025550178');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency)
  VALUES (first_unit,owner_id,'A1','1br',8500.25,'KES'), (second_unit,owner_id,'A2','1br',6100,'KES'),
    (unsettled_unit,owner_id,'A3','1br',7200,'KES'), (other_unit,other_owner,'B1','1br',8500.25,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
  VALUES (first_lease,first_unit,rental_tenant,owner_id,today-40,8500.25,'active'),
    (second_lease,second_unit,rental_tenant,owner_id,today-40,6100,'active'),
    (unsettled_lease,unsettled_unit,rental_tenant,owner_id,today-40,7200,'active');
  INSERT INTO public.landlord_palpluss_channels (landlord_id,channel_id,enabled,verified_at)
  VALUES (owner_id,channel,true,observed_at);

  SET LOCAL ROLE service_role;
  result := public.prepare_tenant_rent_payment(renter_id,first_lease,bill_year,bill_month,8500.25,'0712000010');
  first_attempt := (result->>'attempt_id')::uuid;
  first_reference := result->>'merchant_reference';
  result := public.apply_tenant_rent_payment(first_transaction,first_reference,'SUCCESS',8500.25,'KES',
    first_receipt,observed_at,channel);
  IF result->>'outcome' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'First payment fixture failed: %', result; END IF;
  result := public.prepare_tenant_rent_payment(renter_id,second_lease,bill_year,bill_month,6100,'0712000010');
  second_attempt := (result->>'attempt_id')::uuid;
  result := public.apply_tenant_rent_payment(second_transaction,result->>'merchant_reference','SUCCESS',6100,'KES',
    second_receipt,observed_at,channel);
  IF result->>'outcome' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'Second payment fixture failed: %', result; END IF;
  result := public.prepare_tenant_rent_payment(renter_id,unsettled_lease,bill_year,bill_month,7200,'0712000010');
  unsettled_attempt := (result->>'attempt_id')::uuid;
  IF unsettled_attempt IS NULL THEN RAISE EXCEPTION 'Unsettled payment fixture failed: %', result; END IF;
  RESET ROLE;
  SELECT jsonb_agg(to_jsonb(payment) ORDER BY payment.id) INTO ledger_before FROM public.payments AS payment
  WHERE payment.lease_id IN (first_lease,second_lease,unsettled_lease);
  SELECT jsonb_agg(to_jsonb(receipt) ORDER BY receipt.attempt_id) INTO receipts_before FROM public.tenant_rent_receipts AS receipt
  WHERE receipt.attempt_id IN (first_attempt,second_attempt);
  passes := passes + 1;

  SET LOCAL ROLE service_role;
  visible_case := public.get_tenant_rent_reversal(renter_id,first_attempt);
  IF visible_case->>'can_request' IS DISTINCT FROM 'true' OR visible_case->>'can_manage' IS DISTINCT FROM 'false'
    OR visible_case->'request' IS DISTINCT FROM 'null'::jsonb OR visible_case->>'amount' IS DISTINCT FROM '8500.25'
    OR visible_case->>'currency' IS DISTINCT FROM 'KES' OR visible_case->>'paid_on' IS DISTINCT FROM today::text
    OR (visible_case->>'attempt_started_at')::timestamptz IS DISTINCT FROM observed_at
    OR visible_case->>'provider_transaction_id' IS NOT NULL OR visible_case->>'merchant_reference' IS NOT NULL
    OR public.get_tenant_rent_reversal(other_owner,first_attempt) IS NOT NULL
    OR public.get_tenant_rent_reversal(replacement_renter,first_attempt) IS NOT NULL
    OR public.get_tenant_rent_reversal(renter_id,unsettled_attempt) IS NOT NULL
    OR public.request_tenant_rent_reversal(renter_id,unsettled_attempt,'other') IS NOT NULL
    OR public.request_tenant_rent_reversal(owner_id,first_attempt,'other') IS NOT NULL
    OR public.request_tenant_rent_reversal(renter_id,first_attempt,'bulk_fraud') IS NOT NULL
    OR public.update_tenant_rent_reversal(owner_id,first_attempt,'submitted','PP-case-1') IS NOT NULL THEN
    RAISE EXCEPTION 'Case eligibility, projection, or payment scope is incorrect: %', visible_case;
  END IF;
  passes := passes + 1;

  original_request := public.request_tenant_rent_reversal(renter_id,first_attempt,'duplicate');
  result := public.request_tenant_rent_reversal(renter_id,first_attempt,'other');
  IF original_request IS DISTINCT FROM result OR original_request->'request'->>'status' IS DISTINCT FROM 'requested'
    OR original_request->'request'->>'reason' IS DISTINCT FROM 'duplicate'
    OR original_request->'request'->>'requested_at' IS NULL
    OR jsonb_array_length(original_request->'request'->'history') IS DISTINCT FROM 1
    OR original_request->'request'->'history'->0->>'action' IS DISTINCT FROM 'requested'
    OR original_request->'request'->'history'->0->>'id' IS NULL
    OR original_request->'request'->'history'->0 ? 'actor_id' THEN
    RAISE EXCEPTION 'Request did not produce one identifiable private history event: %', original_request;
  END IF;
  visible_case := public.get_tenant_rent_reversal(owner_id,first_attempt);
  IF visible_case->>'can_manage' IS DISTINCT FROM 'true' OR visible_case->>'can_request' IS DISTINCT FROM 'false'
    OR visible_case->>'provider_transaction_id' IS DISTINCT FROM first_transaction::text
    OR visible_case->>'merchant_reference' IS DISTINCT FROM first_reference
    OR public.update_tenant_rent_reversal(renter_id,first_attempt,'submitted','PP-case-1') IS NOT NULL
    OR public.update_tenant_rent_reversal(other_owner,first_attempt,'closed') IS NOT NULL
    OR public.update_tenant_rent_reversal(owner_id,first_attempt,'submitted') IS NOT NULL
    OR public.update_tenant_rent_reversal(owner_id,first_attempt,'submitted','two words and an email') IS NOT NULL
    OR public.update_tenant_rent_reversal(owner_id,first_attempt,'refund','PP-case-1') IS NOT NULL THEN
    RAISE EXCEPTION 'Owner-only evidence and transition checks failed: %', visible_case;
  END IF;
  passes := passes + 1;

  result := public.update_tenant_rent_reversal(owner_id,first_attempt,'submitted',' PP-case-1 ');
  IF result->'request'->>'status' IS DISTINCT FROM 'submitted'
    OR result->'request'->>'case_reference' IS DISTINCT FROM 'PP-case-1'
    OR result->'request'->>'submitted_at' IS NULL
    OR (result->'request'->>'submitted_at')::timestamptz < (result->'request'->>'requested_at')::timestamptz
    OR jsonb_array_length(result->'request'->'history') IS DISTINCT FROM 2
    OR result->'request'->'history'->1->>'action' IS DISTINCT FROM 'submitted'
    OR public.update_tenant_rent_reversal(owner_id,first_attempt,'submitted','PP-case-1') IS DISTINCT FROM result
    OR public.update_tenant_rent_reversal(owner_id,first_attempt,'submitted','PP-case-2') IS NOT NULL THEN
    RAISE EXCEPTION 'Provider submission did not validate, persist or replay as expected: %', result;
  END IF;
  visible_case := public.get_tenant_rent_reversal(renter_id,first_attempt);
  IF visible_case->'request'->>'case_reference' IS NOT NULL OR visible_case->>'provider_transaction_id' IS NOT NULL
    OR visible_case->>'merchant_reference' IS NOT NULL OR visible_case->'request'->>'status' IS DISTINCT FROM 'submitted' THEN
    RAISE EXCEPTION 'Tenant timeline exposed a private provider reference or lost its state: %', visible_case;
  END IF;
  passes := passes + 1;

  PERFORM public.request_tenant_rent_reversal(renter_id,second_attempt,'wrong_amount');
  listed := public.list_landlord_rent_reversals(owner_id,1,0,'open');
  IF listed->>'total' IS DISTINCT FROM '2' OR jsonb_array_length(listed->'items') IS DISTINCT FROM 1
    OR listed->'items'->0->>'attempt_id' IS DISTINCT FROM second_attempt::text
    OR public.list_landlord_rent_reversals(owner_id,1,1,'open')->'items'->0->>'attempt_id' IS DISTINCT FROM first_attempt::text
    OR public.list_landlord_rent_reversals(other_owner)->>'total' IS DISTINCT FROM '0'
    OR public.list_landlord_rent_reversals(renter_id)->>'total' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'Case list scope, prioritization, or pagination failed: %', listed;
  END IF;
  result := public.update_tenant_rent_reversal(owner_id,second_attempt,'closed');
  IF result->'request'->>'status' IS DISTINCT FROM 'closed' OR result->'request'->>'submitted_at' IS NOT NULL
    OR jsonb_array_length(result->'request'->'history') IS DISTINCT FROM 2
    OR result->'request'->'history'->1->>'action' IS DISTINCT FROM 'closed'
    OR public.update_tenant_rent_reversal(owner_id,second_attempt,'submitted','PP-case-3') IS NOT NULL THEN
    RAISE EXCEPTION 'A case cannot be correctly closed without contacting PalPluss: %', result;
  END IF;
  result := public.update_tenant_rent_reversal(owner_id,first_attempt,'closed');
  IF result->'request'->>'status' IS DISTINCT FROM 'closed'
    OR (result->'request'->>'closed_at')::timestamptz < (result->'request'->>'submitted_at')::timestamptz
    OR jsonb_array_length(result->'request'->'history') IS DISTINCT FROM 3
    OR public.update_tenant_rent_reversal(owner_id,first_attempt,'closed') IS DISTINCT FROM result
    OR public.update_tenant_rent_reversal(owner_id,first_attempt,'submitted','PP-case-1') IS DISTINCT FROM result
    OR public.list_landlord_rent_reversals(owner_id,30,0,'open')->>'total' IS DISTINCT FROM '0'
    OR public.list_landlord_rent_reversals(owner_id,30,0,'closed')->>'total' IS DISTINCT FROM '2' THEN
    RAISE EXCEPTION 'A closed provider case did not retain its history and replay behavior: %', result;
  END IF;
  RESET ROLE;
  passes := passes + 1;

  IF (SELECT jsonb_agg(to_jsonb(payment) ORDER BY payment.id) FROM public.payments AS payment
      WHERE payment.lease_id IN (first_lease,second_lease,unsettled_lease)) IS DISTINCT FROM ledger_before
    OR (SELECT jsonb_agg(to_jsonb(receipt) ORDER BY receipt.attempt_id) FROM public.tenant_rent_receipts AS receipt
      WHERE receipt.attempt_id IN (first_attempt,second_attempt)) IS DISTINCT FROM receipts_before THEN
    RAISE EXCEPTION 'Case tracking changed an original ledger entry or verified receipt';
  END IF;
  UPDATE public.leases SET landlord_id = other_owner, tenant_id = other_tenant, unit_id = other_unit WHERE id = first_lease;
  SET LOCAL ROLE service_role;
  IF public.get_tenant_rent_reversal(renter_id,first_attempt)->'request'->>'status' IS DISTINCT FROM 'closed'
    OR public.get_tenant_rent_reversal(owner_id,first_attempt) IS NOT NULL
    OR public.get_tenant_rent_reversal(other_owner,first_attempt) IS NOT NULL
    OR public.get_tenant_rent_reversal(replacement_renter,first_attempt) IS NOT NULL
    OR public.update_tenant_rent_reversal(owner_id,first_attempt,'closed') IS NOT NULL
    OR public.update_tenant_rent_reversal(other_owner,first_attempt,'closed') IS NOT NULL
    OR public.list_landlord_rent_reversals(owner_id)->>'total' IS DISTINCT FROM '1'
    OR public.list_landlord_rent_reversals(other_owner)->>'total' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'A lease transfer exposed a private reversal case';
  END IF;
  RESET ROLE;
  passes := passes + 1;

  UPDATE public.user_roles SET is_active = false WHERE user_id = owner_id AND role = 'landlord';
  SET LOCAL ROLE service_role;
  IF public.get_tenant_rent_reversal(owner_id,second_attempt) IS NOT NULL
    OR public.list_landlord_rent_reversals(owner_id)->>'total' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'An inactive landlord retained reversal case access';
  END IF;
  RESET ROLE;
  RAISE EXCEPTION 'TENANT_RENT_REVERSAL_REQUESTS_RESULT pass=% fail=0', passes + 1;
END
$test$;
