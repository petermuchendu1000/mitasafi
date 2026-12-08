DO $test$
<<fixture>>
DECLARE
  owner_id uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  other_renter uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  building_id uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  channel_id uuid := gen_random_uuid();
  transaction_id uuid := gen_random_uuid();
  retry_transaction_id uuid := gen_random_uuid();
  aged_transaction_id uuid := gen_random_uuid();
  duplicate_id uuid := gen_random_uuid();
  today constant date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  current_month constant date := date_trunc('month',today)::date;
  prior_month constant date := (current_month - interval '1 month')::date;
  water uuid;
  garbage uuid;
  replacement uuid;
  electricity uuid;
  internet uuid;
  attempt_id uuid;
  retry_attempt_id uuid;
  reference text;
  retry_reference text;
  first_payment jsonb;
  result jsonb;
  groups integer := 0;
BEGIN
  IF has_function_privilege('authenticated','public.get_utility_invoices(uuid,text,integer,integer,uuid)','EXECUTE')
    OR has_function_privilege('anon','public.get_utility_receipt(uuid,uuid)','EXECUTE')
    OR has_function_privilege('service_role','public.utility_lease_scope(uuid)','EXECUTE')
    OR has_table_privilege('service_role','public.utility_payment_attempts','SELECT,INSERT,UPDATE,DELETE')
    OR NOT has_function_privilege('service_role','public.prepare_utility_payment(uuid,uuid,numeric,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Utility services or provider evidence have unsafe grants';
  END IF;

  INSERT INTO auth.users(id,email) VALUES (owner_id,'utility-owner@test.invalid'),(other_owner,'utility-other-owner@test.invalid'),
    (renter_id,'utility-renter@test.invalid'),(other_renter,'utility-other-renter@test.invalid');
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (owner_id,other_owner,renter_id,other_renter);
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true),(other_owner,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone)
    VALUES (tenant_id,owner_id,renter_id,'Utility renter','+12025550142');
  INSERT INTO public.buildings(id,landlord_id,name,building_type,address,area)
    VALUES (building_id,owner_id,'Sun Court','apartment','Sample address','Sample area');
  INSERT INTO public.units (id,building_id,landlord_id,unit_number,unit_type,monthly_rent,currency)
    VALUES (unit_id,building_id,owner_id,'A2','1br',1000,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
    VALUES (lease_id,unit_id,tenant_id,owner_id,prior_month-1,1000,'active');
  groups := groups + 1;

  SET LOCAL ROLE service_role;
  IF public.issue_utility_invoice(other_owner,lease_id,'water',prior_month,today,'{"amount":100}') ->>'outcome' <> 'unavailable'
    OR public.issue_utility_invoice(owner_id,lease_id,'water',prior_month,today,'{"previous":10,"current":9,"rate":1}') ->>'outcome' <> 'invalid'
    OR public.issue_utility_invoice(owner_id,lease_id,'water',prior_month,today,'{"previous":0,"current":1.0009,"rate":10}') ->>'outcome' <> 'invalid'
    OR public.issue_utility_invoice(owner_id,lease_id,'internet',prior_month,today,'{"previous":0,"current":4,"rate":10}') ->>'outcome' <> 'invalid'
    OR public.issue_utility_invoice(owner_id,lease_id,'water',prior_month,prior_month-1,'{"amount":100}') ->>'outcome' <> 'invalid'
    OR public.issue_utility_invoice(owner_id,lease_id,'water',prior_month,today,'{"amount":100.001}') ->>'outcome' <> 'invalid'
    OR public.issue_utility_invoice(owner_id,lease_id,'water',(current_month+interval '1 month')::date,
      today+45,'{"amount":100}') ->>'outcome' <> 'invalid'
  THEN RAISE EXCEPTION 'Cross-owner issue, invalid prices, meter readings or periods accepted'; END IF;

  result := public.issue_utility_invoice(owner_id,lease_id,'water',prior_month,today,'{"previous":10.001,"current":12.006,"rate":50.25}');
  water := (result->>'id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'issued'
    OR public.issue_utility_invoice(owner_id,lease_id,'water',prior_month,today,
      '{"rate":50.250,"current":12.006,"previous":10.001}') ->>'outcome' IS DISTINCT FROM 'duplicate'
    OR public.issue_utility_invoice(owner_id,lease_id,'water',prior_month,today,'{"amount":100}') ->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.get_utility_checkout(renter_id,water)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.get_utility_checkout(other_renter,water) IS NOT NULL
    OR public.get_utility_invoices(other_owner,'landlord',25,0,lease_id) IS NOT NULL
    OR public.get_utility_invoices(other_renter,'tenant',25,0,lease_id) IS NOT NULL
    OR public.get_utility_invoices(other_owner,'landlord')->>'count' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'Invoice uniqueness or initial scope failed: %',result;
  END IF;
  result := public.get_utility_invoices(owner_id,'landlord',25,0,lease_id);
  IF result->'eligible_leases'->0->>'id' IS DISTINCT FROM lease_id::text
    OR result->'rows'->0->>'unit_label' IS DISTINCT FROM 'Sun Court · A2'
    OR (result->'rows'->0->>'amount')::numeric IS DISTINCT FROM 100.75
    OR (result->'rows'->0->>'current')::numeric IS DISTINCT FROM 12.006
    OR result->'rows'->0->>'period' IS DISTINCT FROM to_char(prior_month,'YYYY-MM') THEN
    RAISE EXCEPTION 'Meter terms, lease labels or invoice page were incorrect: %',result;
  END IF;
  groups := groups + 1;

  garbage := (public.issue_utility_invoice(owner_id,lease_id,'garbage',current_month,today,'{"amount":375}')->>'id')::uuid;
  IF public.void_utility_invoice(other_owner,garbage)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.void_utility_invoice(owner_id,garbage)->>'outcome' IS DISTINCT FROM 'void'
    OR public.void_utility_invoice(owner_id,garbage)->>'outcome' IS DISTINCT FROM 'void' THEN
    RAISE EXCEPTION 'An unpaid invoice could not be voided idempotently';
  END IF;
  replacement := (public.issue_utility_invoice(owner_id,lease_id,'garbage',current_month,today,'{"amount":425}')->>'id')::uuid;
  IF replacement IS NULL OR replacement = garbage OR public.get_utility_invoices(renter_id,'tenant')->>'count' IS DISTINCT FROM '3' THEN
    RAISE EXCEPTION 'Voiding should preserve history and permit one corrected invoice';
  END IF;
  RESET ROLE;
  INSERT INTO public.landlord_palpluss_channels(landlord_id,channel_id,enabled,verified_at)
    VALUES (owner_id,channel_id,true,statement_timestamp());
  SET LOCAL ROLE service_role;
  IF public.prepare_utility_payment(renter_id,water,100,'254712345678')->>'outcome' IS DISTINCT FROM 'price_changed'
    OR public.prepare_utility_payment(other_renter,water,100.75,'254712345678') IS NOT NULL
    OR public.prepare_utility_payment(renter_id,garbage,375,'254712345678')->>'outcome' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'Changed price, foreign checkout or void guard failed';
  END IF;
  first_payment := public.prepare_utility_payment(renter_id,water,100.75,'254712345678');
  attempt_id := (first_payment->>'attempt_id')::uuid;
  reference := first_payment->>'merchant_reference';
  IF first_payment->>'outcome' IS DISTINCT FROM 'created' OR reference !~ '^U[A-F0-9]{11}$'
    OR public.prepare_utility_payment(renter_id,water,100.75,'254712345678')->>'attempt_id' IS DISTINCT FROM attempt_id::text
    OR public.void_utility_invoice(owner_id,water)->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.apply_utility_payment(reference,transaction_id,gen_random_uuid(),100.75,'KES','SUCCESS','UTILPAY001',
      statement_timestamp())->>'outcome' IS DISTINCT FROM 'mismatch' THEN
    RAISE EXCEPTION 'Checkout did not hold the exact trusted payment identity';
  END IF;
  groups := groups + 1;

  IF public.apply_utility_payment(reference,transaction_id,channel_id,100.75,'KES','SUCCESS','UTILPAY001',NULL)
      ->>'outcome' IS DISTINCT FROM 'missing_evidence'
    OR public.prepare_utility_payment(renter_id,water,100.75,'254712345678')->>'outcome' IS DISTINCT FROM 'review'
    OR public.get_utility_receipt(renter_id,water) IS NOT NULL THEN
    RAISE EXCEPTION 'A claimed success without a verified timestamp did not hold for recovery';
  END IF;
  RESET ROLE;
  UPDATE public.utility_payment_attempts SET created_at = statement_timestamp() - interval '1 minute'
  WHERE id = (first_payment->>'attempt_id')::uuid;
  SET LOCAL ROLE service_role;
  IF public.claim_utility_payment_poll(other_renter,water) IS NOT NULL
    OR public.claim_utility_payment_poll(renter_id,water)->>'outcome' IS DISTINCT FROM 'claimed'
    OR public.claim_utility_payment_poll(renter_id,water)->>'outcome' IS DISTINCT FROM 'waiting'
    OR jsonb_array_length(public.claim_due_utility_payment_polls()) <> 0 THEN
    RAISE EXCEPTION 'Recovery claims were not authorized or throttled';
  END IF;

  result := public.apply_utility_payment(reference,transaction_id,channel_id,100.75,'KES','SUCCESS','UTILPAY001',statement_timestamp());
  IF result->>'outcome' IS DISTINCT FROM 'posted' OR result->>'paid_on' IS DISTINCT FROM today::text
    OR result->>'receipt' IS DISTINCT FROM 'UTILPAY001' OR result->>'phone' IS NOT NULL THEN
    RAISE EXCEPTION 'Verified evidence did not post exactly: %',result;
  END IF;
  result := public.bind_utility_payment(attempt_id,transaction_id,reference,channel_id,100.75,'KES');
  IF result->>'outcome' IS DISTINCT FROM 'bound' THEN
    RAISE EXCEPTION 'An authenticated callback could not arrive before bind: %',result;
  END IF;
  result := public.apply_utility_payment(reference,transaction_id,channel_id,100.75,'KES','SUCCESS','UTILPAY001',statement_timestamp());
  IF result->>'outcome' IS DISTINCT FROM 'already_paid' THEN
    RAISE EXCEPTION 'A duplicate callback tried to reapply proven evidence: %',result;
  END IF;
  result := public.apply_utility_payment(reference,transaction_id,channel_id,100.75,'KES','REVERSED');
  IF result->>'outcome' IS DISTINCT FROM 'already_paid' THEN
    RAISE EXCEPTION 'A generic reversal erased a verified receipt: %',result;
  END IF;
  result := public.get_utility_invoices(renter_id,'tenant',25,0,lease_id);
  IF public.get_utility_receipt(owner_id,water) IS DISTINCT FROM public.get_utility_receipt(renter_id,water)
    OR public.get_utility_receipt(other_owner,water) IS NOT NULL
    OR (result->'rows' @> jsonb_build_array(jsonb_build_object('id',water,'status','paid','needs_review',true))) IS NOT TRUE THEN
    RAISE EXCEPTION 'Receipt access or provider review display was wrong: %',result;
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.payments AS payment WHERE payment.lease_id = fixture.lease_id AND mpesa_receipt = 'UTILPAY001'
      AND payment_type = 'water' AND amount = 100.75) <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one non-rent ledger payment from verified utility evidence';
  END IF;
  groups := groups + 1;

  BEGIN
    INSERT INTO public.payments(lease_id,amount,payment_type,payment_method,payment_date,status,mpesa_receipt)
    VALUES (lease_id,100.75,'rent','mpesa',today,'confirmed',' utilpay001 ');
    RAISE EXCEPTION 'Utility payment receipt could also be claimed as rent';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.payments SET payment_type = 'rent',amount = amount + 1,updated_at = statement_timestamp()
    WHERE mpesa_receipt = 'UTILPAY001';
    RAISE EXCEPTION 'A recorded utility ledger row could be relabeled or re-priced';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    DELETE FROM public.payments WHERE mpesa_receipt = 'UTILPAY001';
    RAISE EXCEPTION 'A recorded utility ledger row was removable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO public.payments (id,lease_id,amount,payment_date,status,payment_type,payment_method,mpesa_receipt)
  VALUES (duplicate_id,lease_id,216,today,'confirmed','rent','mpesa','UTILPAY002');
  SET LOCAL ROLE service_role;
  IF public.get_landlord_erits_collections(owner_id,current_month)->>'count' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'Utility payments were incorrectly included as rent in eRITS';
  END IF;
  electricity := (public.issue_utility_invoice(owner_id,lease_id,'electricity',current_month,today,'{"amount":216}')->>'id')::uuid;
  result := public.prepare_utility_payment(renter_id,electricity,216,'254712345678');
  retry_attempt_id := (result->>'attempt_id')::uuid;
  retry_reference := result->>'merchant_reference';
  IF public.bind_utility_payment(retry_attempt_id,transaction_id,retry_reference,channel_id,216,'KES')->>'outcome' <> 'mismatch'
    OR public.apply_utility_payment(retry_reference,retry_transaction_id,channel_id,216,'KES','SUCCESS','UTILPAY002',
      statement_timestamp())->>'outcome' IS DISTINCT FROM 'review'
    OR public.get_utility_receipt(renter_id,electricity) IS NOT NULL
    OR public.void_utility_invoice(owner_id,electricity)->>'outcome' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Conflicting provider ID or existing rent receipt was reused';
  END IF;
  RESET ROLE;
  groups := groups + 1;

  SET LOCAL ROLE service_role;
  result := public.prepare_utility_payment(renter_id,replacement,425,'254712345678');
  retry_attempt_id := (result->>'attempt_id')::uuid;
  retry_reference := result->>'merchant_reference';
  RESET ROLE;
  UPDATE public.utility_payment_attempts SET created_at = statement_timestamp() - interval '20 minutes'
  WHERE id = retry_attempt_id;
  SET LOCAL ROLE service_role;
  result := public.get_utility_checkout(renter_id,replacement);
  IF result->>'status' IS DISTINCT FROM 'review' OR result->>'review_reason' IS DISTINCT FROM 'unknown_start'
    OR public.prepare_utility_payment(renter_id,replacement,425,'254712345678')->>'attempt_id' IS DISTINCT FROM retry_attempt_id::text
    OR public.void_utility_invoice(owner_id,replacement)->>'outcome' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'An aged unresolved initiation was not held in recoverable review: %',result;
  END IF;
  result := public.claim_due_utility_payment_polls();
  IF NOT (result @> jsonb_build_array(jsonb_build_object('attempt_id',retry_attempt_id,'status','review',
      'provider_transaction_id',NULL,'review_reason','unknown_start','phone',NULL))) THEN
    RAISE EXCEPTION 'Scheduled lookup changed the reference or retained a phone on aged initiation: %',result;
  END IF;
  RESET ROLE;
  UPDATE public.utility_payment_attempts SET last_poll_at = statement_timestamp() - interval '1 minute'
  WHERE id = retry_attempt_id;
  SET LOCAL ROLE service_role;
  result := public.claim_utility_payment_poll(renter_id,replacement);
  IF result->>'outcome' IS DISTINCT FROM 'claimed' OR result->>'merchant_reference' IS DISTINCT FROM retry_reference
    OR result->>'review_reason' IS DISTINCT FROM 'unknown_start' OR result->>'provider_transaction_id' IS NOT NULL THEN
    RAISE EXCEPTION 'The renter could not safely check the original unknown prompt: %',result;
  END IF;
  result := public.bind_utility_payment(retry_attempt_id,aged_transaction_id,retry_reference,channel_id,425,'KES');
  IF result->>'outcome' IS DISTINCT FROM 'bound' OR result->>'status' IS DISTINCT FROM 'pending'
    OR result->>'review_reason' IS NOT NULL THEN
    RAISE EXCEPTION 'An exact late authenticated initiation could not be bound: %',result;
  END IF;
  result := public.apply_utility_payment(retry_reference,aged_transaction_id,channel_id,425,'KES','SUCCESS',
    'UTILPAY003',statement_timestamp());
  IF result->>'outcome' IS DISTINCT FROM 'posted' THEN
    RAISE EXCEPTION 'An exact recovered utility transfer did not post: %',result;
  END IF;
  RESET ROLE;
  groups := groups + 1;

  SET LOCAL ROLE service_role;
  internet := (public.issue_utility_invoice(owner_id,lease_id,'internet',current_month,today,'{"amount":90}')->>'id')::uuid;
  result := public.prepare_utility_payment(renter_id,internet,90,'254712345678');
  retry_attempt_id := (result->>'attempt_id')::uuid;
  retry_reference := result->>'merchant_reference';
  IF public.fail_utility_payment_start(retry_attempt_id)->>'outcome' IS DISTINCT FROM 'failed'
    OR public.void_utility_invoice(owner_id,internet)->>'outcome' IS DISTINCT FROM 'void'
    OR public.apply_utility_payment(retry_reference,gen_random_uuid(),channel_id,90,'KES','SUCCESS','UTILPAY009',
      statement_timestamp())->>'outcome' IS DISTINCT FROM 'review'
    OR public.get_utility_receipt(renter_id,internet) IS NOT NULL THEN
    RAISE EXCEPTION 'A void invoice falsely settled after a definitive failed initiation';
  END IF;
  RESET ROLE;
  UPDATE public.tenants SET user_id = other_renter WHERE id = tenant_id;
  SET LOCAL ROLE service_role;
  IF public.get_utility_receipt(renter_id,water) IS NOT NULL OR public.get_utility_receipt(other_renter,water) IS NOT NULL
    OR public.get_utility_checkout(other_renter,replacement) IS NOT NULL
    OR public.get_utility_receipt(owner_id,water)->>'receipt' IS DISTINCT FROM 'UTILPAY001' THEN
    RAISE EXCEPTION 'A linked tenant change disclosed receipts or removed authorized owner history';
  END IF;
  RESET ROLE;
  groups := groups + 1;

  RAISE EXCEPTION 'UTILITY_INVOICES_RESULT pass=% fail=0',groups;
END
$test$;
