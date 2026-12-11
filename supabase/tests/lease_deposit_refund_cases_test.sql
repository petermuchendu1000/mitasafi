DO $test$
<<fixture>>
DECLARE
  operator_id uuid := gen_random_uuid();
  other_operator uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  statement_id uuid;
  authorization_id uuid;
  claim_id uuid;
  request_id uuid := gen_random_uuid();
  follow_up_id uuid := gen_random_uuid();
  pending_close_id uuid := gen_random_uuid();
  dispatch_close_id uuid := gen_random_uuid();
  review_close_id uuid := gen_random_uuid();
  wrong_statement uuid := gen_random_uuid();
  ending date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date - 6;
  result jsonb;
  snapshot jsonb;
  revision text;
  reopened_revision text;
  receipt_code text := 'XA' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  note_text text := 'Provider handoff recorded under case PP-CASE-42.';
BEGIN
  IF has_table_privilege('authenticated','public.lease_deposit_refund_case_actions','SELECT')
    OR has_table_privilege('service_role','public.lease_deposit_refund_case_actions','INSERT')
    OR has_function_privilege('anon','public.get_admin_lease_deposit_refund_cases(uuid,uuid,text,integer)','EXECUTE')
    OR has_function_privilege('authenticated','public.get_admin_lease_deposit_refund_case(uuid,uuid,integer)','EXECUTE')
    OR has_function_privilege('authenticated','public.record_admin_lease_deposit_refund_case_action(uuid,uuid,uuid,text,uuid,text,text,uuid)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.record_admin_lease_deposit_refund_case_action(uuid,uuid,uuid,text,uuid,text,text,uuid)','EXECUTE')
  THEN RAISE EXCEPTION 'Refund case permissions are not service scoped'; END IF;

  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text,ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email) VALUES (operator_id,'refund-case-admin@test.invalid'),
    (other_operator,'refund-case-second-admin@test.invalid'),
    (owner_id,'refund-case-owner@test.invalid'),(renter_id,'refund-case-tenant@test.invalid');
  UPDATE auth.users SET phone='254712543278',phone_confirmed_at=statement_timestamp()-interval '1 day' WHERE id=renter_id;
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users
    WHERE id IN (operator_id,other_operator,owner_id,renter_id);
  PERFORM public.grant_admin_role(operator_id,'Refund case fixture');
  PERFORM public.grant_admin_role(other_operator,'Refund case fixture');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true);
  INSERT INTO public.tenants(id,created_by,user_id,full_name,phone)
    VALUES (tenant_id,owner_id,renter_id,'Refund case tenant','+12025550147');
  INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency)
    VALUES (lease_id,owner_id,'Refund case unit','1br',1000,'KES');
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,deposit_amount,deposit_status)
    VALUES (lease_id,lease_id,tenant_id,owner_id,ending-180,ending,1000,'expired',3500,'held');

  SET LOCAL ROLE service_role;
  PERFORM public.review_lease_deposit_refund_source(operator_id,owner_id,merchant_id,'verify',NULL,'CASE-SOURCE-42');
  result := public.publish_lease_move_out_settlement(owner_id,lease_id,3500,'[]',
    public.get_lease_move_out_settlements(owner_id,'landlord',lease_id)#>>'{rows,0,draft_scope}');
  statement_id := (result->>'id')::uuid;
  PERFORM public.decide_lease_move_out_settlement(renter_id,statement_id,'accept');
  PERFORM public.confirm_lease_deposit_refund_recipient(renter_id,statement_id,
    public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'recipient_token');
  authorization_id := (public.authorize_lease_deposit_refund(owner_id,statement_id,
    public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token')->>'id')::uuid;
  IF authorization_id IS NULL THEN RAISE EXCEPTION 'Refund case fixture authorization unavailable'; END IF;

  BEGIN
    PERFORM public.get_admin_lease_deposit_refund_cases(renter_id);
    RAISE EXCEPTION 'Renter read the refund case list';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.get_admin_lease_deposit_refund_case(owner_id,authorization_id);
    RAISE EXCEPTION 'Landlord read a refund case';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.record_admin_lease_deposit_refund_case_action(owner_id,authorization_id,statement_id,
      repeat('a',32),request_id,'follow_up',note_text);
    RAISE EXCEPTION 'Landlord wrote an admin refund case';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF public.get_admin_lease_deposit_refund_case(operator_id,authorization_id) IS NOT NULL
  THEN RAISE EXCEPTION 'An unflagged authorization appeared as a case'; END IF;

  claim_id := (public.claim_lease_deposit_refund_checks(merchant_id)#>>'{checks,0,claim_token}')::uuid;
  IF public.finish_lease_deposit_refund_check(merchant_id,authorization_id,claim_id,'review')->>'outcome'
    IS DISTINCT FROM 'finished' THEN RAISE EXCEPTION 'Could not flag the fixture'; END IF;
  snapshot := public.get_admin_lease_deposit_refund_case(operator_id,authorization_id);
  revision := snapshot#>>'{case,revision}';
  IF snapshot#>>'{case,state}' IS DISTINCT FROM 'open'
    OR snapshot#>>'{case,monitoring_review}' IS DISTINCT FROM 'true'
    OR public.get_admin_lease_deposit_refund_cases(operator_id,wrong_statement)->>'count' IS DISTINCT FROM '0'
    OR public.get_admin_lease_deposit_refund_cases(operator_id,statement_id,'open')->>'count' IS DISTINCT FROM '1'
    OR public.get_admin_lease_deposit_refund_cases(operator_id,statement_id,'closed')->>'count' IS DISTINCT FROM '0'
    OR public.record_admin_lease_deposit_refund_case_action(operator_id,authorization_id,wrong_statement,
      revision,request_id,'follow_up',note_text)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.record_admin_lease_deposit_refund_case_action(operator_id,authorization_id,statement_id,
      revision,request_id,'follow_up','Fixture pp_live_' || 'secret')->>'outcome' IS DISTINCT FROM 'invalid'
  THEN RAISE EXCEPTION 'Refund case list leaked, omitted, or accepted an invalid target'; END IF;

  result := public.record_admin_lease_deposit_refund_case_action(operator_id,authorization_id,statement_id,
    revision,follow_up_id,'follow_up','Awaiting a provider reply.');
  IF result->>'outcome' IS DISTINCT FROM 'recorded'
    OR public.get_admin_lease_deposit_refund_case(operator_id,authorization_id)#>>'{case,state}' IS DISTINCT FROM 'follow_up'
  THEN RAISE EXCEPTION 'Could not record follow-up: %',result->>'outcome'; END IF;
  IF public.record_admin_lease_deposit_refund_case_action(operator_id,authorization_id,statement_id,
    revision,request_id,'close_provider_handoff',note_text)->>'outcome' IS DISTINCT FROM 'conflict'
  THEN RAISE EXCEPTION 'A stale action overwrote a more recent follow-up'; END IF;
  result := public.record_admin_lease_deposit_refund_case_action(operator_id,authorization_id,statement_id,
    revision,request_id,'close_provider_handoff',note_text,follow_up_id);
  IF result->>'outcome' IS DISTINCT FROM 'recorded'
    OR public.record_admin_lease_deposit_refund_case_action(operator_id,authorization_id,statement_id,
      revision,request_id,'close_provider_handoff',note_text,follow_up_id)->>'outcome' IS DISTINCT FROM 'duplicate'
    OR public.record_admin_lease_deposit_refund_case_action(other_operator,authorization_id,statement_id,
      revision,request_id,'close_provider_handoff',note_text,follow_up_id)->>'outcome' IS DISTINCT FROM 'conflict'
  THEN RAISE EXCEPTION 'Case close or replay isolation failed: %',result->>'outcome'; END IF;

  snapshot := public.get_admin_lease_deposit_refund_case(operator_id,authorization_id);
  IF snapshot#>>'{case,state}' IS DISTINCT FROM 'closed'
    OR snapshot#>>'{rows,0,actor_id}' IS DISTINCT FROM operator_id::text
    OR snapshot#>>'{rows,0,note}' IS DISTINCT FROM note_text
    OR snapshot#>>'{rows,0,recorded_at}' IS NULL
    OR snapshot->>'count' IS DISTINCT FROM '2'
    OR public.get_admin_lease_deposit_refund_case(operator_id,authorization_id,1)#>>'{rows,0,id}' IS DISTINCT FROM follow_up_id::text
    OR public.get_admin_lease_deposit_refund_cases(operator_id,statement_id,'closed')->>'count' IS DISTINCT FROM '1'
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'can_cancel' IS DISTINCT FROM 'false'
  THEN RAISE EXCEPTION 'Closing the case changed payment authority or lost the audit record'; END IF;

  RESET ROLE;
  UPDATE public.lease_deposit_refund_checks SET next_check_at=clock_timestamp()-interval '1 second'
    WHERE lease_deposit_refund_checks.authorization_id=fixture.authorization_id;
  SET LOCAL ROLE service_role;
  claim_id := (public.claim_lease_deposit_refund_checks(merchant_id)#>>'{checks,0,claim_token}')::uuid;
  PERFORM public.finish_lease_deposit_refund_check(merchant_id,authorization_id,claim_id,'review');
  IF public.get_admin_lease_deposit_refund_case(operator_id,authorization_id)#>>'{case,state}' IS DISTINCT FROM 'closed'
  THEN RAISE EXCEPTION 'The same sticky monitoring flag reopened a completed case'; END IF;

  RESET ROLE;
  UPDATE auth.users SET phone='254712543279' WHERE id=renter_id;
  INSERT INTO public.lease_deposit_refund_dispatches(
    authorization_id,merchant_id,provider_key_id,state,approval_id,started_at
  ) VALUES (
    authorization_id,merchant_id,gen_random_uuid(),'pending_approval',gen_random_uuid(),
    statement_timestamp()-interval '2 minutes'
  );
  SET LOCAL ROLE service_role;
  snapshot := public.get_admin_lease_deposit_refund_case(operator_id,authorization_id);
  IF snapshot#>>'{case,state}' IS DISTINCT FROM 'reopened'
    OR public.record_admin_lease_deposit_refund_case_action(operator_id,authorization_id,statement_id,
      snapshot#>>'{case,revision}',pending_close_id,'close_internal_review','Approval impact reviewed with the payment team.',request_id)
      ->>'outcome' IS DISTINCT FROM 'recorded'
  THEN RAISE EXCEPTION 'A pending approval for a changed destination did not reopen the admin case'; END IF;

  RESET ROLE;
  UPDATE auth.users SET phone='254712543278' WHERE id=renter_id;
  UPDATE public.lease_deposit_refund_dispatches
    SET state='sending',claim_token=gen_random_uuid(),claim_until=statement_timestamp()-interval '1 minute'
    WHERE lease_deposit_refund_dispatches.authorization_id=fixture.authorization_id;
  SET LOCAL ROLE service_role;
  snapshot := public.get_admin_lease_deposit_refund_case(operator_id,authorization_id);
  reopened_revision := snapshot#>>'{case,revision}';
  IF snapshot#>>'{case,state}' IS DISTINCT FROM 'reopened' OR snapshot#>>'{case,dispatch_review_at}' IS NULL
    OR reopened_revision IS NOT DISTINCT FROM revision
    OR public.record_admin_lease_deposit_refund_case_action(operator_id,authorization_id,statement_id,
      reopened_revision,dispatch_close_id,'close_internal_review','Dispatch reviewed with the payment team.',pending_close_id)
      ->>'outcome' IS DISTINCT FROM 'recorded'
  THEN RAISE EXCEPTION 'An expired dispatch claim did not reopen the admin case'; END IF;

  RESET ROLE;
  UPDATE public.lease_deposit_refund_dispatches SET state='review',finished_at=clock_timestamp(),
    claim_token=NULL,claim_until=NULL WHERE lease_deposit_refund_dispatches.authorization_id=fixture.authorization_id;
  SET LOCAL ROLE service_role;
  snapshot := public.get_admin_lease_deposit_refund_case(operator_id,authorization_id);
  IF snapshot#>>'{case,state}' IS DISTINCT FROM 'reopened'
    OR public.record_admin_lease_deposit_refund_case_action(operator_id,authorization_id,statement_id,
      snapshot#>>'{case,revision}',review_close_id,'close_internal_review','Provider response reviewed with payment team.',dispatch_close_id)
      ->>'outcome' IS DISTINCT FROM 'recorded'
  THEN RAISE EXCEPTION 'A material dispatch review did not reopen the admin case'; END IF;

  result := public.apply_lease_deposit_refund_evidence(authorization_id,'qa-case-exception',merchant_id,gen_random_uuid(),
    'DF-'||authorization_id::text,3500,'KES','254712543279','SUCCESS',receipt_code,clock_timestamp(),'qa-case-wallet');
  snapshot := public.get_admin_lease_deposit_refund_case(operator_id,authorization_id);
  IF result->>'outcome' IS DISTINCT FROM 'review'
    OR snapshot#>>'{case,state}' IS DISTINCT FROM 'reopened'
    OR snapshot#>>'{case,evidence_count}' IS DISTINCT FROM '1'
    OR snapshot::text ~ '(254712543279|qa-case-wallet|CASE-SOURCE-42|recipient_mac)'
  THEN RAISE EXCEPTION 'New contradictory evidence did not reopen the case privately: %',result->>'outcome'; END IF;

  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.payments WHERE payments.lease_id=fixture.lease_id)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements WHERE lease_deposit_refund_settlements.statement_id=fixture.statement_id)
    OR NOT EXISTS (SELECT 1 FROM public.leases WHERE id=fixture.lease_id AND deposit_status='held' AND deposit_amount=3500)
    OR NOT EXISTS (SELECT 1 FROM public.lease_deposit_refund_dispatches
      WHERE lease_deposit_refund_dispatches.authorization_id=fixture.authorization_id AND state='review')
  THEN RAISE EXCEPTION 'An admin case decision altered financial data or dispatched a payout'; END IF;
  BEGIN
    UPDATE public.lease_deposit_refund_case_actions SET note='Changed after the decision' WHERE id=request_id;
    RAISE EXCEPTION 'Admin refund case history is mutable';
  EXCEPTION WHEN check_violation THEN NULL; END;
  RAISE EXCEPTION 'LEASE_DEPOSIT_REFUND_CASES_RESULT pass=9 fail=0';
END;
$test$;
