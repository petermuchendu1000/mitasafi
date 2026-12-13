DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  foreign_owner uuid := gen_random_uuid();
  foreign_renter uuid := gen_random_uuid();
  tenant_id_fixture uuid := gen_random_uuid();
  lease_fixture uuid := gen_random_uuid();
  large_lease uuid := gen_random_uuid();
  unit_fixture uuid := gen_random_uuid();
  large_unit uuid := gen_random_uuid();
  channel uuid := gen_random_uuid();
  bill uuid;
  large_bill uuid;
  first_attempt uuid;
  second_attempt uuid;
  first_reference text;
  second_reference text;
  transaction_one uuid := gen_random_uuid();
  transaction_two uuid := gen_random_uuid();
  observed_at constant timestamptz := statement_timestamp();
  today constant date := (observed_at AT TIME ZONE 'Africa/Nairobi')::date;
  nairobi_midnight constant timestamptz := today::timestamp AT TIME ZONE 'Africa/Nairobi';
  paid_after_midnight constant timestamptz := nairobi_midnight + interval '5 seconds';
  period_start_date constant date := date_trunc('month', today::timestamp)::date;
  period_year_value constant integer := EXTRACT(YEAR FROM today);
  period_month_value constant integer := EXTRACT(MONTH FROM today);
  first_receipt constant text := 'PARTRENT01';
  second_receipt constant text := 'PARTRENT02';
  verdict jsonb;
  document jsonb;
  passed integer := 0;
BEGIN
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  IF has_table_privilege('anon', 'public.tenant_rent_receipts', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated', 'public.tenant_rent_receipts', 'SELECT,INSERT,UPDATE,DELETE')
    OR NOT has_table_privilege('service_role', 'public.tenant_rent_receipts', 'SELECT')
    OR has_table_privilege('service_role', 'public.tenant_rent_receipts', 'INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role', 'public.tenant_rent_payment_events', 'INSERT,UPDATE,DELETE')
    OR has_function_privilege('authenticated', 'public.get_tenant_rent_payment_receipt(uuid,uuid)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.prepare_tenant_rent_bill_payment(uuid,uuid,integer,integer,uuid,numeric,numeric,text)', 'EXECUTE')
    OR has_function_privilege('service_role', 'public.apply_tenant_rent_payment_evidence(uuid,text,text,numeric,text,text,timestamptz,uuid)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.get_tenant_rent_payment_receipt(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Verified rent evidence or its private reconciliation implementation was granted incorrectly';
  END IF;
  passed := passed + 1;

  INSERT INTO auth.users (id,email) VALUES (owner_id,'partial-owner@test.invalid'),
    (renter_id,'partial-renter@test.invalid'), (foreign_owner,'partial-other-owner@test.invalid'),
    (foreign_renter,'partial-other-renter@test.invalid');
  INSERT INTO public.profiles (id,email) SELECT id,email FROM auth.users
  WHERE id IN (owner_id,renter_id,foreign_owner,foreign_renter);
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (owner_id,'landlord',true),(foreign_owner,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone)
  VALUES (tenant_id_fixture,owner_id,renter_id,'Rent receipt test tenant','+12025550177');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency)
  VALUES (unit_fixture,owner_id,'T1','1br',10000.25,'KES'),(large_unit,owner_id,'T2','1br',10000000.25,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
  VALUES (lease_fixture,unit_fixture,tenant_id_fixture,owner_id,today-20,10000.25,'active'),
    (large_lease,large_unit,tenant_id_fixture,owner_id,today-20,10000000.25,'active');
  INSERT INTO public.landlord_palpluss_channels (landlord_id,channel_id,enabled,verified_at)
  VALUES (owner_id,channel,true,observed_at);

  SET LOCAL ROLE service_role;
  PERFORM public.activate_landlord_rent_billing(owner_id,period_start_date);
  SELECT id INTO bill FROM public.rent_bills WHERE lease_id = lease_fixture AND period_start = period_start_date;
  SELECT id INTO large_bill FROM public.rent_bills WHERE lease_id = large_lease AND period_start = period_start_date;
  verdict := public.get_tenant_rent_bill_checkout(renter_id,lease_fixture);
  IF verdict->>'allow_partial_payment' IS DISTINCT FROM 'true' OR verdict->>'max_payment_amount' IS DISTINCT FROM '10000.25'
    OR verdict->>'bill_id' IS DISTINCT FROM bill::text OR bill IS NULL OR large_bill IS NULL THEN
    RAISE EXCEPTION 'Quote did not expose the selected issued bill and current policy: %', verdict;
  END IF;
  verdict := public.get_tenant_rent_bill_checkout(renter_id,large_lease);
  IF verdict->>'outcome' IS DISTINCT FROM 'available' OR (verdict->>'max_payment_amount')::numeric IS DISTINCT FROM 9999999.25 THEN
    RAISE EXCEPTION 'Splitting a bill above the provider cap did not retain payable remainder: %', verdict;
  END IF;
  IF public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,period_year_value,period_month_value,
      large_bill,10000.25,2000,'0712000020')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.prepare_tenant_rent_bill_payment(foreign_renter,lease_fixture,period_year_value,period_month_value,
      bill,10000.25,2000,'0712000020')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,period_year_value,period_month_value,
      bill,10000,2000,'0712000020')->>'outcome' IS DISTINCT FROM 'price_changed'
    OR public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,period_year_value,period_month_value,
      bill,10000.25,0.99,'0712000020')->>'outcome' IS DISTINCT FROM 'unsupported_amount'
    OR public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,period_year_value,period_month_value,
      bill,10000.25,10000,'0712000020')->>'outcome' IS DISTINCT FROM 'unsupported_amount' THEN
    RAISE EXCEPTION 'A foreign or stale bill, or a below-minimum remainder was accepted';
  END IF;
  RESET ROLE;
  passed := passed + 1;

  INSERT INTO public.landlord_settings (landlord_id,accept_partial_payment) VALUES (owner_id,false);
  SET LOCAL ROLE service_role;
  IF public.get_tenant_rent_bill_checkout(renter_id,large_lease)->>'outcome' IS DISTINCT FROM 'unsupported_amount'
    OR public.get_tenant_rent_bill_checkout(renter_id,lease_fixture)->>'allow_partial_payment' IS DISTINCT FROM 'false'
    OR public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,period_year_value,period_month_value,
      bill,10000.25,2000,'0712000020')->>'outcome' IS DISTINCT FROM 'partial_not_allowed' THEN
    RAISE EXCEPTION 'The server did not enforce the landlord setting';
  END IF;
  RESET ROLE;
  UPDATE public.landlord_settings SET accept_partial_payment = true WHERE landlord_id = owner_id;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  verdict := public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,period_year_value,period_month_value,
    bill,10000.25,2500.20,'0712000020');
  first_attempt := (verdict->>'attempt_id')::uuid;
  first_reference := verdict->>'merchant_reference';
  IF verdict->>'outcome' IS DISTINCT FROM 'created' OR verdict->>'requested_amount' IS DISTINCT FROM '2500.20'
    OR verdict->>'balance' IS DISTINCT FROM '10000.25' OR verdict->>'attempt_bill_id' IS DISTINCT FROM bill::text
    OR verdict->>'phone' IS DISTINCT FROM '254712000020' OR first_attempt IS NULL THEN
    RAISE EXCEPTION 'The provider amount was not exactly the requested part: %', verdict;
  END IF;
  verdict := public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,period_year_value,period_month_value,
    bill,10000.25,1500,'0712000021');
  IF verdict->>'outcome' IS DISTINCT FROM 'existing' OR verdict->>'attempt_id' IS DISTINCT FROM first_attempt::text
    OR verdict->>'requested_amount' IS DISTINCT FROM '2500.20' OR verdict ? 'phone'
    OR public.get_tenant_rent_payment_receipt(renter_id,first_attempt) IS NOT NULL THEN
    RAISE EXCEPTION 'An unresolved partial payment was duplicated or presented as settled: %', verdict;
  END IF;
  RESET ROLE;
  BEGIN
    UPDATE public.tenant_rent_payment_attempts SET bill_id = large_bill WHERE id = first_attempt;
    RAISE EXCEPTION 'An existing payment prompt could be moved to a different bill';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.tenant_rent_payment_attempts SET amount = 100 WHERE id = first_attempt;
    RAISE EXCEPTION 'An existing payment prompt amount could be changed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  passed := passed + 1;

  UPDATE public.tenant_rent_payment_attempts SET created_at = nairobi_midnight - interval '2 minutes'
  WHERE id = first_attempt;
  SET LOCAL ROLE service_role;
  verdict := public.apply_tenant_rent_payment(transaction_one,first_reference,'PENDING',2500.20,'KES',
    NULL,nairobi_midnight - interval '1 second',channel);
  IF verdict->>'status' IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'The prior-day pending evidence did not bind the attempt: %', verdict;
  END IF;
  verdict := public.apply_tenant_rent_payment(transaction_one,first_reference,'SUCCESS',2500.20,'KES',
    first_receipt,NULL,channel);
  IF verdict->>'outcome' IS DISTINCT FROM 'missing_evidence'
    OR verdict->>'status' IS DISTINCT FROM 'review'
    OR verdict->>'review_reason' IS DISTINCT FROM 'missing_evidence'
    OR public.get_tenant_rent_payment_receipt(renter_id,first_attempt) IS NOT NULL
    OR EXISTS (SELECT 1 FROM public.payments WHERE lease_id = lease_fixture)
    OR EXISTS (SELECT 1 FROM public.tenant_rent_payment_events WHERE attempt_id = first_attempt)
    OR public.claim_tenant_rent_payment_poll(renter_id,lease_fixture)->>'outcome' IS DISTINCT FROM 'claimed'
  THEN RAISE EXCEPTION 'Undated success did not stay eligible for recovery in review without a ledger write: %', verdict;
  END IF;
  RESET ROLE;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  verdict := public.apply_tenant_rent_payment(transaction_one,first_reference,'SUCCESS',2500.20,'KES',
    first_receipt,paid_after_midnight,channel);
  document := public.get_tenant_rent_payment_receipt(renter_id,first_attempt);
  IF verdict->>'outcome' IS DISTINCT FROM 'posted' OR document->>'receipt' IS DISTINCT FROM first_receipt
    OR document->>'paid_on' IS DISTINCT FROM today::text OR document->>'bill_id' IS DISTINCT FROM bill::text
    OR (document->>'amount')::numeric IS DISTINCT FROM 2500.20
    OR document ? 'phone' OR document ? 'provider_transaction_id' OR document ? 'merchant_reference'
    OR public.get_tenant_rent_payment_receipt(owner_id,first_attempt) IS DISTINCT FROM document
    OR public.get_tenant_rent_payment_receipt(foreign_owner,first_attempt) IS NOT NULL
    OR public.get_tenant_rent_payment_receipt(foreign_renter,first_attempt) IS NOT NULL
    OR public.apply_tenant_rent_payment(transaction_one,first_reference,'SUCCESS',2500.20,'KES',
      first_receipt,paid_after_midnight,channel)->>'outcome' IS DISTINCT FROM 'already_paid'
    OR NOT EXISTS (SELECT 1 FROM public.payments WHERE lease_id = lease_fixture AND mpesa_receipt = first_receipt
      AND payment_date = today AND confirmed_at = paid_after_midnight)
    OR (SELECT count(*) FROM public.tenant_rent_receipts WHERE attempt_id = first_attempt) <> 1
    OR (SELECT count(*) FROM public.tenant_rent_payment_events WHERE attempt_id = first_attempt AND event_type = 'payment.confirmed') <> 1 THEN
    RAISE EXCEPTION 'The verified receipt and intent did not settle privately and exactly once: %, %', verdict, document;
  END IF;
  IF (public.get_tenant_rent_bill_checkout(renter_id,lease_fixture)->>'amount')::numeric IS DISTINCT FROM 7500.05 THEN
    RAISE EXCEPTION 'The partial receipt did not reduce this exact bill by the actual amount';
  END IF;
  RESET ROLE;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  IF public.apply_tenant_rent_payment(transaction_one,first_reference,'SUCCESS',2500.21,'KES',
    first_receipt,observed_at,gen_random_uuid())->>'outcome' IS DISTINCT FROM 'mismatch'
    OR (SELECT review_reason FROM public.tenant_rent_payment_attempts WHERE id = first_attempt) IS NOT NULL THEN
    RAISE EXCEPTION 'Evidence from a mismatched channel could flag a tenant payment';
  END IF;
  verdict := public.apply_tenant_rent_payment(transaction_one,first_reference,'SUCCESS',2500.21,'KES',
    first_receipt,observed_at,channel);
  IF verdict->>'outcome' IS DISTINCT FROM 'mismatch' OR verdict->>'review_reason' IS DISTINCT FROM 'evidence_mismatch'
    OR verdict->>'status' IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'A matched provider inconsistency was not recorded without altering confirmed money: %', verdict;
  END IF;
  verdict := public.apply_tenant_rent_payment(transaction_one,first_reference,'REVERSED',2500.20,'KES',
    NULL,observed_at,channel);
  IF verdict->>'outcome' IS DISTINCT FROM 'already_paid' OR verdict->>'review_reason' IS DISTINCT FROM 'unexpected_reversal'
    OR verdict->>'status' IS DISTINCT FROM 'paid'
    OR public.get_tenant_rent_payment_receipt(renter_id,first_attempt) IS DISTINCT FROM document
    OR (public.get_tenant_rent_bill_checkout(renter_id,lease_fixture)->>'amount')::numeric IS DISTINCT FROM 7500.05
    OR (SELECT count(*) FROM public.tenant_rent_payment_events WHERE attempt_id = first_attempt) <> 1 THEN
    RAISE EXCEPTION 'A provider reversal changed confirmed rent or lost the review flag: %', verdict;
  END IF;
  RESET ROLE;
  passed := passed + 1;

  UPDATE public.landlord_settings SET accept_partial_payment = false WHERE landlord_id = owner_id;
  SET LOCAL ROLE service_role;
  verdict := public.prepare_tenant_rent_bill_payment(renter_id,lease_fixture,period_year_value,period_month_value,
    bill,7500.05,7500.05,'0712000020');
  second_attempt := (verdict->>'attempt_id')::uuid;
  second_reference := verdict->>'merchant_reference';
  IF verdict->>'outcome' IS DISTINCT FROM 'created' OR (verdict->>'requested_amount')::numeric IS DISTINCT FROM 7500.05
    OR second_attempt IS NOT DISTINCT FROM first_attempt OR second_reference IS NOT DISTINCT FROM first_reference THEN
    RAISE EXCEPTION 'The tenant could not pay the exact remainder under full-only policy: %', verdict;
  END IF;
  RESET ROLE;

  -- Force a downstream queue failure to verify no receipt or ledger write is committed.
  EXECUTE format('ALTER TABLE public.tenant_rent_payment_events ADD CONSTRAINT rent_events_test_rollback CHECK (attempt_id <> %L)', second_attempt);
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.apply_tenant_rent_payment(transaction_two,second_reference,'SUCCESS',7500.05,'KES',second_receipt,observed_at,channel);
    RAISE EXCEPTION 'Fixture did not force the receipt event write to fail';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF public.get_tenant_rent_payment_receipt(renter_id,second_attempt) IS NOT NULL
    OR (SELECT status FROM public.tenant_rent_payment_attempts WHERE id = second_attempt) IS DISTINCT FROM 'initiating' THEN
    RAISE EXCEPTION 'A queue failure left a partial settlement';
  END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.payments WHERE mpesa_receipt = second_receipt) THEN
    RAISE EXCEPTION 'A queue failure left a posted payment without the receipt';
  END IF;
  ALTER TABLE public.tenant_rent_payment_events DROP CONSTRAINT rent_events_test_rollback;
  SET LOCAL ROLE service_role;
  verdict := public.apply_tenant_rent_payment(transaction_two,second_reference,'SUCCESS',7500.05,'KES',second_receipt,observed_at,channel);
  IF verdict->>'outcome' IS DISTINCT FROM 'posted'
    OR public.get_tenant_rent_bill_checkout(renter_id,lease_fixture)->>'outcome' IS DISTINCT FROM 'already_paid'
    OR (SELECT count(*) FROM public.tenant_rent_receipts WHERE bill_id = bill) <> 2 THEN
    RAISE EXCEPTION 'Retry after the atomic rollback did not settle the remainder: %', verdict;
  END IF;
  RESET ROLE;
  IF (SELECT sum(amount) FROM public.payments WHERE lease_id = lease_fixture AND status = 'confirmed') IS DISTINCT FROM 10000.25 THEN
    RAISE EXCEPTION 'The ledger and bill balance differ';
  END IF;
  passed := passed + 1;

  UPDATE public.tenants SET user_id = foreign_renter WHERE id = tenant_id_fixture;
  UPDATE public.user_roles SET is_active = false WHERE user_id = owner_id AND role = 'landlord';
  SET LOCAL ROLE service_role;
  IF public.get_tenant_rent_payment_receipt(foreign_renter,first_attempt) IS NOT NULL
    OR public.get_tenant_rent_payment_receipt(owner_id,first_attempt) IS NOT NULL
    OR public.get_tenant_rent_payment_receipt(renter_id,first_attempt) IS DISTINCT FROM document THEN
    RAISE EXCEPTION 'An old payment receipt was exposed to a replacement tenant or inactive landlord';
  END IF;
  RESET ROLE;
  RAISE EXCEPTION 'RENT_BILL_PAYMENT_RECEIPTS_RESULT pass=% fail=0', passed + 1;
END
$test$;
