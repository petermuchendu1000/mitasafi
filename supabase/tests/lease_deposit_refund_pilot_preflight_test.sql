DO $test$
DECLARE
  admin_id uuid := gen_random_uuid();
  landlord_id uuid := gen_random_uuid();
  other_landlord_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  future_merchant_id uuid := gen_random_uuid();
  unknown_merchant_id uuid := gen_random_uuid();
  source_id uuid;
  result jsonb;
  groups integer := 0;
BEGIN
  IF has_function_privilege('anon','public.inspect_lease_deposit_refund_pilot_source(uuid)','EXECUTE')
    OR has_function_privilege('authenticated','public.inspect_lease_deposit_refund_pilot_source(uuid)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.inspect_lease_deposit_refund_pilot_source(uuid)','EXECUTE')
    OR has_table_privilege('service_role','public.lease_deposit_refund_sources','SELECT')
    OR NOT EXISTS (
      SELECT 1 FROM pg_proc
      WHERE oid = 'public.inspect_lease_deposit_refund_pilot_source(uuid)'::regprocedure
        AND provolatile = 's' AND prosecdef AND prorettype = 'text'::regtype
    )
  THEN RAISE EXCEPTION 'Refund pilot source preflight has an unsafe definition or grant'; END IF;
  groups := groups+1;

  INSERT INTO auth.users(id,email) VALUES
    (admin_id,'refund-pilot-admin@test.invalid'),
    (landlord_id,'refund-pilot-landlord@test.invalid'),
    (other_landlord_id,'refund-pilot-other@test.invalid');
  INSERT INTO public.profiles(id,email)
    SELECT id,email FROM auth.users WHERE id IN (admin_id,landlord_id,other_landlord_id);
  PERFORM public.grant_admin_role(admin_id,'Refund pilot preflight fixture');
  INSERT INTO public.user_roles(user_id,role,is_active)
  VALUES (landlord_id,'landlord',true),(other_landlord_id,'landlord',true);

  SET LOCAL ROLE service_role;
  IF public.inspect_lease_deposit_refund_pilot_source(NULL) IS DISTINCT FROM 'invalid_scope'
    OR public.inspect_lease_deposit_refund_pilot_source('00000000-0000-0000-0000-000000000000') IS DISTINCT FROM 'invalid_scope'
    OR public.inspect_lease_deposit_refund_pilot_source(merchant_id) IS DISTINCT FROM 'not_enrolled'
  THEN RAISE EXCEPTION 'Invalid and unenrolled merchants were not distinguished'; END IF;
  RESET ROLE;
  groups := groups+1;

  -- The DO statement has one statement timestamp. Model a review completed before it.
  INSERT INTO public.lease_deposit_refund_sources(landlord_id,merchant_id,verification_reference,verified_by,verified_at)
  VALUES (landlord_id,merchant_id,'PILOT-FIXTURE',admin_id,statement_timestamp()-interval '1 second')
  RETURNING id INTO source_id;
  SET LOCAL ROLE service_role;
  IF public.inspect_lease_deposit_refund_pilot_source(merchant_id) IS DISTINCT FROM 'eligible'
    OR public.inspect_lease_deposit_refund_pilot_source(unknown_merchant_id) IS DISTINCT FROM 'not_enrolled'
  THEN RAISE EXCEPTION 'A verified refund source was not read in exact merchant scope'; END IF;
  RESET ROLE;
  groups := groups+1;

  UPDATE public.user_roles SET is_active = false WHERE user_id = landlord_id AND role = 'landlord';
  SET LOCAL ROLE service_role;
  IF public.inspect_lease_deposit_refund_pilot_source(merchant_id) IS DISTINCT FROM 'ineligible'
  THEN RAISE EXCEPTION 'An inactive landlord passed refund pilot preflight'; END IF;
  RESET ROLE;
  UPDATE public.user_roles SET is_active = true WHERE user_id = landlord_id AND role = 'landlord';
  groups := groups+1;

  SET LOCAL ROLE service_role;
  result := public.review_lease_deposit_refund_source(admin_id,landlord_id,merchant_id,'suspend',source_id);
  IF result->>'outcome' IS DISTINCT FROM 'suspended'
    OR public.inspect_lease_deposit_refund_pilot_source(merchant_id) IS DISTINCT FROM 'ineligible'
  THEN RAISE EXCEPTION 'A suspended refund source passed pilot preflight'; END IF;
  RESET ROLE;
  groups := groups+1;

  INSERT INTO public.lease_deposit_refund_sources(landlord_id,merchant_id,verification_reference,verified_by,verified_at)
  VALUES (other_landlord_id,future_merchant_id,'PILOT-FUTURE-FIXTURE',admin_id,clock_timestamp()+interval '1 hour');
  SET LOCAL ROLE service_role;
  IF public.inspect_lease_deposit_refund_pilot_source(future_merchant_id) IS DISTINCT FROM 'ineligible'
  THEN RAISE EXCEPTION 'A future-dated review passed refund pilot preflight'; END IF;
  RESET ROLE;
  groups := groups+1;

  RAISE EXCEPTION 'LEASE_DEPOSIT_REFUND_PILOT_PREFLIGHT_RESULT pass=% fail=0',groups;
END
$test$;
