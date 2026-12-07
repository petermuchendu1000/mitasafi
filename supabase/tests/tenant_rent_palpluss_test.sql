DO $test$
DECLARE
  landlord uuid := gen_random_uuid();
  other_landlord uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  other_actor uuid := gen_random_uuid();
  tenant_id_fixture uuid := gen_random_uuid();
  other_tenant uuid := gen_random_uuid();
  unit_id_fixture uuid := gen_random_uuid();
  other_unit uuid := gen_random_uuid();
  lease_id_fixture uuid := gen_random_uuid();
  other_lease uuid := gen_random_uuid();
  channel uuid := gen_random_uuid();
  other_channel uuid := gen_random_uuid();
  tx uuid := gen_random_uuid();
  other_tx uuid := gen_random_uuid();
  third_tx uuid := gen_random_uuid();
  fourth_tx uuid := gen_random_uuid();
  attempt_id_fixture uuid;
  other_attempt uuid;
  receipt_code constant text := 'PALRENT001';
  event_at constant timestamptz := statement_timestamp();
  today constant date := (event_at AT TIME ZONE 'Africa/Nairobi')::date;
  next_period constant date := (date_trunc('month', today::timestamp) + interval '1 month')::date;
  prior_period constant date := (date_trunc('month', today::timestamp) - interval '1 month')::date;
  first_recorded_period constant date := (prior_period - interval '1 month')::date;
  unrecorded_period constant date := (first_recorded_period - interval '1 month')::date;
  bill_year constant integer := EXTRACT(YEAR FROM today);
  bill_month constant integer := EXTRACT(MONTH FROM today);
  reference_fixture text;
  other_reference text;
  third_reference text;
  fourth_reference text;
  verdict jsonb;
  passes integer := 0;
BEGIN
  IF has_any_column_privilege('anon', 'public.tenant_rent_payment_attempts', 'SELECT,INSERT,UPDATE')
    OR has_any_column_privilege('authenticated', 'public.tenant_rent_payment_attempts', 'SELECT,INSERT,UPDATE')
    OR has_any_column_privilege('authenticated', 'public.landlord_palpluss_channels', 'SELECT,INSERT,UPDATE')
    OR has_column_privilege('service_role', 'public.tenant_rent_payment_attempts', 'phone', 'SELECT')
    OR has_any_column_privilege('service_role', 'public.tenant_rent_payment_attempts', 'INSERT,UPDATE')
    OR has_function_privilege('anon', 'public.apply_tenant_rent_payment(uuid,text,text,numeric,text,text,timestamptz,uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.prepare_tenant_rent_payment(uuid,uuid,integer,integer,numeric,text)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.apply_tenant_rent_payment(uuid,text,text,numeric,text,text,timestamptz,uuid)', 'EXECUTE')
    OR NOT has_column_privilege('service_role', 'public.tenant_rent_payment_attempts', 'status', 'SELECT') THEN
    RAISE EXCEPTION 'Rent payment authorities or private attempts are granted incorrectly';
  END IF;
  passes := passes + 1;

  INSERT INTO auth.users (id,email) VALUES
    (landlord,'palpluss-landlord@test.invalid'), (other_landlord,'palpluss-other-landlord@test.invalid'),
    (actor,'palpluss-tenant@test.invalid'), (other_actor,'palpluss-other-tenant@test.invalid');
  INSERT INTO public.profiles (id,email) VALUES
    (landlord,'palpluss-landlord@test.invalid'), (other_landlord,'palpluss-other-landlord@test.invalid'),
    (actor,'palpluss-tenant@test.invalid'), (other_actor,'palpluss-other-tenant@test.invalid');
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (landlord,'landlord',true),(other_landlord,'landlord',true);
  INSERT INTO public.tenants (id, created_by, user_id, full_name, phone) VALUES
    (tenant_id_fixture,landlord,actor,'Rent payment tenant','+12025550123'),
    (other_tenant,other_landlord,other_actor,'Other rent payment tenant','+12025550124');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency) VALUES
    (unit_id_fixture,landlord,'A1','1br',25000,'KES'), (other_unit,other_landlord,'B1','1br',10000,' kes ');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status) VALUES
    (lease_id_fixture,unit_id_fixture,tenant_id_fixture,landlord,today-130,25000,'active'),
    (other_lease,other_unit,other_tenant,other_landlord,today-90,10000,'active');
  INSERT INTO public.landlord_palpluss_channels (landlord_id,channel_id,enabled,verified_at) VALUES
    (landlord,channel,true,event_at), (other_landlord,other_channel,false,event_at);
  INSERT INTO public.payments
    (lease_id,amount,payment_type,payment_date,payment_method,period_year,period_month,status)
  VALUES (lease_id_fixture,5000,'rent',today,'cash',bill_year,bill_month,'confirmed'),
    (lease_id_fixture,500,'water',today,'cash',bill_year,bill_month,'confirmed'),
    (lease_id_fixture,400,'rent',today,'cash',bill_year,bill_month,'pending'),
    (lease_id_fixture,-800,'rent',today,'cash',bill_year,bill_month,'confirmed'),
    (lease_id_fixture,800,'rent',today,'cash',EXTRACT(YEAR FROM first_recorded_period),EXTRACT(MONTH FROM first_recorded_period),'confirmed'),
    (lease_id_fixture,600,'rent',today,'cash',NULL,NULL,'confirmed'),
    (lease_id_fixture,300,'rent',today,'cash',EXTRACT(YEAR FROM unrecorded_period),EXTRACT(MONTH FROM unrecorded_period),'pending'),
    (lease_id_fixture,200,'water',today,'cash',EXTRACT(YEAR FROM unrecorded_period),EXTRACT(MONTH FROM unrecorded_period),'confirmed'),
    (other_lease,300,'rent',today,'cash',NULL,NULL,'confirmed'),
    (other_lease,200,'rent',today,'cash',EXTRACT(YEAR FROM prior_period),EXTRACT(MONTH FROM prior_period),'reversed');

  SET LOCAL ROLE service_role;
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  verdict := public.get_tenant_rent_checkout(actor,lease_id_fixture);
  IF verdict->>'outcome' IS DISTINCT FROM 'available' OR (verdict->>'amount')::numeric IS DISTINCT FROM 20000
    OR (verdict->>'period_year')::integer IS DISTINCT FROM bill_year
    OR (verdict->>'period_month')::integer IS DISTINCT FROM bill_month
    OR (verdict->>'channel_id')::uuid IS DISTINCT FROM channel
    OR public.get_tenant_rent_checkout(other_actor,lease_id_fixture) IS DISTINCT FROM '{"outcome":"unavailable"}'::jsonb
    OR public.get_tenant_rent_checkout(other_actor,other_lease)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.prepare_tenant_rent_payment(actor,lease_id_fixture,bill_year,bill_month,25000,'0712000001')
      ->>'outcome' IS DISTINCT FROM 'price_changed' THEN
    RAISE EXCEPTION 'Tenant scope, EAT month, amount or channel verification failed: %', verdict;
  END IF;
  passes := passes + 1;
  IF public.prepare_tenant_rent_payment(actor,lease_id_fixture,
    EXTRACT(YEAR FROM unrecorded_period)::integer,EXTRACT(MONTH FROM unrecorded_period)::integer,25000,'0712000001')
    ->>'outcome' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'A historical month before the first confirmed allocated rent was made payable';
  END IF;
  RESET ROLE;
  UPDATE public.landlord_palpluss_channels SET enabled = true WHERE landlord_id = other_landlord;
  SET LOCAL ROLE service_role;
  IF public.prepare_tenant_rent_payment(other_actor,other_lease,
    EXTRACT(YEAR FROM prior_period)::integer,EXTRACT(MONTH FROM prior_period)::integer,10000,'0712000002')
    ->>'outcome' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'Unallocated or reversed payments opened historical checkout for a new ledger';
  END IF;
  RESET ROLE;
  UPDATE public.leases SET start_date = today + 1, rent_due_day = 1 WHERE id = other_lease;
  SET LOCAL ROLE service_role;
  IF public.get_tenant_rent_checkout(other_actor,other_lease)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.prepare_tenant_rent_payment(other_actor,other_lease,bill_year,bill_month,10000,'0712000002')
      ->>'outcome' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'A tenant could be charged before their move-in date';
  END IF;
  RESET ROLE;
  UPDATE public.leases SET start_date = today WHERE id = other_lease;
  SET LOCAL ROLE service_role;
  verdict := public.get_tenant_rent_checkout(other_actor,other_lease);
  IF verdict->>'outcome' IS DISTINCT FROM 'available' OR (verdict->>'amount')::numeric IS DISTINCT FROM 10000 THEN
    RAISE EXCEPTION 'Move-in shifted the month or prorated the contractual rent: %', verdict;
  END IF;
  RESET ROLE;
  UPDATE public.leases SET start_date = today - 90, rent_due_day = 5 WHERE id = other_lease;
  passes := passes + 1;

  INSERT INTO public.payments
    (lease_id,amount,payment_type,payment_date,payment_method,period_year,period_month,status)
  VALUES (other_lease,1500,'rent',today,'cash',EXTRACT(YEAR FROM next_period),EXTRACT(MONTH FROM next_period),'confirmed');
  SET LOCAL ROLE service_role;
  verdict := public.get_tenant_rent_checkout(other_actor,other_lease);
  IF verdict->>'outcome' IS DISTINCT FROM 'available' OR (verdict->>'amount')::numeric IS DISTINCT FROM 10000 THEN
    RAISE EXCEPTION 'A future-only rent allocation blocked or reduced the current checkout: %', verdict;
  END IF;
  RESET ROLE;
  INSERT INTO public.payments
    (lease_id,amount,payment_type,payment_date,payment_method,period_year,period_month,status)
  VALUES (other_lease,1000,'rent',today,'cash',bill_year - 1,bill_month,'confirmed');
  SET LOCAL ROLE service_role;
  IF public.prepare_tenant_rent_payment(other_actor,other_lease,
    EXTRACT(YEAR FROM prior_period)::integer,EXTRACT(MONTH FROM prior_period)::integer,10000,'0712000002')
    ->>'outcome' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'An allocation before the lease opened an unrecorded historical month';
  END IF;
  passes := passes + 1;

  verdict := public.prepare_tenant_rent_payment(actor,lease_id_fixture,bill_year,bill_month,20000,'+254712000001');
  attempt_id_fixture := (verdict->>'attempt_id')::uuid;
  reference_fixture := verdict->>'merchant_reference';
  IF verdict->>'outcome' IS DISTINCT FROM 'created' OR verdict->>'status' IS DISTINCT FROM 'initiating'
    OR verdict->>'phone' IS DISTINCT FROM '254712000001' OR reference_fixture !~ '^R[A-F0-9]{11}$'
    OR attempt_id_fixture IS NULL THEN RAISE EXCEPTION 'Could not reserve rent attempt: %', verdict; END IF;
  verdict := public.prepare_tenant_rent_payment(actor,lease_id_fixture,bill_year,bill_month,20000,'0712555555');
  IF verdict->>'outcome' IS DISTINCT FROM 'existing' OR (verdict->>'attempt_id')::uuid IS DISTINCT FROM attempt_id_fixture
    OR verdict ? 'phone' OR public.get_tenant_rent_payment(other_actor,attempt_id_fixture) IS DISTINCT FROM '{"outcome":"unavailable"}'::jsonb
    OR public.get_tenant_rent_payment(actor,attempt_id_fixture) ? 'phone'
    OR public.apply_tenant_rent_payment(tx,reference_fixture,'SUCCESS',20000,'KES',receipt_code,event_at)
      ->>'outcome' IS DISTINCT FROM 'not_bound' THEN
    RAISE EXCEPTION 'An unresolved attempt leaked information, reissued a prompt, or trusted an unbound callback: %', verdict;
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts WHERE id = attempt_id_fixture AND phone = '254712000001')
    OR EXISTS (SELECT 1 FROM public.payments WHERE mpesa_receipt = receipt_code) THEN
    RAISE EXCEPTION 'The quote lost its normalized request or wrote unconfirmed rent';
  END IF;
  UPDATE public.tenant_rent_payment_attempts SET created_at = event_at - interval '1 minute' WHERE id = attempt_id_fixture;

  SET LOCAL ROLE service_role;
  verdict := public.claim_due_tenant_rent_payment_polls(3);
  IF jsonb_array_length(verdict) <> 1 OR (verdict->0->>'attempt_id')::uuid IS DISTINCT FROM attempt_id_fixture
    OR (verdict->0->>'channel_id')::uuid IS DISTINCT FROM channel OR verdict->0->>'merchant_reference' IS DISTINCT FROM reference_fixture
    OR verdict->0->>'provider_transaction_id' IS NOT NULL OR verdict->0->>'created_at' IS NULL THEN
    RAISE EXCEPTION 'Unknown checkout could not be recovered through its channel and reference: %', verdict;
  END IF;
  IF public.claim_due_tenant_rent_payment_polls(3) IS DISTINCT FROM '[]'::jsonb
    OR public.claim_tenant_rent_payment_poll(actor,lease_id_fixture)->>'outcome' IS DISTINCT FROM 'waiting' THEN
    RAISE EXCEPTION 'A user or cron worker duplicated a just-claimed provider lookup';
  END IF;
  RESET ROLE;
  UPDATE public.tenant_rent_payment_attempts SET last_poll_at = event_at - interval '21 seconds' WHERE id = attempt_id_fixture;
  SET LOCAL ROLE service_role;
  verdict := public.claim_tenant_rent_payment_poll(actor,lease_id_fixture);
  IF verdict->>'outcome' IS DISTINCT FROM 'claimed' OR verdict->>'provider_transaction_id' IS NOT NULL
    OR verdict->>'merchant_reference' IS DISTINCT FROM reference_fixture
    OR public.bind_tenant_rent_payment(attempt_id_fixture,tx,reference_fixture,other_channel,20000,'KES')
      ->>'outcome' IS DISTINCT FROM 'mismatch'
    OR public.bind_tenant_rent_payment(attempt_id_fixture,tx,reference_fixture,channel,20000,'KES')
      ->>'outcome' IS DISTINCT FROM 'bound' THEN
    RAISE EXCEPTION 'A reserved lookup did not recover an uncertain checkout or accepted an incorrect merchant channel: %', verdict;
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts WHERE id = attempt_id_fixture AND phone IS NULL) THEN
    RAISE EXCEPTION 'After accepting a provider transaction the temporary phone was retained';
  END IF;
  UPDATE public.tenant_rent_payment_attempts SET last_poll_at = event_at - interval '21 seconds' WHERE id = attempt_id_fixture;
  SET LOCAL ROLE service_role;
  verdict := public.claim_tenant_rent_payment_poll(actor,lease_id_fixture);
  IF verdict->>'outcome' IS DISTINCT FROM 'claimed' OR (verdict->>'provider_transaction_id')::uuid IS DISTINCT FROM tx
    OR public.claim_tenant_rent_payment_poll(actor,lease_id_fixture)->>'outcome' IS DISTINCT FROM 'waiting' THEN
    RAISE EXCEPTION 'A user could not claim a poll once: %', verdict;
  END IF;
  passes := passes + 1;

  IF public.apply_tenant_rent_payment(tx,reference_fixture,'SUCCESS',19999,'KES',receipt_code,event_at)
      ->>'outcome' IS DISTINCT FROM 'mismatch'
    OR public.apply_tenant_rent_payment(tx,reference_fixture,'SUCCESS',20000,'USD',receipt_code,event_at)
      ->>'outcome' IS DISTINCT FROM 'mismatch'
    OR public.apply_tenant_rent_payment(other_tx,reference_fixture,'SUCCESS',20000,'KES',receipt_code,event_at)
      ->>'outcome' IS DISTINCT FROM 'mismatch'
    OR public.apply_tenant_rent_payment(tx,reference_fixture,'PROCESSING',20000,'KES')->>'status' IS DISTINCT FROM 'processing'
    OR public.apply_tenant_rent_payment(tx,reference_fixture,'PENDING',20000,'KES')->>'status' IS DISTINCT FROM 'processing'
    OR public.apply_tenant_rent_payment(tx,reference_fixture,'FAILED',20000,'KES')->>'status' IS DISTINCT FROM 'failed' THEN
    RAISE EXCEPTION 'Payment state accepted conflicting evidence or regressed';
  END IF;
  verdict := public.apply_tenant_rent_payment(tx,reference_fixture,'SUCCESS',20000,'KES',NULL,event_at);
  IF verdict->>'outcome' IS DISTINCT FROM 'missing_evidence' OR verdict->>'status' IS DISTINCT FROM 'review'
    OR public.prepare_tenant_rent_payment(actor,lease_id_fixture,bill_year,bill_month,20000,'0712000001')
      ->>'outcome' IS DISTINCT FROM 'existing' THEN
    RAISE EXCEPTION 'SUCCESS without a receipt failed to reserve payment for review: %', verdict;
  END IF;
  verdict := public.apply_tenant_rent_payment(tx,reference_fixture,'SUCCESS',20000,'KES',lower(receipt_code),event_at);
  IF verdict->>'outcome' IS DISTINCT FROM 'posted' OR verdict->>'receipt' IS DISTINCT FROM receipt_code
    OR public.apply_tenant_rent_payment(tx,reference_fixture,'SUCCESS',20000,'KES',receipt_code,event_at)
      ->>'outcome' IS DISTINCT FROM 'already_paid'
    OR public.apply_tenant_rent_payment(tx,reference_fixture,'CANCELLED',20000,'KES')->>'status' IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'A delayed valid success or repeat callback failed to settle once: %', verdict;
  END IF;
  verdict := public.get_tenant_rent_checkout(actor,lease_id_fixture);
  IF verdict->>'outcome' IS DISTINCT FROM 'already_paid' OR (verdict->>'amount')::numeric IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'A completed payment remained payable: %', verdict;
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.payments WHERE mpesa_receipt = receipt_code AND lease_id = lease_id_fixture
    AND period_year = bill_year AND period_month = bill_month AND payment_date = today AND amount = 20000
    AND status = 'confirmed' AND auto_matched AND confirmed_at = event_at) <> 1 THEN
    RAISE EXCEPTION 'Ledger mismatch or duplicate after confirmed settlement';
  END IF;
  passes := passes + 1;

  SET LOCAL ROLE service_role;
  verdict := public.prepare_tenant_rent_payment(other_actor,other_lease,bill_year,bill_month,10000,'0712000002');
  other_attempt := (verdict->>'attempt_id')::uuid;
  other_reference := verdict->>'merchant_reference';
  IF verdict->>'outcome' IS DISTINCT FROM 'created' OR other_attempt IS NULL THEN
    RAISE EXCEPTION 'Could not start another landlord channel: %', verdict;
  END IF;
  IF public.fail_tenant_rent_payment_start(other_attempt)->>'outcome' IS DISTINCT FROM 'failed' THEN
    RAISE EXCEPTION 'A verified initiation refusal could not release the failed prompt';
  END IF;
  verdict := public.prepare_tenant_rent_payment(other_actor,other_lease,bill_year,bill_month,10000,'0712000002');
  third_reference := verdict->>'merchant_reference';
  IF verdict->>'outcome' IS DISTINCT FROM 'created' OR third_reference IS NULL OR third_reference = other_reference
    OR public.apply_tenant_rent_payment(other_tx,other_reference,'SUCCESS',10000,'KES',receipt_code,event_at,other_channel)
      ->>'outcome' IS DISTINCT FROM 'review' THEN
    RAISE EXCEPTION 'A retry reused a refused prompt or a late duplicate receipt escaped review';
  END IF;
  IF public.apply_tenant_rent_payment(third_tx,third_reference,'CANCELLED',10000,'KES',NULL,NULL,other_channel)
      ->>'outcome' IS DISTINCT FROM 'updated'
    OR public.apply_tenant_rent_payment(other_tx,other_reference,'SUCCESS',10000,'KES','PALRENT002',event_at,other_channel)
      ->>'outcome' IS DISTINCT FROM 'posted' THEN
    RAISE EXCEPTION 'An exact verified channel could not bind a late authoritative success';
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.payments WHERE mpesa_receipt = receipt_code) <> 1
    OR (SELECT count(*) FROM public.payments WHERE mpesa_receipt = 'PALRENT002' AND lease_id = other_lease) <> 1 THEN
    RAISE EXCEPTION 'A duplicate or late receipt changed the wrong landlord ledger';
  END IF;
  passes := passes + 1;

  SET LOCAL ROLE service_role;
  verdict := public.prepare_tenant_rent_payment(actor,lease_id_fixture,
    EXTRACT(YEAR FROM today - interval '1 month')::integer,EXTRACT(MONTH FROM today - interval '1 month')::integer,
    25000,'0712000001');
  fourth_reference := verdict->>'merchant_reference';
  IF verdict->>'outcome' IS DISTINCT FROM 'created' OR fourth_reference IS NULL THEN
    RAISE EXCEPTION 'An explicitly chosen in-lease prior month could not be quoted: %', verdict;
  END IF;
  verdict := public.get_tenant_rent_checkout(actor,lease_id_fixture);
  IF (verdict->>'period_month')::integer IS DISTINCT FROM bill_month
    OR (verdict->>'attempt_period_month')::integer IS DISTINCT FROM EXTRACT(MONTH FROM today - interval '1 month')::integer THEN
    RAISE EXCEPTION 'Checkout confused the current month with a prior attempt: %', verdict;
  END IF;
  RESET ROLE;
  UPDATE public.leases SET end_date = today - 1 WHERE id = lease_id_fixture;
  SET LOCAL ROLE service_role;
  verdict := public.get_tenant_rent_checkout(actor,lease_id_fixture);
  IF verdict->>'outcome' IS DISTINCT FROM 'unavailable' OR verdict->>'merchant_reference' IS DISTINCT FROM fourth_reference
    OR public.prepare_tenant_rent_payment(actor,lease_id_fixture,
      EXTRACT(YEAR FROM prior_period)::integer,EXTRACT(MONTH FROM prior_period)::integer,25000,'0712000001')
      ->>'outcome' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'An ended lease still offered checkout or concealed its existing payment attempt: %', verdict;
  END IF;
  RESET ROLE;
  passes := passes + 1;
  ALTER TABLE public.tenant_rent_payment_attempts
    ADD CONSTRAINT rent_palpluss_test_rollback CHECK (receipt IS DISTINCT FROM 'PALRENT003');
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.apply_tenant_rent_payment(fourth_tx,fourth_reference,'SUCCESS',25000,'KES','PALRENT003',event_at,channel);
    RAISE EXCEPTION 'Fixture did not force payment settlement to fail';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.payments WHERE mpesa_receipt = 'PALRENT003')
    OR NOT EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts
      WHERE merchant_reference = fourth_reference AND status = 'initiating' AND payment_id IS NULL) THEN
    RAISE EXCEPTION 'A failed attempt write left a confirmed ledger payment';
  END IF;
  passes := passes + 1;

  ALTER TABLE public.tenant_rent_payment_attempts DROP CONSTRAINT rent_palpluss_test_rollback;
  INSERT INTO public.payments
    (lease_id,amount,payment_type,payment_date,payment_method,period_year,period_month,status,reference_number)
  VALUES (lease_id_fixture,25000,'rent',today,'mpesa',EXTRACT(YEAR FROM today - interval '1 month')::integer,
    EXTRACT(MONTH FROM today - interval '1 month')::integer,'confirmed','PALRENT003')
  RETURNING id INTO other_attempt;
  SET LOCAL ROLE service_role;
  verdict := public.apply_tenant_rent_payment(fourth_tx,fourth_reference,'SUCCESS',25000,'KES','PALRENT003',event_at,channel);
  IF verdict->>'outcome' IS DISTINCT FROM 'linked' OR verdict->>'status' IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'A verified payment failed to reuse the exact previously confirmed record: %', verdict;
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.payments WHERE lease_id = lease_id_fixture AND
      COALESCE(mpesa_receipt, reference_number) = 'PALRENT003') <> 1
    OR NOT EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts WHERE merchant_reference = fourth_reference
      AND status = 'paid' AND payment_id = other_attempt AND receipt = 'PALRENT003') THEN
    RAISE EXCEPTION 'A receipt was credited twice or the exact legacy ledger identity was lost';
  END IF;
  passes := passes + 1;

  RAISE EXCEPTION 'TENANT_RENT_PALPLUSS_RESULT pass=% fail=0', passes;
END;
$test$;
