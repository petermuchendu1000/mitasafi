DO $test$
<<fixture>>
DECLARE
  admin_id uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  other_renter uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  old_transaction uuid := gen_random_uuid();
  fresh_transaction uuid := gen_random_uuid();
  channel_id uuid := gen_random_uuid();
  ending date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date-5;
  statement_id uuid;
  old_permit uuid;
  fresh_permit uuid;
  claim_id uuid;
  old_token text;
  fresh_token text;
  old_ref text;
  fresh_ref text;
  occurred timestamptz;
  result jsonb;
  sections int := 0;
BEGIN
  IF has_function_privilege('authenticated',
      'public.close_returned_lease_deposit_refund_attempt(uuid,uuid,uuid,uuid,text,numeric,text,text,text,timestamptz,text,timestamptz,timestamptz,timestamptz)','EXECUTE')
    OR has_table_privilege('service_role','public.lease_deposit_refund_returned_attempts','SELECT,INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'Refund return proof privileges are too broad'; END IF;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text,ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email) VALUES (admin_id,'returned-admin@test.invalid'),(owner_id,'returned-owner@test.invalid'),
    (renter_id,'returned-renter@test.invalid'),(other_renter,'returned-other-renter@test.invalid');
  UPDATE auth.users SET phone='254712333274',phone_confirmed_at=statement_timestamp()-interval '1 day' WHERE id=renter_id;
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (admin_id,owner_id,renter_id,other_renter);
  PERFORM public.grant_admin_role(admin_id,'Returned refund test fixture');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true);
  INSERT INTO public.tenants(id,created_by,user_id,full_name,phone)
  VALUES (tenant_id,owner_id,renter_id,'Returned refund renter','+12025550143');
  INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency)
  VALUES (lease_id,owner_id,'Refund return unit','1br',1000,'KES');
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,deposit_amount,deposit_status,deposit_refunded)
  VALUES (lease_id,lease_id,tenant_id,owner_id,ending-180,ending,1000,'expired',3500,'held',0);

  SET LOCAL ROLE service_role;
  PERFORM public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'verify',NULL,'RETURN-PROOF-1');
  result := public.publish_lease_move_out_settlement(owner_id,lease_id,3500,'[]',
    public.get_lease_move_out_settlements(owner_id,'landlord',lease_id)#>>'{rows,0,draft_scope}');
  statement_id := (result->>'id')::uuid;
  PERFORM public.decide_lease_move_out_settlement(renter_id,statement_id,'accept');
  PERFORM public.confirm_lease_deposit_refund_recipient(renter_id,statement_id,
    public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'recipient_token');
  old_token := public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token';
  result := public.authorize_lease_deposit_refund(owner_id,statement_id,old_token);
  old_permit := (result->>'id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION 'Failed to prepare monitored authorization'; END IF;
  old_ref := 'DF-'||old_permit::text;
  result := public.claim_lease_deposit_refund_checks(merchant_id);
  claim_id := (result#>>'{checks,0,claim_token}')::uuid;
  occurred := clock_timestamp();
  IF public.close_returned_lease_deposit_refund_attempt(merchant_id,old_permit,gen_random_uuid(),old_transaction,old_ref,
      3500,'KES','254712333274','wallet-debit-A',occurred,'wallet-credit-A',occurred,occurred,occurred)->>'outcome'
      IS DISTINCT FROM 'stale'
    OR public.close_returned_lease_deposit_refund_attempt(merchant_id,old_permit,claim_id,old_transaction,old_ref,
      3500,'KES','254712333274','same-entry',occurred,'same-entry',occurred,occurred,occurred)->>'outcome'
      IS DISTINCT FROM 'invalid'
    OR public.close_returned_lease_deposit_refund_attempt(merchant_id,old_permit,claim_id,old_transaction,old_ref,
      3500,'KES','254712333274','wallet-debit-A',occurred,'wallet-credit-A',occurred-interval '1 minute',occurred,occurred)->>'outcome'
      IS DISTINCT FROM 'invalid'
    OR public.close_returned_lease_deposit_refund_attempt(merchant_id,old_permit,claim_id,old_transaction,old_ref,
      3500,'KES','254722333274','wallet-debit-A',occurred,'wallet-credit-A',occurred,occurred,occurred)->>'outcome'
      IS DISTINCT FROM 'review'
  THEN RAISE EXCEPTION 'Wrong worker, timestamp, wallet identity, or payee closed tracked refund'; END IF;
  RESET ROLE;
  UPDATE public.lease_deposit_refund_checks SET claim_until=clock_timestamp()-interval '1 second' WHERE authorization_id=old_permit;
  SET LOCAL ROLE service_role;
  result := public.close_returned_lease_deposit_refund_attempt(merchant_id,old_permit,claim_id,old_transaction,old_ref,
    3500,'KES','254712333274','wallet-debit-A',occurred,'wallet-credit-A',occurred,occurred,occurred);
  IF result->>'outcome' IS DISTINCT FROM 'stale' THEN RAISE EXCEPTION 'Expired worker still closed the authorization: %',result; END IF;
  result := public.claim_lease_deposit_refund_checks(merchant_id);
  claim_id := (result#>>'{checks,0,claim_token}')::uuid;
  RESET ROLE;
  BEGIN
    UPDATE public.lease_deposit_refund_authorizations SET expired_at=clock_timestamp() WHERE id=old_permit;
    RAISE EXCEPTION 'Direct update could expire an authorization without a matching return';
  EXCEPTION WHEN check_violation THEN NULL; END;
  sections := sections+1;

  SET LOCAL ROLE service_role;
  result := public.close_returned_lease_deposit_refund_attempt(merchant_id,old_permit,claim_id,old_transaction,old_ref,
    3500,'KES','+254712333274','wallet-debit-A',occurred,'wallet-credit-A',occurred,occurred,occurred);
  IF result->>'outcome' IS DISTINCT FROM 'closed'
    OR public.close_returned_lease_deposit_refund_attempt(merchant_id,old_permit,claim_id,old_transaction,old_ref,
      3500,'KES','254712333274','wallet-debit-A',occurred,'wallet-credit-A',occurred,occurred,occurred)->>'outcome'
      IS DISTINCT FROM 'duplicate'
    OR public.close_returned_lease_deposit_refund_attempt(merchant_id,old_permit,gen_random_uuid(),old_transaction,old_ref,
      3500,'KES','254712333274','wallet-debit-A',occurred,'wallet-credit-A',occurred,occurred,occurred)->>'outcome'
      IS DISTINCT FROM 'stale'
    OR public.finish_lease_deposit_refund_check(merchant_id,old_permit,claim_id,'not_found')->>'outcome' IS DISTINCT FROM 'stale'
    OR public.get_lease_deposit_refund_evidence(owner_id,'landlord',statement_id) IS NOT NULL
    OR public.get_lease_deposit_refund_readiness(other_renter,'tenant',statement_id) IS NOT NULL
    OR public.cancel_lease_deposit_refund_authorization(owner_id,old_permit)->>'outcome' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'Exact return closure or idempotency failed: %',result; END IF;
  result := public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id);
  fresh_token := result->>'authorization_token';
  IF result->>'status' IS DISTINCT FROM 'ready' OR result->>'returned_at' IS NULL
    OR result->>'authorization_id' IS NOT NULL OR fresh_token IS NOT DISTINCT FROM old_token
    OR public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'returned_at' IS DISTINCT FROM result->>'returned_at'
    OR public.authorize_lease_deposit_refund(owner_id,statement_id,old_token)->>'outcome' IS DISTINCT FROM 'changed'
    OR public.claim_lease_deposit_refund_checks(merchant_id)->'checks' IS DISTINCT FROM '[]'::jsonb
  THEN RAISE EXCEPTION 'A return created an implicit payout authorization or failed to reopen explicit approval: %',result; END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.payments WHERE payments.lease_id=fixture.lease_id)
    OR NOT EXISTS (SELECT 1 FROM public.leases WHERE id=lease_id AND deposit_status='held' AND deposit_refunded=0)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_returned_attempts AS proof
      WHERE to_jsonb(proof)::text LIKE '%254712333274%') THEN RAISE EXCEPTION 'Failed delivery posted funds or retained an unmasked phone'; END IF;
  sections := sections+1;

  SET LOCAL ROLE service_role;
  result := public.authorize_lease_deposit_refund(owner_id,statement_id,fresh_token);
  fresh_permit := (result->>'id')::uuid;
  fresh_ref := 'DF-'||fresh_permit::text;
  IF result->>'outcome' IS DISTINCT FROM 'authorized' OR fresh_permit = old_permit
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'returned_at' IS NULL
  THEN RAISE EXCEPTION 'Explicit fresh authorization or historical return disappeared: %',result; END IF;
  result := public.claim_lease_deposit_refund_checks(merchant_id);
  IF jsonb_array_length(result->'checks') <> 1 OR result#>>'{checks,0,reference}' IS DISTINCT FROM fresh_ref
  THEN RAISE EXCEPTION 'A monitored replacement reused the historical payout reference: %',result; END IF;
  BEGIN
    result := public.apply_lease_deposit_refund_evidence(fresh_permit,'reused-transaction',merchant_id,old_transaction,fresh_ref,3500,'KES',
      '254712333274','SUCCESS','LATERET002',clock_timestamp(),'wallet-debit-B');
    IF result->>'outcome' IS DISTINCT FROM 'review'
    THEN RAISE EXCEPTION 'Replacement authorization accepted the old transaction ID: %',result; END IF;
    RAISE SQLSTATE 'P7101';
  EXCEPTION WHEN SQLSTATE 'P7101' THEN NULL;
  END;
  BEGIN
    result := public.apply_lease_deposit_refund_evidence(fresh_permit,'reused-wallet',merchant_id,fresh_transaction,fresh_ref,3500,'KES',
      '254712333274','SUCCESS','LATERET003',clock_timestamp(),'wallet-credit-A');
    IF result->>'outcome' IS DISTINCT FROM 'review'
    THEN RAISE EXCEPTION 'Replacement authorization accepted the old wallet principal ID: %',result; END IF;
    RAISE SQLSTATE 'P7102';
  EXCEPTION WHEN SQLSTATE 'P7102' THEN NULL;
  END;
  result := public.apply_lease_deposit_refund_evidence(old_permit,'late-paid',merchant_id,old_transaction,old_ref,3500,'KES',
    '254712333274','SUCCESS','LATERET001',clock_timestamp(),'wallet-debit-A');
  IF result->>'outcome' IS DISTINCT FROM 'review'
    OR public.get_lease_deposit_refund_evidence(renter_id,'tenant',statement_id)->>'status' IS DISTINCT FROM 'review'
  THEN RAISE EXCEPTION 'Contradictory late receipt was not quarantined: %',result; END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.payments WHERE payments.lease_id=fixture.lease_id)
    OR NOT EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events AS event
      WHERE event.authorization_id=old_permit AND event.rationale='authorization_changed')
    OR NOT EXISTS (SELECT 1 FROM public.lease_deposit_refund_authorizations
      WHERE id=old_permit AND expired_at IS NOT NULL AND cancelled_at IS NULL)
  THEN RAISE EXCEPTION 'Late contradictory evidence changed pocket balance or misrepresented who closed the permit'; END IF;
  sections := sections+1;
  RAISE EXCEPTION 'LEASE_DEPOSIT_REFUND_RETURNED_RESULT pass=% fail=0',sections;
END
$test$;
