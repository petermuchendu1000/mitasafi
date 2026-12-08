DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  foreign_owner uuid := gen_random_uuid();
  foreign_renter uuid := gen_random_uuid();
  tenant_fixture uuid := gen_random_uuid();
  lease_one uuid := gen_random_uuid();
  lease_two uuid := gen_random_uuid();
  lease_three uuid := gen_random_uuid();
  unit_one uuid := gen_random_uuid();
  unit_two uuid := gen_random_uuid();
  unit_three uuid := gen_random_uuid();
  bill_one uuid := gen_random_uuid();
  bill_two uuid := gen_random_uuid();
  bill_three uuid := gen_random_uuid();
  older_bill uuid := gen_random_uuid();
  old_print uuid := gen_random_uuid();
  enrollment_one uuid := gen_random_uuid();
  enrollment_two uuid := gen_random_uuid();
  enrollment_three uuid := gen_random_uuid();
  job_one uuid;
  job_two uuid;
  job_three uuid;
  first_token uuid;
  new_token uuid;
  snapshot_at timestamptz;
  observed_at constant timestamptz := statement_timestamp();
  today constant date := (observed_at AT TIME ZONE 'Africa/Nairobi')::date;
  current_month constant date := date_trunc('month',today::timestamp)::date;
  previous_month constant date := (current_month - interval '1 month')::date;
  result jsonb;
  jobs jsonb;
  passed integer := 0;
BEGIN
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  IF has_any_column_privilege('authenticated','public.rent_etims_enrollments','SELECT,INSERT,UPDATE')
    OR has_any_column_privilege('anon','public.rent_etims_invoices','SELECT,INSERT,UPDATE')
    OR has_table_privilege('service_role','public.rent_etims_enrollments','INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role','public.rent_etims_invoices','INSERT,UPDATE,DELETE')
    OR has_function_privilege('authenticated','public.claim_rent_etims_invoices(integer)','EXECUTE')
    OR has_function_privilege('service_role','public.recheck_rent_etims_invoice(uuid)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.get_rent_etims_document(uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Tax operation or provider identifiers were granted too broadly';
  END IF;
  passed := passed + 1;

  INSERT INTO auth.users (id,email) VALUES (owner_id,'etims-owner@test.invalid'),(renter_id,'etims-renter@test.invalid'),
    (foreign_owner,'etims-other-owner@test.invalid'),(foreign_renter,'etims-other-renter@test.invalid');
  INSERT INTO public.profiles (id,email) SELECT id,email FROM auth.users WHERE id IN (owner_id,renter_id,foreign_owner,foreign_renter);
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (owner_id,'landlord',true),(foreign_owner,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone)
  VALUES (tenant_fixture,owner_id,renter_id,'Synthetic evidence tenant','+12025550171');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency)
  VALUES (unit_one,owner_id,'E1','1br',1000.25,'KES'),(unit_two,owner_id,'E2','1br',1000,'KES'),
    (unit_three,owner_id,'E3','1br',500,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
  VALUES (lease_one,unit_one,tenant_fixture,owner_id,previous_month-30,1000.25,'active'),
    (lease_two,unit_two,tenant_fixture,owner_id,previous_month-30,1000,'active'),
    (lease_three,unit_three,tenant_fixture,owner_id,previous_month-30,500,'active');
  BEGIN
    INSERT INTO public.rent_etims_enrollments (lease_id,landlord_id,tenant_id,renter_id,account_key,item_key,active_from,verified_at,enabled)
    VALUES (lease_one,owner_id,tenant_fixture,foreign_renter,'approved-issuer','rent-item',today,observed_at,true);
    RAISE EXCEPTION 'An enrollment accepted a replacement or unlinked renter';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO public.rent_bills (id,lease_id,landlord_id,tenant_id,unit_id,period_start,due_on,grace_ends_on,amount,currency,issued_at)
  VALUES (old_print,lease_three,owner_id,tenant_fixture,unit_three,previous_month,previous_month,previous_month,500,'KES',observed_at);
  INSERT INTO public.rent_etims_enrollments (id,lease_id,landlord_id,tenant_id,renter_id,account_key,item_key,active_from,verified_at,enabled)
  VALUES (enrollment_one,lease_one,owner_id,tenant_fixture,renter_id,'approved-issuer','rent-item',today,observed_at,true),
    (enrollment_two,lease_two,owner_id,tenant_fixture,renter_id,'different-approved-issuer','rent-item',today,observed_at,true),
    (enrollment_three,lease_three,owner_id,tenant_fixture,renter_id,'approved-issuer','rent-item',today,observed_at,true);
  BEGIN
    UPDATE public.rent_etims_enrollments SET item_key = 'different-item' WHERE id = enrollment_one;
    RAISE EXCEPTION 'Operator could change the original reviewed item in place';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  snapshot_at := clock_timestamp();
  INSERT INTO public.rent_bills (id,lease_id,landlord_id,tenant_id,unit_id,period_start,due_on,grace_ends_on,amount,currency,issued_at)
  VALUES (bill_one,lease_one,owner_id,tenant_fixture,unit_one,current_month,today,today+2,1000.25,'KES',snapshot_at),
    (bill_two,lease_two,owner_id,tenant_fixture,unit_two,current_month,today,today+2,1000,'KES',snapshot_at),
    (bill_three,lease_three,owner_id,tenant_fixture,unit_three,current_month,today,today+2,500,'KES',snapshot_at),
    (older_bill,lease_one,owner_id,tenant_fixture,unit_one,previous_month,previous_month,previous_month,1000.25,'KES',snapshot_at);
  INSERT INTO public.payments (lease_id,amount,payment_type,payment_date,payment_method,period_year,period_month,status)
  VALUES (lease_one,1000.25,'rent',today,'cash',extract(year FROM today),extract(month FROM today),'confirmed');

  SET LOCAL ROLE service_role;
  result := public.queue_rent_etims_invoices(1);
  IF result->>'queued' IS DISTINCT FROM '1' OR result->>'remaining' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Bounded invoice queue did not report remaining eligible records: %',result;
  END IF;
  result := public.queue_rent_etims_invoices(20);
  IF result->>'queued' IS DISTINCT FROM '2' OR result->>'remaining' IS DISTINCT FROM 'false'
    OR public.queue_rent_etims_invoices(20)->>'queued' IS DISTINCT FROM '0'
    OR public.get_tenant_rent_etims(renter_id,older_bill) IS NOT NULL OR public.get_tenant_rent_etims(renter_id,old_print) IS NOT NULL THEN
    RAISE EXCEPTION 'Invoice queue replayed or backfilled a bill before reviewed activation: %',result;
  END IF;
  result := public.get_landlord_rent_etims(owner_id,1,1);
  IF result->>'configured_leases' IS DISTINCT FROM '3' OR result->>'count' IS DISTINCT FROM '3'
    OR jsonb_array_length(result->'rows') <> 1 OR result->'rows'->0->>'bill_issued_on' IS DISTINCT FROM today::text
    OR result->'rows'->0 ? 'account_key' OR result->'rows'->0 ? 'item_key'
    OR public.get_landlord_rent_etims(foreign_owner)->>'count' IS DISTINCT FROM '0'
    OR public.get_tenant_rent_etims_list(foreign_renter)->>'count' IS DISTINCT FROM '0'
    OR public.get_rent_etims_document(renter_id,bill_one) IS NOT NULL THEN
    RAISE EXCEPTION 'Invoice projection leaked secrets/parties or could not paginate history: %',result;
  END IF;
  RESET ROLE;
  passed := passed + 1;

  -- Retiring and re-enabling the exact lease requires a fresh activation; the
  -- old queued snapshot cannot silently use the renewed approval window.
  UPDATE public.rent_etims_enrollments SET enabled = false WHERE id = enrollment_three;
  UPDATE public.rent_etims_enrollments SET enabled = true WHERE id = enrollment_three;
  SET LOCAL ROLE service_role;
  jobs := public.claim_rent_etims_invoices(20);
  SELECT row_data INTO result FROM jsonb_array_elements(jobs) AS row_data WHERE row_data->>'bill_id' = bill_one::text;
  job_one := (result->>'id')::uuid;
  first_token := (result->>'token')::uuid;
  SELECT (row_data->>'id')::uuid INTO job_two FROM jsonb_array_elements(jobs) AS row_data WHERE row_data->>'bill_id' = bill_two::text;
  IF jsonb_array_length(jobs) <> 2 OR job_one IS NULL OR job_two IS NULL OR first_token IS NULL
    OR result->>'operation' IS DISTINCT FROM 'issue' OR (result->>'amount')::numeric IS DISTINCT FROM 1000.25
    OR result->>'account_key' IS DISTINCT FROM 'approved-issuer' OR result->>'item_key' IS DISTINCT FROM 'rent-item'
    OR result->>'issued_on' IS DISTINCT FROM today::text
    OR jsonb_array_length(public.claim_rent_etims_invoices(20)) <> 0
    OR public.finish_rent_etims_invoice(job_one,gen_random_uuid(),'issued','WRONG',today) IS NOT NULL THEN
    RAISE EXCEPTION 'Claim did not pin the full bill, exact approved enrollment, scoped token, and single POST: %',jobs;
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.rent_etims_invoices WHERE bill_id = bill_three AND state = 'review'
    AND review_reason = 'enrollment_changed' AND submission_started_at IS NULL) THEN
    RAISE EXCEPTION 'A changed approval window did not stop unsent invoice';
  END IF;
  UPDATE public.rent_etims_enrollments SET enabled = false WHERE id = enrollment_one;
  UPDATE public.tenants SET user_id = foreign_renter WHERE id = tenant_fixture;
  UPDATE public.rent_etims_invoices SET claim_until = observed_at-interval '2 minutes',next_check_at = observed_at-interval '2 minutes' WHERE id = job_one;
  SET LOCAL ROLE service_role;
  result := public.claim_rent_etims_invoices(20)->0;
  new_token := (result->>'token')::uuid;
  IF result->>'id' IS DISTINCT FROM job_one::text OR result->>'operation' IS DISTINCT FROM 'check' OR new_token IS NULL
    OR new_token IS NOT DISTINCT FROM first_token
    OR public.finish_rent_etims_invoice(job_one,first_token,'issued','WRONG',today) IS NOT NULL
    OR public.finish_rent_etims_invoice(job_one,new_token,'issued','KRA-QA/0001',today,'QA.EXACT')
      ->>'state' IS DISTINCT FROM 'issued' THEN
    RAISE EXCEPTION 'Expired possible submission was retried as POST, or failed GET correlation: %',result;
  END IF;
  IF public.get_rent_etims_document(owner_id,bill_one)->>'invoice_number' IS DISTINCT FROM 'KRA-QA/0001'
    OR public.get_rent_etims_document(renter_id,bill_one) IS NOT NULL
    OR public.get_rent_etims_document(foreign_renter,bill_one) IS NOT NULL
    OR public.get_rent_etims_document(foreign_owner,bill_one) IS NOT NULL
    OR public.get_tenant_rent_etims_list(renter_id)->>'count' IS DISTINCT FROM '0'
    OR public.get_tenant_rent_etims_list(foreign_renter)->>'count' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'Reassigned lease exposed archived invoice evidence across tenants or owners';
  END IF;
  RESET ROLE;
  UPDATE public.tenants SET user_id = renter_id WHERE id = tenant_fixture;
  SET LOCAL ROLE service_role;
  result := public.get_tenant_rent_etims(renter_id,bill_one);
  IF result->>'verification_code' IS DISTINCT FROM 'QA.EXACT' OR result->>'state' IS DISTINCT FROM 'issued'
    OR result->>'issued_on' IS DISTINCT FROM today::text OR result->>'bill_issued_on' IS DISTINCT FROM today::text
    OR public.get_tenant_rent_etims_list(renter_id,1,0)->>'count' IS DISTINCT FROM '3'
    OR public.get_rent_etims_document(renter_id,bill_one)->>'id' IS DISTINCT FROM job_one::text THEN
    RAISE EXCEPTION 'Current original tenant could not see the exact accepted connector document: %',result;
  END IF;
  SELECT (row_data->>'token')::uuid INTO new_token FROM jsonb_array_elements(jobs) AS row_data WHERE row_data->>'bill_id' = bill_two::text;
  IF public.finish_rent_etims_invoice(job_two,new_token,'issued','KRA-QA/0001',today)->>'state' IS DISTINCT FROM 'review'
    OR public.get_rent_etims_document(renter_id,bill_two) IS NOT NULL THEN
    RAISE EXCEPTION 'Duplicate Control Unit invoice number was accepted for another account';
  END IF;
  RESET ROLE;
  passed := passed + 1;

  SELECT id INTO job_three FROM public.rent_etims_invoices WHERE bill_id = bill_three;
  BEGIN
    UPDATE public.rent_etims_invoices SET amount = 5 WHERE id = job_one;
    RAISE EXCEPTION 'Verified invoice snapshot was mutable';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF (SELECT amount FROM public.rent_etims_invoices WHERE id = job_one) IS DISTINCT FROM 1000.25
    OR (SELECT review_reason FROM public.rent_etims_invoices WHERE id = job_two) IS DISTINCT FROM 'evidence_conflict'
    OR (SELECT review_reason FROM public.rent_etims_invoices WHERE id = job_three) IS DISTINCT FROM 'enrollment_changed'
    OR (SELECT count(*) FROM public.payments WHERE lease_id = lease_one) <> 1 THEN
    RAISE EXCEPTION 'Tax workflow changed cash or lost frozen evidence';
  END IF;
  passed := passed + 1;

  SELECT submission_started_at INTO snapshot_at FROM public.rent_etims_invoices WHERE id = job_two;
  IF public.recheck_rent_etims_invoice(job_three) IS NOT NULL
    OR public.recheck_rent_etims_invoice(job_two)->>'state' IS DISTINCT FROM 'processing' THEN
    RAISE EXCEPTION 'Operator could not recover only a previously submitted job';
  END IF;
  SET LOCAL ROLE service_role;
  result := public.claim_rent_etims_invoices(20)->0;
  IF result->>'id' IS DISTINCT FROM job_two::text OR result->>'operation' IS DISTINCT FROM 'check'
    OR public.finish_rent_etims_invoice(job_two,(result->>'token')::uuid,'pending')->>'state' IS DISTINCT FROM 'processing'
    OR jsonb_array_length(public.claim_rent_etims_invoices(20)) <> 0 THEN
    RAISE EXCEPTION 'Operator recovery retried POST or bypassed provider check backoff: %',result;
  END IF;
  RESET ROLE;
  UPDATE public.rent_etims_invoices SET check_attempts = 7,next_check_at = observed_at-interval '1 minute' WHERE id = job_two;
  SET LOCAL ROLE service_role;
  result := public.claim_rent_etims_invoices(20)->0;
  IF result->>'id' IS DISTINCT FROM job_two::text OR result->>'operation' IS DISTINCT FROM 'check'
    OR public.finish_rent_etims_invoice(job_two,(result->>'token')::uuid,'pending')->>'state' IS DISTINCT FROM 'review' THEN
    RAISE EXCEPTION 'Repeated unreadable provider responses did not escalate to review';
  END IF;
  RESET ROLE;
  IF (SELECT submission_started_at FROM public.rent_etims_invoices WHERE id = job_two) IS DISTINCT FROM snapshot_at
    OR (SELECT review_reason FROM public.rent_etims_invoices WHERE id = job_two) IS DISTINCT FROM 'check_exhausted' THEN
    RAISE EXCEPTION 'Recovery changed the one original submission or explicit review reason';
  END IF;
  RAISE EXCEPTION 'RENT_ETIMS_OUTBOX_RESULT pass=% fail=0',passed+1;
END;
$test$;
