DO $test$
<<fixture>>
DECLARE
  admin_id uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  other_renter uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  other_tenant uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  other_lease uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  other_merchant uuid := gen_random_uuid();
  transaction_id uuid := gen_random_uuid();
  evidence_at timestamptz;
  source_id uuid;
  statement_id uuid;
  other_statement uuid;
  authorization_id uuid;
  other_authorization uuid;
  claim_id uuid;
  old_claim uuid;
  saved_reference text;
  ending date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date-5;
  result jsonb;
  groups integer := 0;
BEGIN
  IF has_function_privilege('authenticated','public.claim_lease_deposit_refund_checks(uuid,integer)','EXECUTE')
    OR has_function_privilege('anon','public.get_lease_deposit_refund_monitoring(uuid,text,uuid)','EXECUTE')
    OR has_function_privilege('service_role','public.lease_deposit_refund_check_scope(uuid,timestamptz)','EXECUTE')
    OR has_table_privilege('service_role','public.lease_deposit_refund_checks','SELECT,INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'The background job state is accessible through broad grants'; END IF;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text,ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email) VALUES (admin_id,'check-admin@test.invalid'),(owner_id,'check-owner@test.invalid'),
    (other_owner,'check-other-owner@test.invalid'),(renter_id,'check-renter@test.invalid'),
    (other_renter,'check-other-renter@test.invalid');
  UPDATE auth.users SET phone='254712333272',phone_confirmed_at=statement_timestamp()-interval '1 day' WHERE id=renter_id;
  UPDATE auth.users SET phone='254722333272',phone_confirmed_at=statement_timestamp()-interval '1 day' WHERE id=other_renter;
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (admin_id,owner_id,other_owner,renter_id,other_renter);
  PERFORM public.grant_admin_role(admin_id,'Refund monitoring fixture');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true),(other_owner,'landlord',true);
  INSERT INTO public.tenants(id,created_by,user_id,full_name,phone) VALUES
    (tenant_id,owner_id,renter_id,'Refund check renter','+12025550144'),
    (other_tenant,other_owner,other_renter,'Refund check other renter','+12025550145');
  INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency) VALUES
    (lease_id,owner_id,'Check unit','1br',1000,'KES'),(other_lease,other_owner,'Other check unit','1br',1000,'KES');
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,deposit_amount,deposit_status)
  VALUES (lease_id,lease_id,tenant_id,owner_id,ending-180,ending,1000,'expired',1000,'held'),
    (other_lease,other_lease,other_tenant,other_owner,ending-180,ending,1000,'expired',2000,'held');

  SET LOCAL ROLE service_role;
  result := public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'verify',NULL,'MONITOR-A');
  source_id := (result->>'id')::uuid;
  PERFORM public.review_lease_deposit_refund_source(admin_id,other_owner,other_merchant,'verify',NULL,'MONITOR-B');
  result := public.publish_lease_move_out_settlement(owner_id,lease_id,1000,'[]',
    public.get_lease_move_out_settlements(owner_id,'landlord',lease_id)#>>'{rows,0,draft_scope}');
  statement_id := (result->>'id')::uuid;
  PERFORM public.decide_lease_move_out_settlement(renter_id,statement_id,'accept');
  PERFORM public.confirm_lease_deposit_refund_recipient(renter_id,statement_id,
    public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'recipient_token');
  result := public.authorize_lease_deposit_refund(owner_id,statement_id,
    public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token');
  authorization_id := (result->>'id')::uuid;
  result := public.publish_lease_move_out_settlement(other_owner,other_lease,2000,'[]',
    public.get_lease_move_out_settlements(other_owner,'landlord',other_lease)#>>'{rows,0,draft_scope}');
  other_statement := (result->>'id')::uuid;
  PERFORM public.decide_lease_move_out_settlement(other_renter,other_statement,'accept');
  PERFORM public.confirm_lease_deposit_refund_recipient(other_renter,other_statement,
    public.get_lease_deposit_refund_readiness(other_renter,'tenant',other_statement)->>'recipient_token');
  result := public.authorize_lease_deposit_refund(other_owner,other_statement,
    public.get_lease_deposit_refund_readiness(other_owner,'landlord',other_statement)->>'authorization_token');
  other_authorization := (result->>'id')::uuid;

  result := public.claim_lease_deposit_refund_checks(merchant_id);
  claim_id := (result#>>'{checks,0,claim_token}')::uuid;
  saved_reference := result#>>'{checks,0,reference}';
  IF claim_id IS NULL OR jsonb_array_length(result->'checks') <> 1
    OR result#>>'{checks,0,authorization_id}' IS DISTINCT FROM authorization_id::text
    OR result#>>'{checks,0,statement_id}' IS DISTINCT FROM statement_id::text
    OR (result#>>'{checks,0,amount}')::numeric IS DISTINCT FROM 1000
    OR result#>>'{checks,0,authorized_at}' IS NULL OR result#>>'{checks,0,transaction_id}' IS NOT NULL
    OR result#>>'{checks,0,original_receipt}' IS NOT NULL OR saved_reference IS DISTINCT FROM 'DF-'||authorization_id::text
    OR result::text LIKE '%254712333272%'
    OR public.claim_lease_deposit_refund_checks(merchant_id)->'checks' IS DISTINCT FROM '[]'::jsonb
    OR public.get_lease_deposit_refund_monitoring(renter_id,'tenant',statement_id) IS NOT NULL
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'can_cancel' IS DISTINCT FROM 'false'
    OR public.cancel_lease_deposit_refund_authorization(owner_id,authorization_id)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.finish_lease_deposit_refund_check(other_merchant,authorization_id,claim_id,'pending')->>'outcome' IS DISTINCT FROM 'stale'
  THEN RAISE EXCEPTION 'Check reservation was exposed, cross-merchant, duplicated, or cancelled while leased: %',result; END IF;
  result := public.claim_lease_deposit_refund_checks(other_merchant);
  IF jsonb_array_length(result->'checks') <> 1 OR result#>>'{checks,0,authorization_id}' IS DISTINCT FROM other_authorization::text
  THEN RAISE EXCEPTION 'Another credential did not get exactly its own authorization: %',result; END IF;
  RESET ROLE;
  groups := groups+1;

  old_claim := claim_id;
  UPDATE public.lease_deposit_refund_checks SET claim_until=clock_timestamp()-interval '1 second'
  WHERE lease_deposit_refund_checks.authorization_id=fixture.authorization_id;
  SET LOCAL ROLE service_role;
  result := public.claim_lease_deposit_refund_checks(merchant_id,1);
  claim_id := (result#>>'{checks,0,claim_token}')::uuid;
  IF claim_id IS NULL OR claim_id = old_claim
    OR public.finish_lease_deposit_refund_check(merchant_id,authorization_id,old_claim,'not_found')->>'outcome' IS DISTINCT FROM 'stale'
    OR public.finish_lease_deposit_refund_check(merchant_id,authorization_id,claim_id,'reconciled')->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.finish_lease_deposit_refund_check(merchant_id,authorization_id,claim_id,'pending')->>'outcome' IS DISTINCT FROM 'finished'
  THEN RAISE EXCEPTION 'Stale worker could finish, claim could not recover, or false proof was accepted'; END IF;
  result := public.get_lease_deposit_refund_monitoring(renter_id,'tenant',statement_id);
  IF result->>'provider_observation' IS DISTINCT FROM 'pending' OR result->>'last_checked_at' IS NULL
    OR result ? 'transaction_id' OR result ? 'original_receipt' OR result ? 'claim_token'
    OR public.get_lease_deposit_refund_monitoring(other_renter,'tenant',statement_id) IS NOT NULL
    OR public.get_lease_deposit_refund_monitoring(other_owner,'landlord',statement_id) IS NOT NULL
  THEN RAISE EXCEPTION 'Polling metadata was not scoped and privacy-safe: %',result; END IF;
  RESET ROLE;
  UPDATE public.lease_deposit_refund_checks SET next_check_at=clock_timestamp()-interval '1 second'
  WHERE lease_deposit_refund_checks.authorization_id=fixture.authorization_id;
  SET LOCAL ROLE service_role;
  result := public.claim_lease_deposit_refund_checks(merchant_id,1);
  claim_id := (result#>>'{checks,0,claim_token}')::uuid;
  result := public.finish_lease_deposit_refund_check(merchant_id,authorization_id,claim_id,'unavailable');
  IF result->>'provider_observation' IS DISTINCT FROM 'pending'
    OR public.get_lease_deposit_refund_monitoring(owner_id,'landlord',statement_id)->>'provider_observation' IS DISTINCT FROM 'pending'
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'can_cancel' IS DISTINCT FROM 'false'
    OR public.cancel_lease_deposit_refund_authorization(owner_id,authorization_id)->>'outcome' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'An outage could erase the observed pending transfer or enable a second payment'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.lease_deposit_refund_checks AS job WHERE job.authorization_id=fixture.authorization_id
    AND job.last_outcome='unavailable' AND job.consecutive_unavailable=1 AND job.next_check_at=job.last_checked_at+interval '15 minutes')
    OR EXISTS (SELECT 1 FROM public.payments WHERE payments.lease_id=fixture.lease_id)
  THEN RAISE EXCEPTION 'Missing backoff or observed-only check posted money'; END IF;
  IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_check_scope(source_id,clock_timestamp()+interval '31 days'))
  THEN RAISE EXCEPTION 'Unseen authorization kept polling indefinitely'; END IF;
  groups := groups+1;

  SET LOCAL ROLE service_role;
  evidence_at := clock_timestamp();
  result := public.apply_lease_deposit_refund_evidence(authorization_id,'monitor-paid',merchant_id,transaction_id,saved_reference,
    1000,'KES','254712333272','SUCCESS','CHEKREF001',evidence_at,'monitor-debit');
  IF result->>'outcome' IS DISTINCT FROM 'confirmed' THEN RAISE EXCEPTION 'Failed to establish real original provider evidence: %',result; END IF;
  RESET ROLE;
  UPDATE public.lease_deposit_refund_checks SET next_check_at=clock_timestamp()-interval '1 second'
  WHERE lease_deposit_refund_checks.authorization_id=fixture.authorization_id;
  SET LOCAL ROLE service_role;
  result := public.claim_lease_deposit_refund_checks(merchant_id,1);
  claim_id := (result#>>'{checks,0,claim_token}')::uuid;
  IF claim_id IS NULL OR result#>>'{checks,0,transaction_id}' IS DISTINCT FROM transaction_id::text
    OR result#>>'{checks,0,original_receipt}' IS DISTINCT FROM 'CHEKREF001'
  THEN RAISE EXCEPTION 'Previously posted payment could not be checked for reversal: %',result; END IF;
  IF public.finish_lease_deposit_refund_check(merchant_id,authorization_id,claim_id,'reconciled')->>'outcome' IS DISTINCT FROM 'finished'
  THEN RAISE EXCEPTION 'Actual reconciliation evidence could not complete the claim'; END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_check_scope(source_id,clock_timestamp()+interval '46 days'))
  THEN RAISE EXCEPTION 'Old paid transaction was selected beyond its reversal monitoring window'; END IF;
  UPDATE public.lease_deposit_refund_checks SET next_check_at=clock_timestamp()-interval '1 second'
  WHERE lease_deposit_refund_checks.authorization_id=fixture.authorization_id;
  SET LOCAL ROLE service_role;
  result := public.claim_lease_deposit_refund_checks(merchant_id,1);
  claim_id := (result#>>'{checks,0,claim_token}')::uuid;
  IF claim_id IS NULL THEN RAISE EXCEPTION 'Could not hold the active reversal lookup for its completion'; END IF;
  result := public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'suspend',source_id);
  IF result->>'outcome' IS DISTINCT FROM 'suspended' OR
    public.claim_lease_deposit_refund_checks(merchant_id)->'checks' IS DISTINCT FROM '[]'::jsonb
  THEN RAISE EXCEPTION 'Suspended credentials were offered new monitoring jobs'; END IF;
  result := public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'verify',source_id,'MONITOR-RESTORE');
  IF result->>'outcome' IS DISTINCT FROM 'verified' OR
    public.claim_lease_deposit_refund_checks(merchant_id)->'checks' IS DISTINCT FROM '[]'::jsonb
  THEN RAISE EXCEPTION 'Restored merchant approval silently reactivated historical credentials'; END IF;
  result := public.apply_lease_deposit_refund_evidence(authorization_id,'monitor-returned',merchant_id,transaction_id,saved_reference,
    1000,'KES','254712333272','REVERSED','CHEKREF001',clock_timestamp(),'monitor-credit');
  IF result->>'outcome' IS DISTINCT FROM 'review' THEN RAISE EXCEPTION 'Matched return could not update existing evidence'; END IF;
  result := public.finish_lease_deposit_refund_check(merchant_id,authorization_id,claim_id,'reconciled');
  IF result->>'outcome' IS DISTINCT FROM 'finished' THEN RAISE EXCEPTION 'Verified review could not complete its original worker lease'; END IF;
  IF result->>'provider_observation' IS DISTINCT FROM 'review' OR
    public.get_lease_deposit_refund_monitoring(renter_id,'tenant',statement_id)->>'provider_observation'
    IS DISTINCT FROM 'review' THEN RAISE EXCEPTION 'Worker outcome disguised reviewed evidence as a confirmed payout'; END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.lease_deposit_refund_check_scope(source_id,clock_timestamp()))
    OR NOT EXISTS (SELECT 1 FROM public.payments AS payment WHERE payment.lease_id=fixture.lease_id AND payment.status='reversed')
  THEN RAISE EXCEPTION 'Reconciled reversal remained eligible or lost its original ledger proof'; END IF;
  groups := groups+1;
  RAISE EXCEPTION 'LEASE_DEPOSIT_REFUND_CHECKS_RESULT pass=% fail=0',groups;
END
$test$;
