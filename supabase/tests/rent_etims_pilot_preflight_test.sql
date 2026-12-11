BEGIN;

CREATE TEMP TABLE etims_pilot_fixture (
  landlord_id uuid,
  tenant_id uuid,
  replacement_renter uuid,
  lease_id uuid,
  future_lease_id uuid,
  missing_lease_id uuid,
  enrollment_id uuid,
  bill_id uuid
) ON COMMIT DROP;

DO $fixture$
DECLARE
  landlord_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  replacement_renter uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  future_lease_id uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  future_unit_id uuid := gen_random_uuid();
  enrollment_id uuid := gen_random_uuid();
  bill_id uuid := gen_random_uuid();
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  month_start date := date_trunc('month',today::timestamp)::date;
BEGIN
  INSERT INTO auth.users (id,email) VALUES
    (landlord_id,'etims-pilot-landlord@example.invalid'),
    (renter_id,'etims-pilot-renter@example.invalid'),
    (replacement_renter,'etims-pilot-other@example.invalid');
  INSERT INTO public.profiles (id,email)
  SELECT id,email FROM auth.users WHERE id IN (landlord_id,renter_id,replacement_renter);
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (landlord_id,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone)
  VALUES (tenant_id,landlord_id,renter_id,'Synthetic eTIMS tenant','+12025550157');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency)
  VALUES (unit_id,landlord_id,'ET-P1','1br',1400,'KES'),
    (future_unit_id,landlord_id,'ET-P2','1br',1600,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
  VALUES (lease_id,unit_id,tenant_id,landlord_id,month_start-30,1400,'active'),
    (future_lease_id,future_unit_id,tenant_id,landlord_id,month_start-30,1600,'active');
  INSERT INTO public.rent_etims_enrollments
    (id,lease_id,landlord_id,tenant_id,renter_id,account_key,item_key,active_from,verified_at,enabled,credit_notes_enabled)
  VALUES (enrollment_id,lease_id,landlord_id,tenant_id,renter_id,'pilot-issuer','pilot-rent',today,statement_timestamp(),true,true),
    (gen_random_uuid(),future_lease_id,landlord_id,tenant_id,renter_id,'future-issuer','future-rent',today+1,statement_timestamp(),true,true);
  INSERT INTO public.rent_bills
    (id,lease_id,landlord_id,tenant_id,unit_id,period_start,due_on,grace_ends_on,amount,currency,issued_at)
  VALUES (bill_id,lease_id,landlord_id,tenant_id,unit_id,month_start,today,today+2,1400,'KES',clock_timestamp());
  INSERT INTO etims_pilot_fixture VALUES (
    landlord_id,tenant_id,replacement_renter,lease_id,future_lease_id,gen_random_uuid(),enrollment_id,bill_id
  );
END;
$fixture$;

DO $test$
DECLARE
  fixture etims_pilot_fixture%ROWTYPE;
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  result jsonb;
  job jsonb;
  original uuid;
  note uuid;
  other_note uuid;
  passed integer := 0;
BEGIN
  SELECT * INTO STRICT fixture FROM etims_pilot_fixture;
  IF has_function_privilege('anon','public.inspect_rent_etims_pilot_lease(uuid)','EXECUTE')
    OR has_function_privilege('authenticated','public.inspect_rent_etims_pilot_lease(uuid)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.inspect_rent_etims_pilot_lease(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Pilot enrollment inspection was granted outside the service boundary';
  END IF;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  result := jsonb_build_object(
    'approved',public.inspect_rent_etims_pilot_lease(fixture.lease_id),
    'future',public.inspect_rent_etims_pilot_lease(fixture.future_lease_id),
    'missing',public.inspect_rent_etims_pilot_lease(fixture.missing_lease_id)
  );
  IF result IS DISTINCT FROM '{
    "approved":{"outcome":"eligible","credit_notes_eligible":false},
    "future":{"outcome":"ineligible","credit_notes_eligible":false},
    "missing":{"outcome":"not_enrolled","credit_notes_eligible":false}
  }'::jsonb THEN
    RAISE EXCEPTION 'Readiness did not distinguish approval, activation date and missing scope: %',result;
  END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.rent_etims_invoices WHERE bill_id = fixture.bill_id) THEN
    RAISE EXCEPTION 'Inspecting readiness reserved a tax invoice';
  END IF;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  PERFORM public.queue_rent_etims_invoices(20);
  SELECT candidate INTO job
  FROM jsonb_array_elements(public.claim_rent_etims_invoices(20)) AS candidate
  WHERE candidate->>'bill_id' = fixture.bill_id::text;
  original := (job->>'id')::uuid;
  result := public.finish_rent_etims_invoice(original,(job->>'token')::uuid,'issued','ETIMS-PILOT/ORIGINAL/1',today);
  IF result->>'state' IS DISTINCT FROM 'issued'
    OR public.inspect_rent_etims_pilot_lease(fixture.lease_id)
      IS DISTINCT FROM '{"outcome":"eligible","credit_notes_eligible":true}'::jsonb
    OR public.inspect_rent_etims_pilot_lease(fixture.missing_lease_id)
      IS DISTINCT FROM '{"outcome":"not_enrolled","credit_notes_eligible":false}'::jsonb THEN
    RAISE EXCEPTION 'The exact issued original did not make only its approved lease ready for a credit note';
  END IF;
  RESET ROLE;
  UPDATE public.rent_etims_enrollments SET credit_notes_enabled = false WHERE id = fixture.enrollment_id;
  SET LOCAL ROLE service_role;
  IF public.inspect_rent_etims_pilot_lease(fixture.lease_id)
      IS DISTINCT FROM '{"outcome":"eligible","credit_notes_eligible":false}'::jsonb THEN
    RAISE EXCEPTION 'An issued original overrode the separate credit note enrollment approval';
  END IF;
  RESET ROLE;
  UPDATE public.rent_etims_enrollments SET credit_notes_enabled = true WHERE id = fixture.enrollment_id;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  note := (public.request_rent_etims_credit_note(fixture.landlord_id,original,'partial',100,
    'billing_error',gen_random_uuid())->>'note_id')::uuid;
  IF note IS NULL OR public.inspect_rent_etims_pilot_lease(fixture.lease_id)->>'credit_notes_eligible' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'An unresolved credit note was reported as available room for a new correction';
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.rent_etims_credit_notes WHERE id = note AND state = 'queued'
      AND claim_token IS NULL AND dispatch_started_at IS NULL) THEN
    RAISE EXCEPTION 'Inspecting readiness reserved or changed the queued credit note';
  END IF;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  result := public.cancel_rent_etims_credit_note(fixture.landlord_id,note);
  IF result->>'outcome' IS DISTINCT FROM 'cancelled'
    OR public.inspect_rent_etims_pilot_lease(fixture.lease_id)->>'credit_notes_eligible' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Cancelling an undispatched correction did not restore readiness';
  END IF;
  other_note := (public.request_rent_etims_credit_note(fixture.landlord_id,original,'full',1400,
    'billing_error',gen_random_uuid())->>'note_id')::uuid;
  SELECT candidate INTO job
  FROM jsonb_array_elements(public.claim_rent_etims_credit_notes(20)) AS candidate WHERE candidate->>'id' = other_note::text;
  result := public.finish_rent_etims_credit_note(other_note,(job->>'token')::uuid,'issued','ETIMS-PILOT/CREDIT/1',today);
  IF result->>'state' IS DISTINCT FROM 'issued'
    OR public.inspect_rent_etims_pilot_lease(fixture.lease_id)->>'credit_notes_eligible' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'A fully credited original was reported as available for another correction';
  END IF;
  RESET ROLE;
  passed := passed + 1;

  UPDATE public.tenants SET user_id = fixture.replacement_renter WHERE id = fixture.tenant_id;
  SET LOCAL ROLE service_role;
  IF public.inspect_rent_etims_pilot_lease(fixture.lease_id)
      IS DISTINCT FROM '{"outcome":"ineligible","credit_notes_eligible":false}'::jsonb THEN
    RAISE EXCEPTION 'A stale renter binding was reported as ready';
  END IF;
  RESET ROLE;
  RAISE EXCEPTION 'RENT_ETIMS_PILOT_PREFLIGHT_RESULT pass=% fail=0',passed+1;
END;
$test$;

ROLLBACK;
