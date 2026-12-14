DO $test$
<<fixture>>
DECLARE
  admin_id uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  key_id uuid := gen_random_uuid();
  approval_id uuid := gen_random_uuid();
  claim_id uuid;
  first_id uuid;
  second_id uuid;
  statement_id uuid;
  close_id uuid := gen_random_uuid();
  close_note text := 'PalPluss confirmed the original approval expired without sending.';
  ending date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date-6;
  snapshot jsonb;
  result jsonb;
  proof jsonb;
  revision text;
  token text;
  checks integer := 0;
BEGIN
  IF has_table_privilege('service_role','public.lease_deposit_refund_non_send_proofs','INSERT')
    OR has_table_privilege('authenticated','public.lease_deposit_refund_non_send_proofs','SELECT')
    OR has_function_privilege('authenticated','public.record_lease_deposit_refund_non_send(uuid,uuid,uuid,uuid,jsonb)','EXECUTE')
    OR has_function_privilege('anon','public.request_admin_lease_deposit_refund_recheck(uuid,uuid,uuid,text,uuid)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.finish_lease_deposit_refund_recheck(uuid,uuid,uuid,uuid)','EXECUTE')
  THEN RAISE EXCEPTION 'Recovery privileges are not service scoped'; END IF;
  checks := checks+1;

  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text,ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email) VALUES (admin_id,'recovery-admin@test.invalid'),(owner_id,'recovery-owner@test.invalid'),
    (renter_id,'recovery-renter@test.invalid');
  UPDATE auth.users SET phone='254712333201',phone_confirmed_at=statement_timestamp()-interval '1 day' WHERE id=renter_id;
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (admin_id,owner_id,renter_id);
  PERFORM public.grant_admin_role(admin_id,'Refund recovery test fixture');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true);
  INSERT INTO public.tenants(id,created_by,user_id,full_name,phone)
  VALUES (tenant_id,owner_id,renter_id,'Recovery renter','+12025550188');
  INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency)
  VALUES (lease_id,owner_id,'Recovery unit','1br',1000,'KES');
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,
    deposit_amount,deposit_status,deposit_refunded)
  VALUES (lease_id,lease_id,tenant_id,owner_id,ending-180,ending,1000,'expired',3500,'held',0);

  SET LOCAL ROLE service_role;
  PERFORM public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'verify',NULL,'RECOVERY-SOURCE');
  result := public.publish_lease_move_out_settlement(owner_id,lease_id,3500,'[]',
    public.get_lease_move_out_settlements(owner_id,'landlord',lease_id)#>>'{rows,0,draft_scope}');
  statement_id := (result->>'id')::uuid;
  PERFORM public.decide_lease_move_out_settlement(renter_id,statement_id,'accept');
  PERFORM public.confirm_lease_deposit_refund_recipient(renter_id,statement_id,
    public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'recipient_token');
  token := public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token';
  first_id := (public.authorize_lease_deposit_refund(owner_id,statement_id,token)->>'id')::uuid;
  IF public.queue_lease_deposit_refund_dispatch(owner_id,first_id,token,merchant_id,key_id)->>'outcome'
    IS DISTINCT FROM 'queued' THEN RAISE EXCEPTION 'Fixture could not queue'; END IF;
  claim_id := (public.claim_lease_deposit_refund_dispatch(merchant_id,key_id)#>>'{jobs,0,claim_token}')::uuid;
  IF public.begin_lease_deposit_refund_dispatch(merchant_id,key_id,first_id,claim_id)->>'outcome' IS DISTINCT FROM 'sending'
    OR public.finish_lease_deposit_refund_dispatch(merchant_id,key_id,first_id,claim_id,'pending_approval',approval_id)->>'state'
      IS DISTINCT FROM 'pending_approval'
  THEN RAISE EXCEPTION 'Fixture could not persist the exact approval'; END IF;
  RESET ROLE;
  UPDATE public.lease_deposit_refund_dispatches SET next_attempt_at=clock_timestamp()-interval '1 second'
  WHERE authorization_id=first_id;
  SET LOCAL ROLE service_role;
  claim_id := (public.claim_lease_deposit_refund_dispatch(merchant_id,key_id)#>>'{jobs,0,claim_token}')::uuid;
  result := public.finish_lease_deposit_refund_dispatch(merchant_id,key_id,first_id,claim_id,'blocked');
  IF result->>'state' IS DISTINCT FROM 'blocked'
    OR public.cancel_lease_deposit_refund_authorization(owner_id,first_id)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'can_cancel' IS DISTINCT FROM 'false'
    OR public.get_lease_deposit_refund_dispatch(renter_id,'tenant',statement_id)->>'state' IS DISTINCT FROM 'review'
  THEN RAISE EXCEPTION 'Legacy started-blocked dispatch lost its cancellation fence'; END IF;
  checks := checks+1;

  RESET ROLE;
  UPDATE auth.users SET phone='254712333202' WHERE id=renter_id;
  SET LOCAL ROLE service_role;
  snapshot := public.get_admin_lease_deposit_refund_case(admin_id,first_id);
  revision := snapshot#>>'{case,revision}';
  IF snapshot->>'dispatch_recheck_available' IS DISTINCT FROM 'true'
    OR snapshot->>'dispatch_release_available' IS DISTINCT FROM 'false'
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'status' IS DISTINCT FROM 'review'
    OR public.authorize_lease_deposit_refund(owner_id,statement_id,token)->>'outcome' IS DISTINCT FROM 'changed'
    OR public.cancel_lease_deposit_refund_authorization(owner_id,first_id)->>'outcome' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'A changed recipient released an unresolved refund'; END IF;
  checks := checks+1;

  BEGIN
    PERFORM public.request_admin_lease_deposit_refund_recheck(owner_id,first_id,statement_id,revision);
    RAISE EXCEPTION 'Landlord requested an admin recheck';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF public.request_admin_lease_deposit_refund_recheck(admin_id,first_id,gen_random_uuid(),revision)->>'outcome'
    IS DISTINCT FROM 'unavailable'
    OR public.request_admin_lease_deposit_refund_recheck(admin_id,first_id,statement_id,repeat('a',32))->>'outcome'
      IS DISTINCT FROM 'conflict'
    OR public.record_admin_lease_deposit_refund_case_action(admin_id,first_id,statement_id,revision,
      close_id,'close_confirmed_non_send',close_note)->>'outcome' IS DISTINCT FROM 'conflict'
  THEN RAISE EXCEPTION 'Unauthenticated or unproven recovery changed the case'; END IF;
  checks := checks+1;

  result := public.request_admin_lease_deposit_refund_recheck(admin_id,first_id,statement_id,revision);
  IF result->>'outcome' IS DISTINCT FROM 'queued'
    OR public.request_admin_lease_deposit_refund_recheck(admin_id,first_id,statement_id,revision)->>'outcome'
      IS DISTINCT FROM 'duplicate'
    OR public.claim_lease_deposit_refund_dispatch(merchant_id,gen_random_uuid())->'jobs' <> '[]'::jsonb
  THEN RAISE EXCEPTION 'Read-only recovery was not bound to the matching credential'; END IF;
  result := public.claim_lease_deposit_refund_dispatch(merchant_id,key_id);
  claim_id := (result#>>'{jobs,0,claim_token}')::uuid;
  IF result#>>'{jobs,0,kind}' IS DISTINCT FROM 'recheck'
    OR result#>>'{jobs,0,provider_id}' IS DISTINCT FROM approval_id::text
    OR public.begin_lease_deposit_refund_dispatch(merchant_id,key_id,first_id,claim_id)->>'outcome' IS DISTINCT FROM 'stale'
    OR public.claim_lease_deposit_refund_dispatch(merchant_id,key_id)->'jobs' <> '[]'::jsonb
  THEN RAISE EXCEPTION 'Historical approval recheck became a second transfer claim'; END IF;
  checks := checks+1;

  proof := jsonb_build_object('merchant_id',merchant_id,'approval_id',approval_id,'action','PAYOUT',
    'status','EXPIRED','amount',3500,'reference','DF-'||first_id::text,'executed_at',NULL,'result',NULL);
  IF public.record_lease_deposit_refund_non_send(merchant_id,key_id,first_id,claim_id,proof-'executed_at')->>'outcome'
    IS DISTINCT FROM 'invalid'
    OR public.record_lease_deposit_refund_non_send(merchant_id,key_id,first_id,claim_id,
      proof||jsonb_build_object('result',jsonb_build_object('transactionId',gen_random_uuid())))->>'outcome'
      IS DISTINCT FROM 'invalid'
    OR public.record_lease_deposit_refund_non_send(merchant_id,key_id,first_id,claim_id,
      proof||jsonb_build_object('approval_id',gen_random_uuid()))->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.record_lease_deposit_refund_non_send(merchant_id,key_id,first_id,gen_random_uuid(),proof)->>'outcome'
      IS DISTINCT FROM 'conflict'
    OR public.finish_lease_deposit_refund_recheck(merchant_id,key_id,first_id,claim_id)->>'outcome' IS DISTINCT FROM 'finished'
    OR public.finish_lease_deposit_refund_recheck(merchant_id,key_id,first_id,claim_id)->>'outcome' IS DISTINCT FROM 'duplicate'
  THEN RAISE EXCEPTION 'Ambiguous, mismatched, or stale provider evidence changed the hold'; END IF;
  snapshot := public.get_admin_lease_deposit_refund_case(admin_id,first_id);
  IF snapshot->>'dispatch_recovery' IS NOT NULL OR snapshot->>'dispatch_rechecked_at' IS NULL
    OR snapshot->>'dispatch_recheck_available' IS DISTINCT FROM 'true'
    OR public.cancel_lease_deposit_refund_authorization(owner_id,first_id)->>'outcome' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'An inconclusive recheck released or discarded the held case'; END IF;
  checks := checks+1;

  revision := snapshot#>>'{case,revision}';
  PERFORM public.request_admin_lease_deposit_refund_recheck(admin_id,first_id,statement_id,revision);
  claim_id := (public.claim_lease_deposit_refund_dispatch(merchant_id,key_id)#>>'{jobs,0,claim_token}')::uuid;
  IF public.record_lease_deposit_refund_non_send(merchant_id,key_id,first_id,claim_id,proof)->>'outcome'
    IS DISTINCT FROM 'recorded'
    OR public.record_lease_deposit_refund_non_send(merchant_id,key_id,first_id,claim_id,proof)->>'outcome'
      IS DISTINCT FROM 'duplicate'
    OR public.record_lease_deposit_refund_non_send(merchant_id,key_id,first_id,claim_id,
      proof||jsonb_build_object('status','REJECTED'))->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.record_admin_lease_deposit_refund_case_action(admin_id,first_id,statement_id,revision,
      close_id,'close_confirmed_non_send',close_note)->>'outcome' IS DISTINCT FROM 'conflict'
  THEN RAISE EXCEPTION 'Provider proof was not immutable, or stale case approval could still release'; END IF;
  snapshot := public.get_admin_lease_deposit_refund_case(admin_id,first_id);
  revision := snapshot#>>'{case,revision}';
  IF snapshot->>'dispatch_recovery' IS DISTINCT FROM 'EXPIRED'
    OR snapshot->>'dispatch_release_available' IS DISTINCT FROM 'true'
    OR snapshot->>'dispatch_closed' IS DISTINCT FROM 'false'
    OR public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'closed_non_send' IS NOT NULL
  THEN RAISE EXCEPTION 'A verified provider refusal released the hold before supervision'; END IF;
  checks := checks+1;

  RESET ROLE;
  INSERT INTO public.lease_deposit_refund_checks(authorization_id,claim_token,claim_until)
  VALUES (first_id,gen_random_uuid(),clock_timestamp()+interval '5 minutes');
  SET LOCAL ROLE service_role;
  IF public.record_admin_lease_deposit_refund_case_action(admin_id,first_id,statement_id,revision,
    close_id,'close_confirmed_non_send',close_note)->>'outcome' IS DISTINCT FROM 'conflict'
  THEN RAISE EXCEPTION 'Admin released the case during an active independent wallet check'; END IF;
  RESET ROLE;
  UPDATE public.lease_deposit_refund_checks SET claim_token=NULL,claim_until=NULL,unresolved_observation='pending'
  WHERE authorization_id=first_id;
  SET LOCAL ROLE service_role;
  IF public.record_admin_lease_deposit_refund_case_action(admin_id,first_id,statement_id,revision,
    close_id,'close_confirmed_non_send',close_note)->>'outcome' IS DISTINCT FROM 'conflict'
  THEN RAISE EXCEPTION 'Admin released the case despite unresolved independent payment activity'; END IF;
  RESET ROLE;
  UPDATE public.lease_deposit_refund_checks SET unresolved_observation=NULL WHERE authorization_id=first_id;
  UPDATE auth.users SET phone='254712333201' WHERE id=renter_id;
  SET LOCAL ROLE service_role;
  checks := checks+1;

  result := public.record_admin_lease_deposit_refund_case_action(admin_id,first_id,statement_id,revision,
    close_id,'close_confirmed_non_send',close_note);
  IF result->>'outcome' IS DISTINCT FROM 'recorded'
    OR public.record_admin_lease_deposit_refund_case_action(admin_id,first_id,statement_id,revision,
      close_id,'close_confirmed_non_send',close_note)->>'outcome' IS DISTINCT FROM 'duplicate'
    OR public.get_admin_lease_deposit_refund_case(admin_id,first_id)->>'dispatch_closed' IS DISTINCT FROM 'true'
    OR public.get_admin_lease_deposit_refund_case(admin_id,first_id)#>>'{case,state}' IS DISTINCT FROM 'closed'
    OR public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'closed_non_send' IS DISTINCT FROM 'EXPIRED'
    OR public.cancel_lease_deposit_refund_authorization(owner_id,first_id)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.claim_lease_deposit_refund_dispatch(merchant_id,key_id)->'jobs' <> '[]'::jsonb
  THEN RAISE EXCEPTION 'Supervised closure did not securely retire just the original authorization: %',result; END IF;
  checks := checks+1;

  BEGIN
    RESET ROLE;
    -- Reproduce a row already cancelled by old code, then roll back this fixture.
    ALTER TABLE public.lease_deposit_refund_authorizations DISABLE TRIGGER guard_lease_deposit_refund_record;
    UPDATE public.lease_deposit_refund_authorizations SET expired_at=NULL,cancelled_at=clock_timestamp() WHERE id=first_id;
    ALTER TABLE public.lease_deposit_refund_authorizations ENABLE TRIGGER guard_lease_deposit_refund_record;
    SET LOCAL ROLE service_role;
    IF public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'status' IS DISTINCT FROM 'review'
      OR public.authorize_lease_deposit_refund(owner_id,statement_id,token)->>'outcome' IS DISTINCT FROM 'unavailable'
    THEN RAISE EXCEPTION 'Previously cancelled started dispatch permitted a replacement'; END IF;
    RAISE SQLSTATE 'P6766';
  EXCEPTION WHEN SQLSTATE 'P6766' THEN NULL;
  END;
  checks := checks+1;

  result := public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id);
  token := result->>'authorization_token';
  second_id := (public.authorize_lease_deposit_refund(owner_id,statement_id,token)->>'id')::uuid;
  IF second_id IS NULL OR second_id = first_id
    OR public.queue_lease_deposit_refund_dispatch(owner_id,second_id,token,merchant_id,key_id)->>'outcome' IS DISTINCT FROM 'queued'
  THEN RAISE EXCEPTION 'The landlord could not authorize a separate replacement'; END IF;

  claim_id := (public.claim_lease_deposit_refund_dispatch(merchant_id,key_id)#>>'{jobs,0,claim_token}')::uuid;
  proof := jsonb_build_object('source','gateway_rejection','merchant_id',merchant_id,'channel_id',gen_random_uuid(),
    'reference','DF-'||second_id::text,'amount',3500,'status',402,'code','INSUFFICIENT_SERVICE_BALANCE');
  IF public.record_lease_deposit_refund_non_send(merchant_id,key_id,second_id,claim_id,proof)->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.begin_lease_deposit_refund_dispatch(merchant_id,key_id,second_id,claim_id)->>'outcome' IS DISTINCT FROM 'sending'
    OR public.record_lease_deposit_refund_non_send(merchant_id,key_id,second_id,claim_id,
      proof||jsonb_build_object('status',503))->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.record_lease_deposit_refund_non_send(merchant_id,key_id,second_id,claim_id,proof)->>'outcome' IS DISTINCT FROM 'recorded'
  THEN RAISE EXCEPTION 'Direct refusal was not restricted to the exact original send lease and response'; END IF;
  snapshot := public.get_admin_lease_deposit_refund_case(admin_id,second_id);
  IF snapshot->>'dispatch_recovery' IS DISTINCT FROM 'GATEWAY_REJECTION'
    OR snapshot->>'dispatch_release_available' IS DISTINCT FROM 'true'
    OR snapshot->>'dispatch_closed' IS DISTINCT FROM 'false'
  THEN RAISE EXCEPTION 'Direct provider refusal was not presented as requiring supervised release'; END IF;
  checks := checks+1;

  result := public.apply_lease_deposit_refund_evidence(first_id,'qa-late-non-send-conflict',merchant_id,gen_random_uuid(),
    'DF-'||first_id::text,3500,'KES','254712333201','SUCCESS','XA'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),
    clock_timestamp(),'qa-late-non-send-wallet');
  snapshot := public.get_admin_lease_deposit_refund_case(admin_id,second_id);
  IF result->>'outcome' IS DISTINCT FROM 'review'
    OR snapshot->>'dispatch_release_available' IS DISTINCT FROM 'false'
    OR public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'closed_non_send' IS NOT NULL
    OR public.get_admin_lease_deposit_refund_case(admin_id,first_id)#>>'{case,state}' IS DISTINCT FROM 'reopened'
    OR public.record_admin_lease_deposit_refund_case_action(admin_id,second_id,statement_id,snapshot#>>'{case,revision}',
      gen_random_uuid(),'close_confirmed_non_send','The original payout had a reported refusal.')->>'outcome' IS DISTINCT FROM 'conflict'
  THEN RAISE EXCEPTION 'Late real evidence did not put both linked refund decisions back under review'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.leases WHERE id=fixture.lease_id AND deposit_status='held' AND deposit_refunded=0)
    OR EXISTS (SELECT 1 FROM public.payments WHERE payments.lease_id=fixture.lease_id)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements WHERE lease_deposit_refund_settlements.statement_id=fixture.statement_id)
  THEN RAISE EXCEPTION 'Non-send cases posted a refund, receipt, or balance change'; END IF;
  checks := checks+1;

  BEGIN
    UPDATE public.lease_deposit_refund_non_send_proofs SET outcome='REJECTED' WHERE authorization_id=first_id;
    RAISE EXCEPTION 'Provider proof could be overwritten';
  EXCEPTION WHEN check_violation THEN NULL; END;
  checks := checks+1;

  -- A recorded refusal plus any other case note must not retire the hold on its own.
  SET LOCAL ROLE service_role;
  snapshot := public.get_admin_lease_deposit_refund_case(admin_id,second_id);
  IF public.record_admin_lease_deposit_refund_case_action(admin_id,second_id,statement_id,snapshot#>>'{case,revision}',
    gen_random_uuid(),'follow_up','Chasing the provider for a written refusal.')->>'outcome' IS DISTINCT FROM 'recorded'
  THEN RAISE EXCEPTION 'A follow-up note could not be recorded on the refused send'; END IF;
  RESET ROLE;
  BEGIN
    UPDATE public.lease_deposit_refund_authorizations SET expired_at=clock_timestamp() WHERE id=second_id;
    RAISE EXCEPTION 'A follow-up note released the hold without a supervised closure';
  EXCEPTION WHEN check_violation THEN NULL; END;
  checks := checks+2;
  RAISE EXCEPTION 'LEASE_DEPOSIT_REFUND_NON_SEND_RECOVERY_RESULT pass=% fail=0',checks;
END;
$test$;
