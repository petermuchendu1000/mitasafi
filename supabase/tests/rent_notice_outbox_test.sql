DO $test$
DECLARE
  landlord uuid := gen_random_uuid();
  renter uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  occupancy uuid := gen_random_uuid();
  home uuid := gen_random_uuid();
  agreement uuid := gen_random_uuid();
  bill uuid := gen_random_uuid();
  older_bill uuid := gen_random_uuid();
  gateway uuid := gen_random_uuid();
  payment_attempt uuid;
  first_job uuid;
  token uuid;
  next_job uuid;
  exhaustion_job uuid;
  instant constant timestamptz := statement_timestamp();
  today constant date := (instant AT TIME ZONE 'Africa/Nairobi')::date;
  billing_month constant date := date_trunc('month',today::timestamp)::date;
  older_month constant date := (billing_month - interval '1 month')::date;
  sample_due constant date := older_month + 8;
  billing_year constant integer := EXTRACT(YEAR FROM billing_month);
  billing_month_number constant integer := EXTRACT(MONTH FROM billing_month);
  fixture_paid numeric := 0;
  seq integer;
  result jsonb;
  snapshot jsonb;
  daytime constant timestamptz := (today::timestamp + interval '12 hours') AT TIME ZONE 'Africa/Nairobi';
  tests integer := 0;
BEGIN
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  IF has_table_privilege('authenticated','public.rent_notices','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role','public.rent_notice_deliveries','SELECT,INSERT,UPDATE,DELETE')
    OR has_function_privilege('authenticated','public.set_my_rent_notice_channel(uuid,text)','EXECUTE')
    OR has_function_privilege('service_role','public.rent_notice_contact(uuid,text)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.claim_rent_notice_deliveries(integer,text[])','EXECUTE') THEN
    RAISE EXCEPTION 'Rent notice or verified contact privileges are too broad';
  END IF;
  -- Bare PostgreSQL fixtures mirror the Supabase-managed fields used by notice eligibility.
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz,
    ADD COLUMN IF NOT EXISTS phone text, ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz,
    ADD COLUMN IF NOT EXISTS banned_until timestamptz;
  INSERT INTO auth.users (id,email,email_confirmed_at,phone,phone_confirmed_at) VALUES
    (landlord,'notice-owner@test.invalid',instant,NULL,NULL),
    (renter,'notice-renter@test.invalid',instant,'254712000505',instant),
    (stranger,'notice-stranger@test.invalid',NULL,'254712000506',NULL);
  INSERT INTO public.profiles (id,email) VALUES (landlord,'notice-owner@test.invalid'),
    (renter,'stale-profile@test.invalid'),(stranger,'notice-stranger@test.invalid');
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (landlord,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone,email)
  VALUES (occupancy,landlord,renter,'Synthetic notice tenant','+12025550190','added-contact@test.invalid');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency)
  VALUES (home,landlord,'N1','1br',1000,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
  VALUES (agreement,home,occupancy,landlord,older_month-5,1000,'active');
  INSERT INTO public.landlord_rent_billing (landlord_id,starts_on,activated_at)
  VALUES (landlord,older_month,older_month::timestamp AT TIME ZONE 'Africa/Nairobi');
  INSERT INTO public.landlord_palpluss_channels (landlord_id,channel_id,enabled,verified_at)
  VALUES (landlord,gateway,true,instant);
  INSERT INTO public.rent_bills (id,lease_id,landlord_id,tenant_id,unit_id,period_start,due_on,grace_ends_on,amount,currency,issued_at)
  VALUES (bill,agreement,landlord,occupancy,home,billing_month,today,today+3,1000,'KES',instant),
    (older_bill,agreement,landlord,occupancy,home,older_month,sample_due,sample_due+3,1000,'KES',instant);

  SET LOCAL ROLE service_role;
  snapshot := public.get_my_rent_notices(renter);
  IF snapshot->>'channel' IS DISTINCT FROM 'in_app' OR jsonb_array_length(snapshot->'available_channels') <> 4
    OR jsonb_array_length(snapshot->'notices') <> 0 OR snapshot ? 'email' OR snapshot ? 'phone'
    OR public.set_my_rent_notice_channel(stranger,'sms') IS NOT NULL
    OR public.set_my_rent_notice_channel(stranger,'email') IS NOT NULL
    OR public.set_my_rent_notice_channel(renter,'email')->>'channel' IS DISTINCT FROM 'email' THEN
    RAISE EXCEPTION 'Notice preferences were implicit, leaked contact details, or trusted an unconfirmed address: %', snapshot;
  END IF;
  RESET ROLE;
  tests := tests + 1;

  UPDATE public.rent_notice_rollout SET starts_at = (sample_due - 1)::timestamp AT TIME ZONE 'Africa/Nairobi';
  IF NOT EXISTS (SELECT 1 FROM public.rent_notice_obligation(older_bill,renter,'due_soon',sample_due-5) WHERE amount = 1000)
    OR NOT EXISTS (SELECT 1 FROM public.rent_notice_obligation(older_bill,renter,'due_today',sample_due) WHERE amount = 1000)
    OR EXISTS (SELECT 1 FROM public.rent_notice_obligation(older_bill,renter,'overdue',sample_due+3))
    OR NOT EXISTS (SELECT 1 FROM public.rent_notice_obligation(older_bill,renter,'overdue',sample_due+4) WHERE amount = 1000)
    OR EXISTS (SELECT 1 FROM public.rent_notice_obligation(older_bill,stranger,'due_today',sample_due))
    OR public.rent_notice_external_open('due_soon','2026-12-08 04:59:00+00')
    OR NOT public.rent_notice_external_open('due_soon','2026-12-08 05:00:00+00')
    OR public.rent_notice_external_open('overdue','2026-12-08 17:00:00+00')
    OR NOT public.rent_notice_external_open('receipt','2026-12-08 02:00:00+00') THEN
    RAISE EXCEPTION 'Nairobi due/grace schedule, renter scope, or quiet hours were incorrect';
  END IF;
  INSERT INTO public.landlord_settings (landlord_id,tenant_notify_invoice_due_soon,tenant_notify_invoice_due_day,tenant_notify_invoice_late)
  VALUES (landlord,false,false,false);
  IF EXISTS (SELECT 1 FROM public.rent_notice_obligation(older_bill,renter,'due_today',sample_due)) THEN
    RAISE EXCEPTION 'A landlord setting did not turn its reminder off';
  END IF;
  UPDATE public.landlord_settings SET tenant_notify_invoice_due_day = true WHERE landlord_id = landlord;
  UPDATE public.tenants SET status = 'inactive' WHERE id = occupancy;
  IF EXISTS (SELECT 1 FROM public.rent_notice_obligation(older_bill,renter,'due_today',sample_due)) THEN
    RAISE EXCEPTION 'An inactive tenant received a reminder';
  END IF;
  UPDATE public.tenants SET status = 'active' WHERE id = occupancy;
  tests := tests + 1;

  -- Parse real gateway state, including multiple verified payments for one bill.
  FOR seq IN 1..3 LOOP
    SET LOCAL ROLE service_role;
    result := public.prepare_tenant_rent_bill_payment(renter,agreement,billing_year,billing_month_number,
      bill,1000-fixture_paid,100,'0712000505');
    IF result->>'outcome' IS DISTINCT FROM 'created' THEN RAISE EXCEPTION 'Fixture payment could not start: %',result; END IF;
    payment_attempt := (result->>'attempt_id')::uuid;
    RESET ROLE;
    IF EXISTS (SELECT 1 FROM public.rent_notice_obligation(bill,renter,'due_today',today)) THEN
      RAISE EXCEPTION 'An unresolved rent prompt did not suppress its bill reminder';
    END IF;
    SET LOCAL ROLE service_role;
    result := public.apply_tenant_rent_payment(gen_random_uuid(),result->>'merchant_reference','SUCCESS',100,'KES',
      'QANOTICE0' || seq,instant,gateway);
    IF result->>'outcome' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'Fixture payment could not settle: %',result; END IF;
    RESET ROLE;
    fixture_paid := fixture_paid + 100;
    IF seq = 1 THEN UPDATE public.tenant_rent_payment_events SET created_at = instant - interval '40 days'
      WHERE attempt_id = payment_attempt; END IF;
  END LOOP;
  IF (SELECT amount FROM public.rent_notice_obligation(bill,renter,'due_today',today)) IS DISTINCT FROM 700 THEN
    RAISE EXCEPTION 'Reminder amount overlooked cleared payments';
  END IF;
  UPDATE public.landlord_settings SET tenant_notify_invoice_due_day = false WHERE landlord_id = landlord;
  SET LOCAL ROLE service_role;
  result := public.queue_rent_notices(1);
  IF result->>'notices_queued' IS DISTINCT FROM '1' OR result->>'deliveries_queued' IS DISTINCT FROM '1'
    OR result->>'remaining' IS DISTINCT FROM 'true' OR public.queue_rent_notices(10)->>'notices_queued' IS DISTINCT FROM '1'
    OR public.queue_rent_notices(10)->>'notices_queued' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'Bounded queue skipped multiple bill receipts or repeated a receipt: %', result;
  END IF;
  snapshot := public.get_my_rent_notices(renter);
  IF jsonb_array_length(snapshot->'notices') <> 2 OR snapshot->'notices'->0->>'kind' IS DISTINCT FROM 'receipt'
    OR snapshot->'notices'->0->>'unit_label' IS DISTINCT FROM 'N1'
    OR jsonb_array_length(public.get_my_rent_notices(landlord)->'notices') <> 0
    OR jsonb_array_length(public.get_my_rent_notices(stranger)->'notices') <> 0 THEN
    RAISE EXCEPTION 'Historical receipt was queued, renter notice omitted, or owner/stranger could see rental activity: %',snapshot;
  END IF;
  RESET ROLE;
  tests := tests + 1;

  SET LOCAL ROLE service_role;
  result := public.claim_rent_notice_deliveries(1,ARRAY['email'])->0;
  first_job := (result->>'id')::uuid;
  token := (result->>'claim_token')::uuid;
  IF first_job IS NULL OR result->>'contact' IS DISTINCT FROM 'notice-renter@test.invalid'
    OR (result->>'amount')::numeric IS DISTINCT FROM 100 THEN
    RAISE EXCEPTION 'Only the verified opted-in email should be claimed with the settled amount: %',result;
  END IF;
  IF public.finish_rent_notice_delivery(first_job,gen_random_uuid(),'accepted','fake-provider') IS NOT NULL
    OR public.apply_rent_notice_receipt('whatsapp','notice-provider-01','delivered',first_job) IS NOT NULL THEN
    RAISE EXCEPTION 'Foreign send token or mismatched channel could change delivery';
  END IF;
  IF public.apply_rent_notice_receipt('email','notice-provider-01','delivered',first_job)->>'status' IS DISTINCT FROM 'delivered' THEN
    RAISE EXCEPTION 'Provider callback could not reconcile in-flight send using delivery id';
  END IF;
  IF public.finish_rent_notice_delivery(first_job,token,'accepted','notice-provider-01')->>'status' IS DISTINCT FROM 'delivered'
    OR public.apply_rent_notice_receipt('email','notice-provider-01','accepted')->>'status' IS DISTINCT FROM 'delivered' THEN
    RAISE EXCEPTION 'Worker finish or late transport-accepted callback overwrote delivered evidence';
  END IF;
  IF public.apply_rent_notice_receipt('email','notice-provider-01','complained')->>'status' IS DISTINCT FROM 'complained' THEN
    RAISE EXCEPTION 'Provider complaint did not advance to recorded terminal state';
  END IF;
  IF public.get_my_rent_notices(renter)->>'channel' IS DISTINCT FROM 'in_app'
    OR jsonb_array_length(public.claim_rent_notice_deliveries(10,ARRAY['email'])) <> 0 THEN
    RAISE EXCEPTION 'Provider complaint did not disable the matching opt-in and suppress already queued sends';
  END IF;
  RESET ROLE;
  tests := tests + 1;

  SET LOCAL ROLE service_role;
  PERFORM public.set_my_rent_notice_channel(renter,'sms');
  result := public.prepare_tenant_rent_bill_payment(renter,agreement,billing_year,billing_month_number,bill,700,100,'0712000505');
  PERFORM public.apply_tenant_rent_payment(gen_random_uuid(),result->>'merchant_reference','SUCCESS',100,'KES','QANOTICE04',instant,gateway);
  PERFORM public.queue_rent_notices(10);
  RESET ROLE;
  UPDATE auth.users SET phone = '254712000507', phone_confirmed_at = instant - interval '1 hour' WHERE id = renter;
  SET LOCAL ROLE service_role;
  IF public.get_my_rent_notices(renter)->>'channel' IS DISTINCT FROM 'in_app'
    OR jsonb_array_length(public.claim_rent_notice_deliveries(10,ARRAY['sms'])) <> 0
    OR public.set_my_rent_notice_channel(renter,'sms')->>'channel' IS DISTINCT FROM 'sms' THEN
    RAISE EXCEPTION 'A modified confirmed phone inherited consent or could not be explicitly re-elected';
  END IF;
  result := public.prepare_tenant_rent_bill_payment(renter,agreement,billing_year,billing_month_number,bill,600,100,'0712000507');
  PERFORM public.apply_tenant_rent_payment(gen_random_uuid(),result->>'merchant_reference','SUCCESS',100,'KES','QANOTICE05',instant,gateway);
  PERFORM public.queue_rent_notices(10);
  result := public.claim_rent_notice_deliveries(10,ARRAY['sms'])->0;
  next_job := (result->>'id')::uuid;
  IF next_job IS NULL OR result->>'contact' IS DISTINCT FROM '+254712000507' THEN RAISE EXCEPTION 'SMS selected unconfirmed or stale phone: %',result; END IF;
  RESET ROLE;
  UPDATE public.rent_notice_deliveries SET claim_until = instant - interval '1 minute' WHERE id = next_job;
  SET LOCAL ROLE service_role;
  IF jsonb_array_length(public.claim_rent_notice_deliveries(10,ARRAY[]::text[])) <> 0
    OR jsonb_array_length(public.claim_rent_notice_deliveries(10,ARRAY['sms'])) <> 0
    OR public.apply_rent_notice_receipt('sms','notice-provider-02','delivered',next_job)->>'status' IS DISTINCT FROM 'delivered' THEN
    RAISE EXCEPTION 'Indeterminate SMS retried or could not be reconciled with signed delivery evidence';
  END IF;
  RESET ROLE;
  tests := tests + 1;

  SET LOCAL ROLE service_role;
  result := public.prepare_tenant_rent_bill_payment(renter,agreement,EXTRACT(YEAR FROM older_month)::integer,
    EXTRACT(MONTH FROM older_month)::integer,older_bill,1000,1000,'0712000507');
  PERFORM public.record_landlord_rent_payment(landlord,agreement,200,'rent','cash',today,
    EXTRACT(YEAR FROM older_month)::integer,EXTRACT(MONTH FROM older_month)::integer);
  result := public.apply_tenant_rent_payment(gen_random_uuid(),result->>'merchant_reference','SUCCESS',1000,'KES','QANOTICE06',instant,gateway);
  IF result->>'outcome' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'Fixture credit did not settle: %',result; END IF;
  payment_attempt := (result->>'attempt_id')::uuid;
  PERFORM public.set_my_rent_notice_channel(renter,'email');
  RESET ROLE;
  UPDATE public.landlord_settings SET tenant_notify_invoice_due_day = true WHERE landlord_id = landlord;
  IF (SELECT amount FROM public.rent_notice_obligation(bill,renter,'due_today',today)) IS DISTINCT FROM 300 THEN
    RAISE EXCEPTION 'Reminder balance omitted KES 200 credit funding';
  END IF;
  PERFORM public.queue_rent_notices(10);
  SELECT delivery.id INTO next_job FROM public.rent_notice_deliveries AS delivery
  JOIN public.rent_notices AS notice ON notice.id = delivery.notice_id
  WHERE notice.bill_id = bill AND notice.kind = 'due_today';
  SELECT delivery.id INTO exhaustion_job FROM public.rent_notice_deliveries AS delivery
  JOIN public.rent_notices AS notice ON notice.id = delivery.notice_id WHERE notice.attempt_id = payment_attempt;
  UPDATE public.rent_notice_deliveries SET next_attempt_at = daytime - interval '1 minute' WHERE id IN (next_job,exhaustion_job);
  snapshot := public.rent_notice_delivery_batch(10,ARRAY['email'],daytime);
  SELECT entry INTO result FROM jsonb_array_elements(snapshot) AS entry
  WHERE entry->>'id' = next_job::text;
  token := (result->>'claim_token')::uuid;
  IF (result->>'amount')::numeric IS DISTINCT FROM 300 OR result->>'kind' IS DISTINCT FROM 'due_today'
    OR public.finish_rent_notice_delivery(next_job,token,'retry')->>'status' IS DISTINCT FROM 'retry' THEN
    RAISE EXCEPTION 'Active reminder did not reserve the exact net balance for a stable retry: %',result;
  END IF;
  PERFORM public.record_landlord_rent_payment(landlord,agreement,50,'rent','cash',today,billing_year,billing_month_number);
  UPDATE public.rent_notice_deliveries SET next_attempt_at = daytime - interval '1 minute' WHERE id = next_job;
  PERFORM public.rent_notice_delivery_batch(10,ARRAY['email'],daytime + interval '4 minutes');
  IF (SELECT status FROM public.rent_notice_deliveries WHERE id = next_job) IS DISTINCT FROM 'unknown' THEN
    RAISE EXCEPTION 'A transport retry would resend changed content or guess the previous delivery outcome';
  END IF;
  PERFORM public.record_landlord_rent_payment(landlord,agreement,250,'rent','cash',today,billing_year,billing_month_number);
  IF EXISTS (SELECT 1 FROM public.rent_notice_obligation(bill,renter,'due_today',today)) THEN
    RAISE EXCEPTION 'A fully funded bill remained eligible for a rent reminder';
  END IF;
  tests := tests + 1;

  SELECT (entry->>'claim_token')::uuid INTO token FROM jsonb_array_elements(snapshot) AS entry WHERE entry->>'id' = exhaustion_job::text;
  UPDATE public.rent_notice_deliveries SET attempts = 4 WHERE id = exhaustion_job;
  IF public.finish_rent_notice_delivery(exhaustion_job,token,'retry')->>'status' IS DISTINCT FROM 'unknown'
    OR public.apply_rent_notice_receipt('email','notice-provider-03','delivered',exhaustion_job)->>'status' IS DISTINCT FROM 'delivered' THEN
    RAISE EXCEPTION 'Exhausted ambiguous email was reported as failed or could not reconcile later';
  END IF;
  tests := tests + 1;

  UPDATE auth.users SET banned_until = instant + interval '1 hour' WHERE id = renter;
  SET LOCAL ROLE service_role;
  IF public.get_my_rent_notices(renter) IS NOT NULL OR public.set_my_rent_notice_channel(renter,'email') IS NOT NULL THEN
    RAISE EXCEPTION 'Banned auth account could read updates or reactivate delivery';
  END IF;
  RESET ROLE;
  RAISE EXCEPTION 'RENT_NOTICE_OUTBOX_RESULT pass=% fail=0', tests + 1;
END;
$test$;
