DO $test$
<<fixture>>
DECLARE
  operator_id uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  transaction_id uuid := gen_random_uuid();
  ending date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date - 6;
  statement_id uuid;
  authorization_id uuid;
  next_authorization_id uuid;
  claim_id uuid;
  occurred timestamptz;
  result jsonb;
BEGIN
  IF has_function_privilege('anon','public.get_admin_lease_deposit_refund_monitoring(uuid,uuid,integer)','EXECUTE')
    OR has_function_privilege('authenticated','public.get_admin_lease_deposit_refund_monitoring(uuid,uuid,integer)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.get_admin_lease_deposit_refund_monitoring(uuid,uuid,integer)','EXECUTE')
  THEN RAISE EXCEPTION 'Refund monitoring report grants are invalid'; END IF;

  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text,ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email) VALUES (operator_id,'refund-monitoring-admin@test.invalid'),
    (owner_id,'refund-monitoring-owner@test.invalid'),(renter_id,'refund-monitoring-tenant@test.invalid');
  UPDATE auth.users SET phone='254712543278',phone_confirmed_at=statement_timestamp()-interval '1 day' WHERE id=renter_id;
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (operator_id,owner_id,renter_id);
  PERFORM public.grant_admin_role(operator_id,'Refund monitoring fixture');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true);
  INSERT INTO public.tenants(id,created_by,user_id,full_name,phone)
    VALUES (tenant_id,owner_id,renter_id,'Refund monitoring tenant','+12025550147');
  INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency)
    VALUES (lease_id,owner_id,'Refund monitoring unit','1br',1000,'KES');
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,deposit_amount,deposit_status)
    VALUES (lease_id,lease_id,tenant_id,owner_id,ending-180,ending,1000,'expired',3500,'held');

  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.get_admin_lease_deposit_refund_monitoring(owner_id);
    RAISE EXCEPTION 'Landlord obtained the admin monitoring report';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.get_admin_lease_deposit_refund_monitoring(operator_id,NULL,-1);
    RAISE EXCEPTION 'Negative monitoring offset was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM public.review_lease_deposit_refund_source(operator_id,owner_id,merchant_id,'verify',NULL,'MONITORING-PRIVATE-CASE');
  result := public.publish_lease_move_out_settlement(owner_id,lease_id,3500,'[]',
    public.get_lease_move_out_settlements(owner_id,'landlord',lease_id)#>>'{rows,0,draft_scope}');
  statement_id := (result->>'id')::uuid;
  PERFORM public.decide_lease_move_out_settlement(renter_id,statement_id,'accept');
  PERFORM public.confirm_lease_deposit_refund_recipient(renter_id,statement_id,
    public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'recipient_token');
  result := public.authorize_lease_deposit_refund(owner_id,statement_id,
    public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token');
  authorization_id := (result->>'id')::uuid;
  claim_id := (public.claim_lease_deposit_refund_checks(merchant_id)#>>'{checks,0,claim_token}')::uuid;
  IF public.get_admin_lease_deposit_refund_monitoring(operator_id,statement_id)->>'count' IS DISTINCT FROM '0'
    OR public.finish_lease_deposit_refund_check(merchant_id,authorization_id,claim_id,'review')->>'outcome' IS DISTINCT FROM 'finished'
  THEN RAISE EXCEPTION 'Claimed or unavailable refund appeared as an unresolved review'; END IF;
  result := public.get_admin_lease_deposit_refund_monitoring(operator_id,statement_id);
  IF result->>'count' IS DISTINCT FROM '1' OR result#>>'{rows,0,state}' IS DISTINCT FROM 'review'
    OR result#>>'{rows,0,observed_at}' IS NULL
  THEN RAISE EXCEPTION 'Unresolved refund was missing from the private queue'; END IF;

  RESET ROLE;
  UPDATE public.lease_deposit_refund_checks SET next_check_at=clock_timestamp()-interval '1 second'
    WHERE lease_deposit_refund_checks.authorization_id=fixture.authorization_id;
  SET LOCAL ROLE service_role;
  claim_id := (public.claim_lease_deposit_refund_checks(merchant_id)#>>'{checks,0,claim_token}')::uuid;
  occurred := clock_timestamp();
  result := public.close_returned_lease_deposit_refund_attempt(merchant_id,authorization_id,claim_id,transaction_id,
    'DF-'||authorization_id::text,3500,'KES','254712543278','private-debit',occurred,'private-credit',occurred,occurred,occurred);
  IF result->>'outcome' IS DISTINCT FROM 'closed' THEN RAISE EXCEPTION 'Could not close test return: %',result; END IF;
  result := public.get_admin_lease_deposit_refund_monitoring(operator_id,statement_id);
  IF result->>'count' IS DISTINCT FROM '1' OR result#>>'{rows,0,state}' IS DISTINCT FROM 'returned'
    OR result#>>'{rows,0,authorization_id}' IS DISTINCT FROM authorization_id::text
    OR result#>>'{rows,0,statement_id}' IS DISTINCT FROM statement_id::text
    OR result#>>'{rows,0,currency}' IS DISTINCT FROM 'KES'
    OR (result#>>'{rows,0,amount}')::numeric IS DISTINCT FROM 3500::numeric
    OR result#>>'{rows,0,reference}' IS DISTINCT FROM ('DF-'||authorization_id::text)
    OR (result#>'{rows,0}') - ARRAY['authorization_id','statement_id','state','currency','amount','reference','observed_at'] <> '{}'::jsonb
    OR result::text ~ '(254712543278|private-debit|private-credit|recipient_mac|MONITORING-PRIVATE-CASE)'
    OR result::text LIKE '%'||transaction_id::text||'%'
  THEN RAISE EXCEPTION 'Returned refund projection was duplicated, incorrect, or leaked private evidence'; END IF;

  result := public.authorize_lease_deposit_refund(owner_id,statement_id,
    public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token');
  next_authorization_id := (result->>'id')::uuid;
  claim_id := (public.claim_lease_deposit_refund_checks(merchant_id)#>>'{checks,0,claim_token}')::uuid;
  PERFORM public.finish_lease_deposit_refund_check(merchant_id,next_authorization_id,claim_id,'review');
  result := public.get_admin_lease_deposit_refund_monitoring(operator_id,statement_id,1);
  IF result->>'count' IS DISTINCT FROM '2' OR jsonb_array_length(result->'rows') <> 1
    OR result#>>'{rows,0,authorization_id}' IS DISTINCT FROM authorization_id::text
    OR public.get_admin_lease_deposit_refund_monitoring(operator_id,gen_random_uuid())->>'count' IS DISTINCT FROM '0'
  THEN RAISE EXCEPTION 'Monitoring pagination or statement isolation failed'; END IF;
  RESET ROLE;
  RAISE EXCEPTION 'LEASE_DEPOSIT_REFUND_ADMIN_MONITORING_RESULT pass=4 fail=0';
END;
$test$;
