DO $test$
DECLARE
  admin_id uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  other_renter uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  agreement_id uuid;
  main_lease uuid := gen_random_uuid();
  below_minimum uuid := gen_random_uuid();
  zero_return uuid := gen_random_uuid();
  usd_lease uuid := gen_random_uuid();
  source_id uuid;
  restore_source_id uuid;
  authorization_id uuid;
  second_authorization uuid;
  merchant_id uuid := gen_random_uuid();
  lease uuid;
  ending date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date-4;
  original_contact text := '254712000701';
  replacement_contact text := '254722000701';
  recipient_token text;
  ready_token text;
  new_ready_token text;
  result jsonb;
  groups integer := 0;
BEGIN
  IF has_table_privilege('service_role','public.lease_deposit_refund_token_key','SELECT')
    OR has_table_privilege('service_role','public.lease_deposit_refund_consents','SELECT')
    OR has_table_privilege('service_role','public.lease_deposit_refund_authorizations','SELECT')
    OR has_function_privilege('authenticated','public.get_lease_deposit_refund_readiness(uuid,text,uuid)','EXECUTE')
    OR has_function_privilege('service_role','public.lease_deposit_refund_mac(text,jsonb)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.authorize_lease_deposit_refund(uuid,uuid,text)','EXECUTE')
  THEN RAISE EXCEPTION 'Refund records or secrets have unsafe grants'; END IF;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text,ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email,phone,phone_confirmed_at)
  VALUES (admin_id,'refund-prep-admin@test.invalid',NULL,NULL),(owner_id,'refund-prep-owner@test.invalid',NULL,NULL),
    (outsider,'refund-prep-outside@test.invalid',NULL,NULL),(renter_id,'refund-prep-renter@test.invalid',original_contact,NULL),
    (other_renter,'refund-prep-other-renter@test.invalid',NULL,NULL);
  INSERT INTO public.profiles(id,email)
  SELECT id,email FROM auth.users WHERE id IN (admin_id,owner_id,outsider,renter_id,other_renter);
  PERFORM public.grant_admin_role(admin_id,'Refund preparation fixture');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true),(outsider,'landlord',true);
  INSERT INTO public.tenants(id,created_by,user_id,full_name,phone)
  VALUES (tenant_id,owner_id,renter_id,'Refund test renter','+12025550971');
  FOREACH lease IN ARRAY ARRAY[main_lease,below_minimum,zero_return,usd_lease] LOOP
    INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency)
    VALUES (lease,owner_id,'Refund test unit','1br',1000,CASE WHEN lease = usd_lease THEN 'USD' ELSE 'KES' END);
    INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,deposit_amount,deposit_status,deposit_refunded)
    VALUES (lease,lease,tenant_id,owner_id,ending-30,ending,1000,'expired',200,'held',0);
  END LOOP;

  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.get_lease_deposit_refund_sources(owner_id);
    RAISE EXCEPTION 'Landlord could read the sender registry';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.review_lease_deposit_refund_source(renter_id,owner_id,merchant_id,'verify',NULL,'CASE-100');
    RAISE EXCEPTION 'Renter could set a sender';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  result := public.get_lease_deposit_refund_sources(admin_id,owner_id);
  IF result#>>'{landlord,eligible}' IS DISTINCT FROM 'true' OR result->>'count' IS DISTINCT FROM '0'
    OR public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'verify',NULL,'https://secret.invalid')->>'outcome'
      IS DISTINCT FROM 'invalid'
    OR public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'verify',NULL,'WhSeC_fixture')->>'outcome'
      IS DISTINCT FROM 'invalid'
    OR public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'verify',NULL,'PP_TEST_fixture')->>'outcome'
      IS DISTINCT FROM 'invalid'
    THEN RAISE EXCEPTION 'Invalid sources or pre-registration lookup incorrect: %',result; END IF;
  result := public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'verify',NULL,'CASE-100');
  source_id := (result->>'id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'verified'
    OR public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'verify',NULL,'CASE-100')->>'id' IS DISTINCT FROM source_id::text
    OR public.review_lease_deposit_refund_source(admin_id,outsider,merchant_id,'verify',NULL,'CASE-100')->>'outcome' IS DISTINCT FROM 'conflict'
  THEN RAISE EXCEPTION 'Sender verification, exact replay, or cross-landlord merchant guard failed: %',result; END IF;
  groups := groups+1;

  FOREACH lease IN ARRAY ARRAY[main_lease,below_minimum,zero_return,usd_lease] LOOP
    result := public.publish_lease_move_out_settlement(owner_id,lease,200,
      CASE WHEN lease IN (below_minimum,zero_return) THEN jsonb_build_array(jsonb_build_object('category','repairs',
        'description','Fixture repairs','amount',CASE WHEN lease = zero_return THEN 200 ELSE 195 END)) ELSE '[]'::jsonb END,
      public.get_lease_move_out_settlements(owner_id,'landlord',lease)#>>'{rows,0,draft_scope}');
    agreement_id := (result->>'id')::uuid;
    IF result->>'outcome' IS DISTINCT FROM 'proposed' OR
      public.get_lease_deposit_refund_readiness(renter_id,'tenant',agreement_id) IS NOT NULL
    THEN RAISE EXCEPTION 'A statement without tenant agreement exposed refund preparation: %',result; END IF;
    result := public.decide_lease_move_out_settlement(renter_id,agreement_id,'accept');
    IF result->>'outcome' IS DISTINCT FROM 'agreed' THEN RAISE EXCEPTION 'Could not accept synthetic agreement: %',result; END IF;
    result := public.get_lease_deposit_refund_readiness(renter_id,'tenant',agreement_id);
    IF result->>'status' IS DISTINCT FROM (CASE WHEN lease = main_lease THEN 'waiting_for_setup'
      WHEN lease = zero_return THEN 'no_refund' ELSE 'unsupported' END) OR result->>'can_confirm' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'Positive KES minimum, zero refund, or unsupported currency state is incorrect: %',result; END IF;
  END LOOP;
  agreement_id := (public.get_lease_move_out_settlements(owner_id,'landlord',main_lease)#>>'{history,0,id}')::uuid;
  result := public.get_lease_deposit_refund_readiness(renter_id,'tenant',agreement_id);
  IF result->>'recipient' IS DISTINCT FROM 'unverified' OR result->>'masked_phone' IS NOT NULL
    OR result->>'recipient_token' IS NOT NULL OR public.get_lease_deposit_refund_readiness(other_renter,'tenant',agreement_id) IS NOT NULL
    OR public.get_lease_deposit_refund_readiness(outsider,'landlord',agreement_id) IS NOT NULL
  THEN RAISE EXCEPTION 'An unverified phone or a foreign statement was exposed: %',result; END IF;
  RESET ROLE;
  UPDATE auth.users SET phone_confirmed_at = statement_timestamp()-interval '1 day' WHERE id = renter_id;
  SET LOCAL ROLE service_role;
  result := public.get_lease_deposit_refund_readiness(renter_id,'tenant',agreement_id);
  recipient_token := result->>'recipient_token';
  IF result->>'recipient' IS DISTINCT FROM 'not_confirmed' OR result->>'can_confirm' IS DISTINCT FROM 'true'
    OR result->>'masked_phone' IS DISTINCT FROM '•••• 0701' OR recipient_token !~ '^[a-f0-9]{64}$'
    OR result::text LIKE '%' || original_contact || '%'
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',agreement_id)->>'masked_phone' IS NOT NULL
  THEN RAISE EXCEPTION 'Verified account phone was not masked or was exposed before consent: %',result; END IF;
  RESET ROLE;
  UPDATE auth.users SET phone = replacement_contact,phone_confirmed_at = statement_timestamp()-interval '1 hour' WHERE id = renter_id;
  SET LOCAL ROLE service_role;
  IF public.confirm_lease_deposit_refund_recipient(renter_id,agreement_id,recipient_token)->>'outcome' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'A different phone with the same last four digits inherited consent'; END IF;
  recipient_token := public.get_lease_deposit_refund_readiness(renter_id,'tenant',agreement_id)->>'recipient_token';
  result := public.confirm_lease_deposit_refund_recipient(renter_id,agreement_id,recipient_token);
  IF result->>'outcome' IS DISTINCT FROM 'confirmed'
    OR public.confirm_lease_deposit_refund_recipient(renter_id,agreement_id,recipient_token)->>'outcome' IS DISTINCT FROM 'confirmed'
  THEN RAISE EXCEPTION 'Verified explicit consent or its retry failed: %',result; END IF;
  result := public.get_lease_deposit_refund_readiness(owner_id,'landlord',agreement_id);
  ready_token := result->>'authorization_token';
  IF result->>'status' IS DISTINCT FROM 'ready' OR result->>'recipient' IS DISTINCT FROM 'confirmed' OR result->>'can_authorize' IS DISTINCT FROM 'true'
    OR result->>'recipient_token' IS NOT NULL OR result::text LIKE '%' || replacement_contact || '%'
  THEN RAISE EXCEPTION 'Consent readiness leaked or authorization was not prepared: %',result; END IF;
  groups := groups+1;

  result := public.authorize_lease_deposit_refund(owner_id,agreement_id,ready_token);
  authorization_id := (result->>'id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'authorized'
    OR public.authorize_lease_deposit_refund(owner_id,agreement_id,ready_token)->>'id' IS DISTINCT FROM authorization_id::text
    OR public.cancel_lease_deposit_refund_authorization(outsider,authorization_id)->>'outcome' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'Authorization was unscoped or failed a retry: %',result; END IF;
  result := public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'suspend',source_id);
  IF result->>'outcome' IS DISTINCT FROM 'suspended'
    OR public.review_lease_deposit_refund_source(admin_id,outsider,merchant_id,'verify',NULL,'CASE-200')->>'outcome' IS DISTINCT FROM 'conflict'
  THEN RAISE EXCEPTION 'Suspended source was transferred to another landlord: %',result; END IF;
  result := public.get_lease_deposit_refund_readiness(owner_id,'landlord',agreement_id);
  IF result->>'status' IS DISTINCT FROM 'review' OR result->>'source' IS DISTINCT FROM 'suspended'
    OR result->>'can_authorize' IS DISTINCT FROM 'false' OR result->>'can_cancel' IS DISTINCT FROM 'true'
  THEN RAISE EXCEPTION 'Suspension did not hold existing authorization: %',result; END IF;
  result := public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'verify',source_id,'CASE-250');
  restore_source_id := (result->>'id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'verified' OR restore_source_id = source_id
    OR public.get_lease_deposit_refund_sources(admin_id)->>'count' IS DISTINCT FROM '1'
    OR public.get_lease_deposit_refund_sources(admin_id,owner_id)->>'count' IS DISTINCT FROM '2'
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',agreement_id)->>'status' IS DISTINCT FROM 'review'
  THEN RAISE EXCEPTION 'Restored sender silently reinstated stale authority or lost history: %',result; END IF;
  result := public.cancel_lease_deposit_refund_authorization(owner_id,authorization_id);
  IF result->>'outcome' IS DISTINCT FROM 'cancelled' THEN RAISE EXCEPTION 'Authorized owner could not cancel: %',result; END IF;
  new_ready_token := public.get_lease_deposit_refund_readiness(owner_id,'landlord',agreement_id)->>'authorization_token';
  result := public.authorize_lease_deposit_refund(owner_id,agreement_id,new_ready_token);
  second_authorization := (result->>'id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'authorized' OR second_authorization = authorization_id
  THEN RAISE EXCEPTION 'An intentionally refreshed authorization did not work: %',result; END IF;
  PERFORM public.cancel_lease_deposit_refund_authorization(owner_id,second_authorization);
  IF public.authorize_lease_deposit_refund(owner_id,agreement_id,new_ready_token)->>'outcome' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'A delayed retry reused a cancelled authorization'; END IF;
  new_ready_token := public.get_lease_deposit_refund_readiness(owner_id,'landlord',agreement_id)->>'authorization_token';
  result := public.authorize_lease_deposit_refund(owner_id,agreement_id,new_ready_token);
  IF result->>'outcome' IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION 'Current prepare authorization could not be retained'; END IF;
  RESET ROLE;
  UPDATE auth.users SET phone=original_contact,phone_confirmed_at=statement_timestamp()-interval '1 minute' WHERE id = renter_id;
  SET LOCAL ROLE service_role;
  result := public.get_lease_deposit_refund_readiness(renter_id,'tenant',agreement_id);
  IF result->>'status' IS DISTINCT FROM 'review' OR result->>'recipient' IS DISTINCT FROM 'changed'
    OR result->>'can_confirm' IS DISTINCT FROM 'false' OR result->>'recipient_token' IS NOT NULL
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',agreement_id)->>'masked_phone' IS NOT NULL
  THEN RAISE EXCEPTION 'An authorized statement did not invalidate on a verified contact revision: %',result; END IF;
  PERFORM public.cancel_lease_deposit_refund_authorization(owner_id,(result->>'authorization_id')::uuid);
  result := public.get_lease_deposit_refund_readiness(renter_id,'tenant',agreement_id);
  IF result->>'can_confirm' IS DISTINCT FROM 'true' OR result->>'recipient_token' IS NULL
  THEN RAISE EXCEPTION 'The verified replacement phone could not be reconfirmed after owner cancellation: %',result; END IF;
  RESET ROLE;
  groups := groups+1;

  UPDATE public.leases SET deposit_status = 'partially_refunded',deposit_refunded = 15 WHERE id = main_lease;
  SET LOCAL ROLE service_role;
  result := public.get_lease_deposit_refund_readiness(owner_id,'landlord',agreement_id);
  IF result->>'status' IS DISTINCT FROM 'review' OR result->>'can_authorize' IS DISTINCT FROM 'false'
    OR result->>'amount' IS DISTINCT FROM '200.00' THEN
    RAISE EXCEPTION 'Later held-deposit drift altered the agreed return or stayed eligible: %',result;
  END IF;
  RESET ROLE;
  UPDATE public.tenants SET user_id = other_renter WHERE id = tenant_id;
  SET LOCAL ROLE service_role;
  IF public.get_lease_deposit_refund_readiness(renter_id,'tenant',agreement_id) IS NOT NULL
    OR public.get_lease_deposit_refund_readiness(other_renter,'tenant',agreement_id) IS NOT NULL
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',agreement_id)->>'status' IS DISTINCT FROM 'review'
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',agreement_id)->>'masked_phone' IS NOT NULL
  THEN RAISE EXCEPTION 'Tenant relink leaked private recipient or failed to hold authorization'; END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.payments WHERE lease_id IN (main_lease,below_minimum,zero_return,usd_lease))
    OR (SELECT count(*) FROM public.lease_deposit_refund_consents WHERE statement_id = agreement_id) <> 1
    OR (SELECT count(*) FROM public.audit_log WHERE entity_id IN (source_id,restore_source_id)
      AND action IN ('deposit_refund_source_verified','deposit_refund_source_suspended')) <> 3
  THEN RAISE EXCEPTION 'Preparation posted cash, duplicated consent, or lost the admin audit events'; END IF;
  groups := groups+1;
  RAISE EXCEPTION 'LEASE_DEPOSIT_REFUND_PREPARATION_RESULT pass=% fail=0',groups;
END
$test$;
