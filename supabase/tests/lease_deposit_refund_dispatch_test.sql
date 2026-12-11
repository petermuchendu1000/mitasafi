DO $test$
<<fixture>>
DECLARE
  admin_id uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  key_id uuid := gen_random_uuid();
  approval_id uuid := gen_random_uuid();
  transaction_id uuid := gen_random_uuid();
  ending date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date-5;
  statement_id uuid;
  permit_id uuid;
  previous_claim_id uuid;
  claim_id uuid;
  monitor_claim_id uuid;
  permit_token text;
  payout_reference text;
  result jsonb;
  sections int := 0;
BEGIN
  IF has_function_privilege('authenticated','public.queue_lease_deposit_refund_dispatch(uuid,uuid,text,uuid,uuid)','EXECUTE')
    OR has_function_privilege('authenticated','public.get_lease_deposit_refund_dispatch(uuid,text,uuid)','EXECUTE')
    OR has_function_privilege('anon','public.claim_lease_deposit_refund_dispatch(uuid,uuid,integer)','EXECUTE')
    OR has_function_privilege('authenticated','public.begin_lease_deposit_refund_dispatch(uuid,uuid,uuid,uuid)','EXECUTE')
    OR has_function_privilege('authenticated','public.finish_lease_deposit_refund_dispatch(uuid,uuid,uuid,uuid,text,uuid)','EXECUTE')
    OR has_table_privilege('service_role','public.lease_deposit_refund_dispatches','SELECT,INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'Refund dispatch permissions are too broad'; END IF;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text,ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email) VALUES (admin_id,'dispatch-admin@test.invalid'),(owner_id,'dispatch-owner@test.invalid'),
    (renter_id,'dispatch-renter@test.invalid'),(stranger,'dispatch-stranger@test.invalid');
  UPDATE auth.users SET phone='254712333276',phone_confirmed_at=statement_timestamp()-interval '1 day' WHERE id=renter_id;
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (admin_id,owner_id,renter_id,stranger);
  PERFORM public.grant_admin_role(admin_id,'Refund dispatch test fixture');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true),(stranger,'landlord',true);
  INSERT INTO public.tenants(id,created_by,user_id,full_name,phone) VALUES (tenant_id,owner_id,renter_id,'Refund dispatch renter','+12025550143');
  INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency) VALUES (lease_id,owner_id,'Refund dispatch unit','1br',1000,'KES');
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,deposit_amount,deposit_status,deposit_refunded)
  VALUES (lease_id,lease_id,tenant_id,owner_id,ending-180,ending,1000,'expired',3500,'held',0);

  SET LOCAL ROLE service_role;
  PERFORM public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'verify',NULL,'DISPATCH-PROOF-1');
  result := public.publish_lease_move_out_settlement(owner_id,lease_id,3500,'[]',
    public.get_lease_move_out_settlements(owner_id,'landlord',lease_id)#>>'{rows,0,draft_scope}');
  statement_id := (result->>'id')::uuid;
  PERFORM public.decide_lease_move_out_settlement(renter_id,statement_id,'accept');
  PERFORM public.confirm_lease_deposit_refund_recipient(renter_id,statement_id,
    public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'recipient_token');
  permit_token := public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token';
  result := public.authorize_lease_deposit_refund(owner_id,statement_id,permit_token);
  permit_id := (result->>'id')::uuid;
  payout_reference := 'DF-' || permit_id::text;
  IF result->>'outcome' IS DISTINCT FROM 'authorized'
    OR public.claim_lease_deposit_refund_dispatch(merchant_id,key_id)->'jobs' <> '[]'::jsonb
    OR public.get_lease_deposit_refund_dispatch(owner_id,'landlord',statement_id)
      IS DISTINCT FROM jsonb_build_object('state',NULL,'requested_at',NULL,'merchant_id',merchant_id)
    OR public.get_lease_deposit_refund_dispatch(renter_id,'tenant',statement_id) IS NOT NULL
    OR public.get_lease_deposit_refund_dispatch(stranger,'landlord',statement_id) IS NOT NULL
    OR public.queue_lease_deposit_refund_dispatch(stranger,permit_id,permit_token,merchant_id,key_id)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.queue_lease_deposit_refund_dispatch(owner_id,permit_id,'stale',merchant_id,key_id)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.queue_lease_deposit_refund_dispatch(owner_id,permit_id,permit_token,gen_random_uuid(),key_id)->>'outcome' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'An authorization alone, stale scope or another actor could request dispatch'; END IF;
  sections := sections+1;

  IF public.queue_lease_deposit_refund_dispatch(owner_id,permit_id,permit_token,merchant_id,key_id)->>'outcome' IS DISTINCT FROM 'queued'
    OR public.queue_lease_deposit_refund_dispatch(owner_id,permit_id,permit_token,merchant_id,key_id)->>'outcome' IS DISTINCT FROM 'duplicate'
    OR public.queue_lease_deposit_refund_dispatch(owner_id,permit_id,permit_token,merchant_id,gen_random_uuid())->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.claim_lease_deposit_refund_dispatch(merchant_id,gen_random_uuid())->'jobs' <> '[]'::jsonb
  THEN RAISE EXCEPTION 'Queued request did not preserve explicit approval and exact provider key binding'; END IF;
  RESET ROLE;
  BEGIN
    UPDATE public.lease_deposit_refund_dispatches SET provider_key_id=gen_random_uuid() WHERE authorization_id=permit_id;
    RAISE EXCEPTION 'Dispatch credential identity could be changed after approval';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  SET LOCAL ROLE service_role;
  result := public.claim_lease_deposit_refund_dispatch(merchant_id,key_id);
  previous_claim_id := (result#>>'{jobs,0,claim_token}')::uuid;
  IF result#>>'{jobs,0,kind}' IS DISTINCT FROM 'dispatch' OR result#>>'{jobs,0,reference}' IS DISTINCT FROM payout_reference
    OR previous_claim_id IS NULL OR (result#>'{jobs,0}') ? 'phone'
    OR public.claim_lease_deposit_refund_dispatch(merchant_id,key_id)->'jobs' <> '[]'::jsonb
  THEN RAISE EXCEPTION 'Preflight job could double lease or exposed contact information'; END IF;
  BEGIN
    IF public.cancel_lease_deposit_refund_authorization(owner_id,permit_id)->>'outcome' IS DISTINCT FROM 'cancelled'
      OR public.begin_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,previous_claim_id)->>'outcome' IS DISTINCT FROM 'blocked'
      OR public.claim_lease_deposit_refund_dispatch(merchant_id,key_id)->'jobs' <> '[]'::jsonb
    THEN RAISE EXCEPTION 'The owner could not cancel safely during read-only preflight'; END IF;
    RAISE SQLSTATE 'P6606';
  EXCEPTION WHEN SQLSTATE 'P6606' THEN NULL;
  END;
  sections := sections+1;

  result := public.claim_lease_deposit_refund_checks(merchant_id);
  monitor_claim_id := (result#>>'{checks,0,claim_token}')::uuid;
  IF public.begin_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,previous_claim_id)->>'outcome' IS DISTINCT FROM 'deferred'
    OR public.cancel_lease_deposit_refund_authorization(owner_id,permit_id)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.finish_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,previous_claim_id,'deferred')->>'state' IS DISTINCT FROM 'queued'
    OR public.finish_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,previous_claim_id,'deferred')->>'outcome' IS DISTINCT FROM 'duplicate'
    OR public.claim_lease_deposit_refund_dispatch(merchant_id,key_id)->'jobs' <> '[]'::jsonb
    OR public.finish_lease_deposit_refund_check(merchant_id,permit_id,monitor_claim_id,'not_found')->>'outcome' IS DISTINCT FROM 'finished'
  THEN RAISE EXCEPTION 'Concurrent reconciliation and dispatch did not defer safely'; END IF;
  RESET ROLE;
  UPDATE public.lease_deposit_refund_dispatches SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE authorization_id=permit_id;
  SET LOCAL ROLE service_role;
  result := public.claim_lease_deposit_refund_dispatch(merchant_id,key_id);
  previous_claim_id := (result#>>'{jobs,0,claim_token}')::uuid;
  RESET ROLE;
  UPDATE public.lease_deposit_refund_dispatches SET claim_until=clock_timestamp()-interval '1 second' WHERE authorization_id=permit_id;
  SET LOCAL ROLE service_role;
  result := public.claim_lease_deposit_refund_dispatch(merchant_id,key_id);
  claim_id := (result#>>'{jobs,0,claim_token}')::uuid;
  IF claim_id IS NULL OR claim_id = previous_claim_id
    OR public.begin_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,previous_claim_id)->>'outcome' IS DISTINCT FROM 'stale'
    OR public.begin_lease_deposit_refund_dispatch(merchant_id,gen_random_uuid(),permit_id,claim_id)->>'outcome' IS DISTINCT FROM 'stale'
  THEN RAISE EXCEPTION 'Expired preflight lease was transferable to a stale or different worker'; END IF;
  sections := sections+1;

  RESET ROLE;
  BEGIN
    UPDATE auth.users SET phone='254722333276' WHERE id=renter_id;
    SET LOCAL ROLE service_role;
    IF public.begin_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,claim_id)->>'outcome' IS DISTINCT FROM 'blocked'
    THEN RAISE EXCEPTION 'A changed verified payee could reach a send attempt'; END IF;
    RESET ROLE;
    RAISE SQLSTATE 'P6601';
  EXCEPTION WHEN SQLSTATE 'P6601' THEN NULL;
  END;
  SET LOCAL ROLE service_role;
  result := public.begin_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,claim_id);
  IF result->>'outcome' IS DISTINCT FROM 'sending' OR result->>'phone' IS DISTINCT FROM '+254712333276'
    OR result->>'reference' IS DISTINCT FROM payout_reference OR (result->>'amount')::numeric IS DISTINCT FROM 3500
    OR result->>'currency' IS DISTINCT FROM 'KES'
    OR public.begin_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,claim_id)->>'outcome' IS DISTINCT FROM 'stale'
    OR public.finish_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,claim_id,'deferred')->>'outcome' IS DISTINCT FROM 'invalid'
  THEN RAISE EXCEPTION 'Dispatch could begin twice, use the wrong instructions, or retry after beginning: %',result; END IF;
  sections := sections+1;

  RESET ROLE;
  BEGIN
    UPDATE public.lease_deposit_refund_dispatches SET claim_until=statement_timestamp()-interval '1 second' WHERE authorization_id=permit_id;
    SET LOCAL ROLE service_role;
    IF public.get_lease_deposit_refund_dispatch(owner_id,'landlord',statement_id)->>'state' IS DISTINCT FROM 'review'
      OR public.claim_lease_deposit_refund_dispatch(merchant_id,key_id)->'jobs' <> '[]'::jsonb
      OR public.finish_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,claim_id,'submitted',transaction_id)->>'outcome' IS DISTINCT FROM 'stale'
      OR public.cancel_lease_deposit_refund_authorization(owner_id,permit_id)->>'outcome' IS DISTINCT FROM 'unavailable'
    THEN RAISE EXCEPTION 'Lost dispatch could silently retry, authorize another send, or accept a late worker'; END IF;
    RESET ROLE;
    RAISE SQLSTATE 'P6602';
  EXCEPTION WHEN SQLSTATE 'P6602' THEN NULL;
  END;
  sections := sections+1;

  SET LOCAL ROLE service_role;
  result := public.finish_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,claim_id,'pending_approval',approval_id);
  IF result->>'state' IS DISTINCT FROM 'pending_approval'
  THEN RAISE EXCEPTION 'Verified provider approval failed to save: %',result; END IF;
  IF public.finish_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,claim_id,'pending_approval',approval_id)->>'outcome' IS DISTINCT FROM 'duplicate'
  THEN RAISE EXCEPTION 'Provider approval receipt did not replay'; END IF;
  result := public.get_lease_deposit_refund_dispatch(owner_id,'landlord',statement_id);
  IF result->>'approval_id' IS DISTINCT FROM approval_id::text OR result->>'merchant_id' IS DISTINCT FROM merchant_id::text
  THEN RAISE EXCEPTION 'Owner provider approval details unavailable at state %',result->>'state'; END IF;
  result := public.get_lease_deposit_refund_dispatch(renter_id,'tenant',statement_id);
  IF result->>'state' IS DISTINCT FROM 'pending_approval' OR result->>'merchant_id' IS NOT NULL OR result ? 'approval_id'
  THEN RAISE EXCEPTION 'Tenant approval state did not keep merchant and approval details private'; END IF;
  IF public.get_lease_deposit_refund_evidence(owner_id,'landlord',statement_id) IS NOT NULL
    OR public.cancel_lease_deposit_refund_authorization(owner_id,permit_id)->>'outcome' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'Provider approval bypassed evidence or cancellation gates'; END IF;
  RESET ROLE;
  BEGIN
    UPDATE auth.users SET phone='254722333276' WHERE id=renter_id;
    SET LOCAL ROLE service_role;
    result := public.get_lease_deposit_refund_dispatch(owner_id,'landlord',statement_id);
    IF result->>'state' IS DISTINCT FROM 'review' OR result ? 'approval_id'
    THEN RAISE EXCEPTION 'A consent change left a stale link to provider approval: %',result; END IF;
    RESET ROLE;
    RAISE SQLSTATE 'P6605';
  EXCEPTION WHEN SQLSTATE 'P6605' THEN NULL;
  END;
  UPDATE public.lease_deposit_refund_dispatches SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE authorization_id=permit_id;
  SET LOCAL ROLE service_role;
  result := public.claim_lease_deposit_refund_dispatch(merchant_id,key_id);
  claim_id := (result#>>'{jobs,0,claim_token}')::uuid;
  IF result#>>'{jobs,0,kind}' IS DISTINCT FROM 'approval' OR result#>>'{jobs,0,provider_id}' IS DISTINCT FROM approval_id::text
    OR (result#>'{jobs,0}') ? 'phone'
    OR public.finish_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,claim_id,'pending_approval',gen_random_uuid())->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.begin_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,claim_id)->>'outcome' IS DISTINCT FROM 'stale'
  THEN RAISE EXCEPTION 'Approval poll leaked a phone or enabled a second payout'; END IF;
  sections := sections+1;

  BEGIN
    BEGIN
      IF public.finish_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,claim_id,'blocked')->>'state' IS DISTINCT FROM 'blocked'
        OR public.cancel_lease_deposit_refund_authorization(owner_id,permit_id)->>'outcome' IS DISTINCT FROM 'unavailable'
        OR public.authorize_lease_deposit_refund(owner_id,statement_id,permit_token)->>'id' IS DISTINCT FROM permit_id::text
      THEN RAISE EXCEPTION 'A transport-only blocked outcome released the original permit'; END IF;
      RAISE SQLSTATE 'P6607';
    EXCEPTION WHEN SQLSTATE 'P6607' THEN NULL;
    END;
    IF public.record_lease_deposit_refund_non_send(merchant_id,key_id,permit_id,claim_id,jsonb_build_object(
      'merchant_id',merchant_id,'approval_id',approval_id,'reference',payout_reference,'amount',3500,
      'action','PAYOUT','status','REJECTED','executed_at',NULL,'result',NULL))->>'outcome' IS DISTINCT FROM 'recorded'
    THEN RAISE EXCEPTION 'Exact rejection of known approval was not preserved'; END IF;
    result := public.get_admin_lease_deposit_refund_case(admin_id,permit_id);
    IF public.record_admin_lease_deposit_refund_case_action(admin_id,permit_id,statement_id,result#>>'{case,revision}',
      gen_random_uuid(),'close_confirmed_non_send','The provider rejected the exact approval before sending.')->>'outcome'
      IS DISTINCT FROM 'recorded'
      OR public.authorize_lease_deposit_refund(owner_id,statement_id,permit_token)->>'outcome' IS DISTINCT FROM 'changed'
    THEN RAISE EXCEPTION 'Confirmed rejection did not require a new explicit permit'; END IF;
    result := public.authorize_lease_deposit_refund(owner_id,statement_id,
      public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token');
    IF result->>'outcome' IS DISTINCT FROM 'authorized' OR result->>'id' IS NOT DISTINCT FROM permit_id::text
      OR public.claim_lease_deposit_refund_dispatch(merchant_id,key_id)->'jobs' <> '[]'::jsonb
    THEN RAISE EXCEPTION 'A fresh permit reused the closed dispatch or attempted an automatic resend'; END IF;
    RAISE SQLSTATE 'P6603';
  EXCEPTION WHEN SQLSTATE 'P6603' THEN NULL;
  END;
  RESET ROLE;
  BEGIN
    UPDATE public.lease_deposit_refund_checks SET unresolved_observation='pending' WHERE authorization_id=permit_id;
    SET LOCAL ROLE service_role;
    IF public.finish_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,claim_id,'blocked')->>'state' IS DISTINCT FROM 'review'
      OR public.cancel_lease_deposit_refund_authorization(owner_id,permit_id)->>'outcome' IS DISTINCT FROM 'unavailable'
    THEN RAISE EXCEPTION 'A reported approval rejection overrode observed payment activity'; END IF;
    RESET ROLE;
    RAISE SQLSTATE 'P6604';
  EXCEPTION WHEN SQLSTATE 'P6604' THEN NULL;
  END;
  sections := sections+1;

  SET LOCAL ROLE service_role;
  result := public.finish_lease_deposit_refund_dispatch(merchant_id,key_id,permit_id,claim_id,'submitted',transaction_id);
  IF result->>'state' IS DISTINCT FROM 'submitted'
  THEN RAISE EXCEPTION 'Verified provider submission failed to save: %',result; END IF;
  IF public.claim_lease_deposit_refund_dispatch(merchant_id,key_id)->'jobs' <> '[]'::jsonb
    OR public.get_lease_deposit_refund_dispatch(renter_id,'tenant',statement_id)->>'state' IS DISTINCT FROM 'submitted'
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'status' IS DISTINCT FROM 'authorized'
    OR public.get_lease_deposit_refund_evidence(owner_id,'landlord',statement_id) IS NOT NULL
  THEN RAISE EXCEPTION 'Provider transport acceptance was treated as settlement'; END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.payments WHERE payments.lease_id=fixture.lease_id)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_dispatches AS dispatch WHERE to_jsonb(dispatch)::text LIKE '%254712333276%')
  THEN RAISE EXCEPTION 'Dispatch posted money or persisted an unmasked tenant phone'; END IF;
  SET LOCAL ROLE service_role;
  result := public.apply_lease_deposit_refund_evidence(permit_id,'dispatch-success',merchant_id,transaction_id,payout_reference,3500,'KES',
    '254712333276','SUCCESS','DISPATCH01',clock_timestamp(),'dispatch-evidence-entry');
  IF result->>'outcome' IS DISTINCT FROM 'confirmed'
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'status' IS DISTINCT FROM 'paid'
  THEN RAISE EXCEPTION 'Independent evidence could not reconcile a submitted payout: %',result; END IF;
  sections := sections+1;
  RAISE EXCEPTION 'LEASE_DEPOSIT_REFUND_DISPATCH_RESULT pass=% fail=0',sections;
END;
$test$;
