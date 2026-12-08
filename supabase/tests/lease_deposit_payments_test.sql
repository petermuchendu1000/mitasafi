DO $test$
<<fixture>>
DECLARE
  owner_id uuid := gen_random_uuid();
  foreign_owner uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  other_renter uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  main_unit uuid := gen_random_uuid();
  pending_unit uuid := gen_random_uuid();
  ending_unit uuid := gen_random_uuid();
  former_unit uuid := gen_random_uuid();
  utility_unit uuid := gen_random_uuid();
  draft_unit uuid := gen_random_uuid();
  main_lease uuid := gen_random_uuid();
  pending_lease uuid := gen_random_uuid();
  ending_lease uuid := gen_random_uuid();
  former_lease uuid := gen_random_uuid();
  utility_lease uuid := gen_random_uuid();
  draft_lease uuid := gen_random_uuid();
  channel_id uuid := gen_random_uuid();
  main_transaction uuid := gen_random_uuid();
  late_transaction uuid := gen_random_uuid();
  utility_transaction uuid := gen_random_uuid();
  deposit_transaction uuid := gen_random_uuid();
  main_attempt uuid;
  late_attempt uuid;
  utility_invoice uuid;
  utility_attempt uuid;
  conflict_attempt uuid;
  main_reference text;
  late_reference text;
  utility_reference text;
  conflict_reference text;
  today constant date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  current_month constant date := date_trunc('month',today)::date;
  result jsonb;
  groups integer := 0;
BEGIN
  IF has_function_privilege('authenticated','public.get_lease_deposits(uuid,text,uuid,integer)','EXECUTE')
    OR has_function_privilege('anon','public.get_lease_deposit_receipt(uuid,uuid)','EXECUTE')
    OR has_table_privilege('service_role','public.lease_deposit_payment_attempts','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role','public.lease_deposit_receipts','SELECT,INSERT,UPDATE,DELETE')
    OR NOT has_function_privilege('service_role','public.prepare_lease_deposit_payment(uuid,uuid,numeric,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Deposit data or functions have unsafe grants';
  END IF;
  INSERT INTO auth.users(id,email) VALUES (owner_id,'deposit-owner@test.invalid'),(foreign_owner,'deposit-foreign@test.invalid'),
    (renter_id,'deposit-payer@test.invalid'),(other_renter,'deposit-other@test.invalid');
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (owner_id,foreign_owner,renter_id,other_renter);
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true),(foreign_owner,'landlord',true);
  INSERT INTO public.tenants(id,created_by,user_id,full_name,phone) VALUES (tenant_id,owner_id,renter_id,'Deposit test renter','+12025550144');
  INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency)
  VALUES (main_unit,owner_id,'Future move-in','1br',1000,'KES'),
    (pending_unit,owner_id,'Existing manual deposit','1br',1000,'KES'),
    (ending_unit,owner_id,'Relocation','1br',1000,'KES'),
    (former_unit,owner_id,'Former home, USD','1br',1000,'USD'),
    (utility_unit,owner_id,'Separate utility ledger','1br',1000,'KES'),
    (draft_unit,owner_id,'Unsigned tenancy','1br',1000,'KES');
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,deposit_amount,deposit_status,deposit_refunded)
  VALUES (main_lease,main_unit,tenant_id,owner_id,today+14,NULL,1000,'active',1200.25,'pending',0),
    (pending_lease,pending_unit,tenant_id,owner_id,today-70,NULL,1000,'active',850,'pending',0),
    (ending_lease,ending_unit,tenant_id,owner_id,today-90,NULL,1000,'active',1000,'pending',0),
    (former_lease,former_unit,tenant_id,owner_id,today-180,today-60,1000,'expired',550,'partially_refunded',125),
    (utility_lease,utility_unit,tenant_id,owner_id,today-90,NULL,1000,'active',240,'pending',0),
    (draft_lease,draft_unit,tenant_id,owner_id,today+10,NULL,1000,'pending_signature',490,'pending',0);
  INSERT INTO public.payments(lease_id,amount,payment_type,payment_method,payment_date,status)
  VALUES (pending_lease,850,'deposit','bank',today,'pending');
  groups := groups + 1;

  SET LOCAL ROLE service_role;
  IF public.get_lease_deposit_checkout(renter_id,main_lease)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.get_lease_deposits(foreign_owner,'landlord',main_lease) IS NOT NULL
    OR public.get_lease_deposits(other_renter,'tenant',main_lease) IS NOT NULL
    OR public.get_lease_deposit_checkout(renter_id,pending_lease)->>'review_reason' IS DISTINCT FROM 'legacy_payment'
    OR public.get_lease_deposit_checkout(renter_id,draft_lease)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.get_lease_deposit_receipt(renter_id,former_lease) IS NOT NULL THEN
    RAISE EXCEPTION 'Private scopes, unsigned lease, or legacy deposit guards failed';
  END IF;
  result := public.get_lease_deposits(owner_id,'landlord');
  IF result->>'count' IS DISTINCT FROM '6'
    OR result->'held_totals' IS DISTINCT FROM '[{"currency":"USD","held":425}]'::jsonb
    OR (result->'rows' @> jsonb_build_array(jsonb_build_object('lease_id',former_lease,'status','partially_refunded',
      'amount',550,'held',425,'refunded',125,'currency','USD','receipt',NULL,'paid_on',NULL,'can_check',false))) IS NOT TRUE
    OR (result->'rows' @> jsonb_build_array(jsonb_build_object('lease_id',pending_lease,'status','review','can_check',false))) IS NOT TRUE
    THEN RAISE EXCEPTION 'Historical data or grouped balances were untrustworthy: %',result; END IF;
  RESET ROLE;
  INSERT INTO public.landlord_palpluss_channels(landlord_id,channel_id,enabled,verified_at)
  VALUES (owner_id,channel_id,true,statement_timestamp());
  SET LOCAL ROLE service_role;
  IF public.get_lease_deposits(renter_id,'tenant',main_lease)->'rows'->0->>'can_pay' IS DISTINCT FROM 'true'
    OR public.get_lease_deposit_checkout(renter_id,main_lease)->>'outcome' IS DISTINCT FROM 'available'
    OR public.get_lease_deposits(renter_id,'tenant',draft_lease)->'rows'->0->>'can_pay' IS DISTINCT FROM 'false'
    OR public.prepare_lease_deposit_payment(renter_id,pending_lease,850,'254712345678')->>'outcome' IS DISTINCT FROM 'review'
    OR public.prepare_lease_deposit_payment(other_renter,main_lease,1200.25,'254712345678') IS NOT NULL
    OR public.prepare_lease_deposit_payment(renter_id,main_lease,1201,'254712345678')->>'outcome' IS DISTINCT FROM 'price_changed' THEN
    RAISE EXCEPTION 'Pre-move-in, draft, exact amount or legacy duplicate exclusion was incorrect';
  END IF;
  result := public.prepare_lease_deposit_payment(renter_id,main_lease,1200.25,'254712345678');
  main_attempt := (result->>'attempt_id')::uuid;
  main_reference := result->>'merchant_reference';
  IF result->>'outcome' IS DISTINCT FROM 'created' OR main_reference !~ '^D[A-F0-9]{11}$'
    OR result->>'invoice_id' IS DISTINCT FROM main_lease::text
    OR public.prepare_lease_deposit_payment(renter_id,main_lease,1200.25,'254712345678')->>'attempt_id' IS DISTINCT FROM main_attempt::text
    OR public.get_lease_deposits(renter_id,'tenant',main_lease)->'rows'->0->>'can_check' IS DISTINCT FROM 'true'
    OR public.apply_lease_deposit_payment(main_reference,main_transaction,gen_random_uuid(),1200.25,'KES','SUCCESS',
      'DEPPAY0001',statement_timestamp())->>'outcome' IS DISTINCT FROM 'mismatch' THEN
    RAISE EXCEPTION 'A second prompt or wrong Palpluss channel was accepted';
  END IF;
  RESET ROLE;
  BEGIN
    INSERT INTO public.payments(lease_id,amount,payment_type,payment_method,payment_date,status)
    VALUES (main_lease,1200.25,'deposit','cash',today,'confirmed');
    RAISE EXCEPTION 'Ordinary legacy entries bypassed the in-flight payment reservation';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE public.lease_deposit_payment_attempts SET created_at = statement_timestamp()-interval '20 minutes'
  WHERE id = main_attempt;
  SET LOCAL ROLE service_role;
  result := public.get_lease_deposit_checkout(renter_id,main_lease);
  IF result->>'status' IS DISTINCT FROM 'review' OR result->>'review_reason' IS DISTINCT FROM 'unknown_start'
    OR result->>'phone' IS NOT NULL THEN RAISE EXCEPTION 'Unknown initiation was not surfaced safely: %',result; END IF;
  result := public.claim_due_lease_deposit_payment_polls();
  IF (result @> jsonb_build_array(jsonb_build_object('attempt_id',main_attempt,'merchant_reference',main_reference,
    'provider_transaction_id',NULL,'phone',NULL,'review_reason','unknown_start'))) IS NOT TRUE THEN
    RAISE EXCEPTION 'Batch recovery did not claim the original unknown prompt: %',result;
  END IF;
  RESET ROLE;
  UPDATE public.lease_deposit_payment_attempts SET last_poll_at = statement_timestamp()-interval '1 minute' WHERE id = main_attempt;
  SET LOCAL ROLE service_role;
  result := public.claim_lease_deposit_payment_poll(renter_id,main_lease);
  IF result->>'outcome' IS DISTINCT FROM 'claimed' OR result->>'attempt_id' IS DISTINCT FROM main_attempt::text
    OR public.claim_lease_deposit_payment_poll(renter_id,main_lease)->>'outcome' IS DISTINCT FROM 'waiting' THEN
    RAISE EXCEPTION 'Tenant recovery chose the wrong prompt or ignored cooldown: %',result;
  END IF;
  groups := groups + 1;

  result := public.apply_lease_deposit_payment(main_reference,main_transaction,channel_id,1200.25,'KES','SUCCESS','DEPPAY0001',NULL);
  IF result->>'outcome' IS DISTINCT FROM 'missing_evidence' OR public.get_lease_deposit_receipt(renter_id,main_lease) IS NOT NULL
  THEN RAISE EXCEPTION 'A provider status without verified timestamp created a receipt'; END IF;
  result := public.apply_lease_deposit_payment(main_reference,main_transaction,channel_id,1200.25,'KES','SUCCESS','DEPPAY0001',statement_timestamp());
  IF result->>'outcome' IS DISTINCT FROM 'posted' OR result->>'receipt' IS DISTINCT FROM 'DEPPAY0001'
    OR result->>'paid_on' IS DISTINCT FROM today::text THEN RAISE EXCEPTION 'Verified deposit did not post: %',result; END IF;
  result := public.bind_lease_deposit_payment(main_attempt,main_transaction,main_reference,channel_id,1200.25,'KES');
  IF result->>'outcome' IS DISTINCT FROM 'bound' OR result->>'status' IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'Late bind changed verified replay outcome: %',result;
  END IF;
  result := public.apply_lease_deposit_payment(main_reference,main_transaction,channel_id,1200.25,'KES','REVERSED');
  IF result->>'outcome' IS DISTINCT FROM 'already_paid' THEN RAISE EXCEPTION 'Generic reversal erased confirmed funds'; END IF;
  result := public.get_lease_deposits(owner_id,'landlord',main_lease);
  IF result->'rows'->0->>'status' IS DISTINCT FROM 'held' OR result->'rows'->0->>'needs_review' IS DISTINCT FROM 'true'
    OR result->'rows'->0->>'can_pay' IS DISTINCT FROM 'false'
    OR (result->>'held_total')::numeric IS DISTINCT FROM 1200.25
    OR public.get_lease_deposit_receipt(owner_id,main_lease) IS DISTINCT FROM public.get_lease_deposit_receipt(renter_id,main_lease)
    OR public.get_lease_deposit_receipt(foreign_owner,main_lease) IS NOT NULL
    OR public.get_landlord_erits_collections(owner_id,current_month)->>'count' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'Deposit received, receipt scope, or nonrent ledger was incorrect: %',result;
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.payments AS payment WHERE payment.lease_id = fixture.main_lease
      AND payment.payment_type = 'deposit' AND payment.mpesa_receipt = 'DEPPAY0001' AND payment.period_month IS NULL
      AND payment.amount = 1200.25 AND payment.payment_date = today AND payment.status = 'confirmed') <> 1
    OR (SELECT deposit_status FROM public.leases WHERE id = main_lease) IS DISTINCT FROM 'held' THEN
    RAISE EXCEPTION 'Verified settlement did not create exactly one confirmed deposit and atomic held state';
  END IF;
  BEGIN
    UPDATE public.payments SET payment_type = 'rent',amount = 1 WHERE mpesa_receipt = 'DEPPAY0001';
    RAISE EXCEPTION 'Confirmed deposit evidence could become rent';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.leases SET deposit_status = 'refunded' WHERE id = main_lease;
    RAISE EXCEPTION 'Confirmed deposit could be marked refunded without evidence';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.payments(lease_id,amount,payment_type,payment_method,payment_date,status)
    VALUES (main_lease,100,'deposit_refund','cash',today,'confirmed');
    RAISE EXCEPTION 'An ordinary ledger write refunded a verified deposit';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.payments(lease_id,amount,payment_type,payment_method,payment_date,status,mpesa_receipt)
    VALUES (ending_lease,1000,'rent','mpesa',today,'confirmed',' deppay0001 ');
    RAISE EXCEPTION 'Verified deposit evidence could be claimed on rent ledger';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_rent_payment_attempts(lease_id,actor_id,landlord_id,merchant_reference,channel_id,
      period_year,period_month,amount,status,provider_transaction_id)
    VALUES (ending_lease,renter_id,owner_id,'R0000000D0A1',channel_id,extract(year FROM current_month),
      extract(month FROM current_month),1000,'pending',main_transaction);
    RAISE EXCEPTION 'An existing security deposit transaction could be bound as rent';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  groups := groups + 1;

  SET LOCAL ROLE service_role;
  result := public.prepare_lease_deposit_payment(renter_id,ending_lease,1000,'254712345678');
  late_attempt := (result->>'attempt_id')::uuid;
  result := public.fail_lease_deposit_payment_start(late_attempt);
  IF result->>'outcome' IS DISTINCT FROM 'failed' THEN RAISE EXCEPTION 'Definitively failed prompt did not close'; END IF;
  result := public.get_lease_deposit_checkout(renter_id,ending_lease);
  IF result->>'outcome' IS DISTINCT FROM 'available' OR result->>'status' IS DISTINCT FROM 'failed'
    OR result->>'attempt_id' IS DISTINCT FROM late_attempt::text THEN
    RAISE EXCEPTION 'Eligible retry lost the terminal status of the same scoped attempt: %',result;
  END IF;
  result := public.prepare_lease_deposit_payment(renter_id,ending_lease,1000,'254712345678');
  IF result->>'outcome' IS DISTINCT FROM 'created' OR result->>'attempt_id' IS NOT DISTINCT FROM late_attempt::text THEN
    RAISE EXCEPTION 'Definitively failed attempt blocked an eligible retry or was reused: %',result;
  END IF;
  late_attempt := (result->>'attempt_id')::uuid;
  late_reference := result->>'merchant_reference';
  RESET ROLE;
  UPDATE public.leases SET status = 'terminated',end_date = today,terminated_at = statement_timestamp() WHERE id = ending_lease;
  SET LOCAL ROLE service_role;
  result := public.apply_lease_deposit_payment(late_reference,late_transaction,channel_id,1000,'KES','SUCCESS','DEPPAY0002',statement_timestamp());
  IF result->>'outcome' IS DISTINCT FROM 'review' OR result->>'review_reason' IS DISTINCT FROM 'lease_changed'
    OR result->>'receipt' IS NOT NULL OR public.get_lease_deposit_receipt(renter_id,ending_lease) IS NOT NULL THEN
    RAISE EXCEPTION 'Lifecycle drift was incorrectly posted or exposed as a confirmed receipt: %',result;
  END IF;
  RESET ROLE;
  IF (SELECT observed_receipt FROM public.lease_deposit_payment_attempts WHERE id = late_attempt) IS DISTINCT FROM 'DEPPAY0002'
    OR (SELECT deposit_status FROM public.leases WHERE id = ending_lease) IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'Verified evidence for the drifted lease was lost or marked held';
  END IF;
  groups := groups + 1;

  SET LOCAL ROLE service_role;
  utility_invoice := (public.issue_utility_invoice(owner_id,utility_lease,'water',current_month,today,'{"amount":240}')->>'id')::uuid;
  result := public.prepare_utility_payment(renter_id,utility_invoice,240,'254712345678');
  utility_attempt := (result->>'attempt_id')::uuid;
  utility_reference := result->>'merchant_reference';
  IF public.bind_utility_payment(utility_attempt,main_transaction,utility_reference,channel_id,240,'KES')->>'outcome' IS DISTINCT FROM 'mismatch' THEN
    RAISE EXCEPTION 'Utility could bind an already captured deposit transaction';
  END IF;
  result := public.apply_utility_payment(utility_reference,utility_transaction,channel_id,240,'KES','SUCCESS','UTILDP0001',statement_timestamp());
  IF result->>'outcome' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'Neighbor utility settlement no longer works: %',result; END IF;
  result := public.prepare_lease_deposit_payment(renter_id,utility_lease,240,'254712345678');
  conflict_attempt := (result->>'attempt_id')::uuid;
  conflict_reference := result->>'merchant_reference';
  IF public.bind_lease_deposit_payment(conflict_attempt,utility_transaction,conflict_reference,channel_id,240,'KES')->>'outcome'
      IS DISTINCT FROM 'mismatch' THEN RAISE EXCEPTION 'Deposit could bind an already captured utility transaction'; END IF;
  result := public.apply_lease_deposit_payment(conflict_reference,deposit_transaction,channel_id,240,'KES','SUCCESS','UTILDP0001',statement_timestamp());
  IF result->>'review_reason' IS DISTINCT FROM 'receipt_conflict'
    OR public.get_lease_deposit_receipt(renter_id,utility_lease) IS NOT NULL THEN
    RAISE EXCEPTION 'A utility receipt was reused for security deposit: %',result;
  END IF;
  RESET ROLE;
  UPDATE public.tenants SET user_id = other_renter WHERE id = tenant_id;
  SET LOCAL ROLE service_role;
  IF public.get_lease_deposit_receipt(other_renter,main_lease) IS NOT NULL
    OR public.get_lease_deposit_receipt(renter_id,main_lease) IS NOT NULL
    OR public.get_lease_deposit_checkout(other_renter,main_lease)->>'receipt' IS NOT NULL
    OR public.get_lease_deposit_receipt(owner_id,main_lease)->>'receipt' IS DISTINCT FROM 'DEPPAY0001' THEN
    RAISE EXCEPTION 'Tenant replacement disclosed old receipt or hid authorized owner evidence';
  END IF;
  RESET ROLE;
  groups := groups + 1;
  RAISE EXCEPTION 'LEASE_DEPOSIT_PAYMENTS_RESULT pass=% fail=0',groups;
END
$test$;
