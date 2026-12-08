DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  other_renter uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  ended_lease uuid := gen_random_uuid();
  actual_past uuid := gen_random_uuid();
  open_lease uuid := gen_random_uuid();
  pending_lease uuid := gen_random_uuid();
  no_balance_lease uuid := gen_random_uuid();
  unlinked_lease uuid := gen_random_uuid();
  verified_lease uuid := gen_random_uuid();
  local_end date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date - 7;
  itemized jsonb := '[{"category":"repairs","description":"  Repair broken shelf  ","amount":175.25,"evidence_reference":" Inspection #42 "},
    {"category":"keys","description":"Replacement key","amount":9.95}]'::jsonb;
  first_version uuid;
  final_version uuid;
  verify_version uuid;
  index_number integer := 0;
  unit_id uuid;
  active_attempt uuid;
  provider_channel uuid := gen_random_uuid();
  provider_transaction uuid := gen_random_uuid();
  draft text;
  old_draft text;
  test_digest constant text := repeat('0',64);
  result jsonb;
  groups integer := 0;
BEGIN
  IF has_function_privilege('authenticated','public.get_lease_move_out_settlements(uuid,text,uuid,integer)','EXECUTE')
    OR has_function_privilege('anon','public.decide_lease_move_out_settlement(uuid,uuid,text,text)','EXECUTE')
    OR has_function_privilege('service_role','public.lease_move_out_scope(uuid)','EXECUTE')
    OR has_table_privilege('service_role','public.lease_move_out_statements','SELECT,INSERT,UPDATE,DELETE')
    OR NOT has_function_privilege('service_role','public.publish_lease_move_out_settlement(uuid,uuid,numeric,jsonb,text,text,uuid)','EXECUTE')
  THEN RAISE EXCEPTION 'Move-out statements have unsafe grants'; END IF;
  INSERT INTO auth.users(id,email) VALUES (owner_id,'move-out-owner@test.invalid'),(other_owner,'move-out-other-owner@test.invalid'),
    (renter_id,'move-out-renter@test.invalid'),(other_renter,'move-out-other-renter@test.invalid');
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (owner_id,other_owner,renter_id,other_renter);
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true),(other_owner,'landlord',true);
  INSERT INTO public.tenants(id,created_by,user_id,full_name,phone) VALUES (tenant_id,owner_id,renter_id,'Move-out renter','+12025550127');
  FOREACH unit_id IN ARRAY ARRAY[ended_lease,actual_past,open_lease,pending_lease,no_balance_lease,unlinked_lease,verified_lease] LOOP
    index_number := index_number + 1;
    INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency)
    VALUES (unit_id,owner_id,'Move-out ' || index_number,'1br',1000,CASE WHEN unit_id = actual_past THEN 'USD' ELSE 'KES' END);
  END LOOP;
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,deposit_amount,deposit_status,deposit_refunded)
  VALUES (ended_lease,ended_lease,tenant_id,owner_id,local_end-220,local_end,1000,'expired',1000.05,'held',0),
    (actual_past,actual_past,tenant_id,owner_id,local_end-220,local_end,1000,'expired',700,'partially_refunded',150),
    (open_lease,open_lease,tenant_id,owner_id,local_end-220,local_end,1000,'active',600,'held',0),
    (pending_lease,pending_lease,tenant_id,owner_id,local_end-220,local_end,1000,'expired',500,'pending',0),
    (no_balance_lease,no_balance_lease,tenant_id,owner_id,local_end-220,local_end,1000,'expired',500,'refunded',500),
    (unlinked_lease,unlinked_lease,tenant_id,owner_id,local_end-220,local_end,1000,'expired',500,'held',0),
    (verified_lease,verified_lease,tenant_id,owner_id,local_end-220,NULL,1000,'active',600,'pending',0);
  INSERT INTO public.payments(lease_id,amount,payment_type,payment_method,payment_date,status)
  VALUES (pending_lease,500,'deposit','bank',local_end,'pending');
  INSERT INTO public.landlord_palpluss_channels(landlord_id,channel_id,enabled,verified_at)
  VALUES (owner_id,provider_channel,true,statement_timestamp());
  groups := groups+1;

  SET LOCAL ROLE service_role;
  IF public.get_lease_move_out_settlements(renter_id,'tenant')->>'count' IS DISTINCT FROM '0'
    OR public.get_lease_move_out_settlements(other_owner,'landlord',ended_lease) IS NOT NULL
    OR public.get_lease_move_out_settlements(other_renter,'tenant',ended_lease) IS NOT NULL
    OR public.get_lease_move_out_settlements(owner_id,'landlord',open_lease)#>>'{rows,0,blocked_reason}' IS DISTINCT FROM 'lease_open'
    OR public.get_lease_move_out_settlements(owner_id,'landlord',pending_lease)#>>'{rows,0,blocked_reason}' IS DISTINCT FROM 'payment_review'
    OR public.get_lease_move_out_settlements(owner_id,'landlord',no_balance_lease)#>>'{rows,0,blocked_reason}' IS DISTINCT FROM 'no_held_balance'
    OR public.publish_lease_move_out_settlement(other_owner,ended_lease,1000.05,'[]',test_digest)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.publish_lease_move_out_settlement(owner_id,pending_lease,500,'[]',test_digest)->>'outcome' NOT IN ('unavailable','changed')
    OR public.publish_lease_move_out_settlement(owner_id,open_lease,600,'[]',test_digest)->>'outcome' NOT IN ('unavailable','changed')
  THEN RAISE EXCEPTION 'Read authorization, ending status, or pending deposit gate failed'; END IF;
  BEGIN
    PERFORM public.publish_lease_move_out_settlement(renter_id,ended_lease,1000.05,'[]',test_digest);
    RAISE EXCEPTION 'A renter could publish on the owner path';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF public.publish_lease_move_out_settlement(owner_id,ended_lease,1000.05,
      '[{"category":"repairs","description":"Broken shelf","amount":1000.06}]',test_digest)->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.publish_lease_move_out_settlement(owner_id,ended_lease,1000.05,
      '[{"category":"keys","description":"Key","amount":1.001}]',test_digest)->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.publish_lease_move_out_settlement(owner_id,ended_lease,1000.05,
      '[{"category":"keys","description":"Key","amount":1,"evidence_reference":"https://anything.invalid"}]',test_digest)->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.publish_lease_move_out_settlement(owner_id,ended_lease,1000,'[]',test_digest)->>'outcome' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'Overdraw, imprecise amount, external link, or stale draft was accepted'; END IF;
  old_draft := public.get_lease_move_out_settlements(owner_id,'landlord',ended_lease)#>>'{rows,0,draft_scope}';
  RESET ROLE;
  UPDATE public.tenants SET user_id = other_renter WHERE id = tenant_id;
  SET LOCAL ROLE service_role;
  IF public.publish_lease_move_out_settlement(owner_id,ended_lease,1000.05,'[]',old_draft)->>'outcome' IS DISTINCT FROM 'changed'
    OR public.get_lease_move_out_settlements(other_renter,'tenant',ended_lease)->>'count' IS DISTINCT FROM '0'
  THEN RAISE EXCEPTION 'A stale, same-balance draft could send private details to a replacement renter'; END IF;
  RESET ROLE;
  UPDATE public.tenants SET user_id = renter_id WHERE id = tenant_id;
  IF EXISTS (SELECT 1 FROM public.notifications WHERE entity_id = ended_lease AND metadata->>'event' = 'move_out_statement_shared')
  THEN RAISE EXCEPTION 'Scope drift sent a move-out notification'; END IF;
  SET LOCAL ROLE service_role;
  draft := public.get_lease_move_out_settlements(owner_id,'landlord',ended_lease)#>>'{rows,0,draft_scope}';
  IF draft IS DISTINCT FROM old_draft THEN RAISE EXCEPTION 'Identical authenticated scope did not preserve its digest'; END IF;
  groups := groups+1;

  result := public.publish_lease_move_out_settlement(owner_id,ended_lease,1000.05,itemized,draft,E'  Deposit notes\r\nInspect before handover.  ');
  first_version := (result->>'id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'proposed' OR first_version IS NULL THEN RAISE EXCEPTION 'Initial publish failed: %',result; END IF;
  result := public.get_lease_move_out_settlements(renter_id,'tenant',ended_lease);
  IF result#>>'{rows,0,latest,id}' IS DISTINCT FROM first_version::text
    OR result#>>'{rows,0,ended_on}' IS DISTINCT FROM local_end::text
    OR (result#>>'{rows,0,latest,return_amount}')::numeric IS DISTINCT FROM 814.85
    OR result#>>'{rows,0,latest,items,0,evidence_reference}' IS DISTINCT FROM 'Inspection #42'
    OR result#>>'{rows,0,latest,note}' IS DISTINCT FROM E'Deposit notes\nInspect before handover.'
    OR result#>>'{rows,0,draft_scope}' IS NOT NULL
  THEN RAISE EXCEPTION 'Tenant snapshot used incorrect amounts or display fields: %',result; END IF;
  IF public.publish_lease_move_out_settlement(owner_id,ended_lease,1000.05,itemized,draft,E'Deposit notes\nInspect before handover.')->>'id'
    IS DISTINCT FROM first_version::text
    OR public.publish_lease_move_out_settlement(owner_id,ended_lease,1000.05,'[]',draft)->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.decide_lease_move_out_settlement(owner_id,first_version,'accept')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.decide_lease_move_out_settlement(other_renter,first_version,'accept')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.decide_lease_move_out_settlement(renter_id,first_version,'request_changes',' ')->>'outcome' IS DISTINCT FROM 'invalid'
  THEN RAISE EXCEPTION 'Duplicate publish did not reuse exact version or authorization was bypassed'; END IF;
  RESET ROLE;
  UPDATE public.leases SET deposit_amount = 990.05 WHERE id = ended_lease;
  SET LOCAL ROLE service_role;
  IF public.decide_lease_move_out_settlement(renter_id,first_version,'accept')->>'outcome' IS DISTINCT FROM 'changed'
  THEN RAISE EXCEPTION 'Renter accepted outdated held balance'; END IF;
  result := public.decide_lease_move_out_settlement(renter_id,first_version,'request_changes','One amount needs checking.');
  IF result->>'outcome' IS DISTINCT FROM 'changes_requested' THEN RAISE EXCEPTION 'Renter could not request changes: %',result; END IF;
  draft := public.get_lease_move_out_settlements(owner_id,'landlord',ended_lease)#>>'{rows,0,draft_scope}';
  result := public.publish_lease_move_out_settlement(owner_id,ended_lease,990.05,'[]',draft,'Full return',gen_random_uuid());
  IF result->>'outcome' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'Wrong predecessor was allowed: %',result; END IF;
  result := public.publish_lease_move_out_settlement(owner_id,ended_lease,990.05,'[]',draft,'Full return',first_version);
  final_version := (result->>'id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'proposed' OR final_version = first_version THEN RAISE EXCEPTION 'Revision failed: %',result; END IF;
  IF public.decide_lease_move_out_settlement(renter_id,first_version,'accept')->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.publish_lease_move_out_settlement(owner_id,ended_lease,990.05,'[]',draft,'Full return',first_version)->>'outcome'
      IS DISTINCT FROM 'duplicate'
  THEN RAISE EXCEPTION 'Previous version mutated or idempotent retry failed'; END IF;
  result := public.decide_lease_move_out_settlement(renter_id,final_version,'accept');
  IF result->>'outcome' IS DISTINCT FROM 'agreed' THEN RAISE EXCEPTION 'Revised proposal could not be accepted: %',result; END IF;
  result := public.get_lease_move_out_settlements(owner_id,'landlord',ended_lease);
  IF result#>>'{history,0,status}' IS DISTINCT FROM 'agreed' OR result#>>'{history,1,status}' IS DISTINCT FROM 'superseded'
    OR result#>>'{history,1,request_reason}' IS DISTINCT FROM 'One amount needs checking.'
    OR (result#>>'{history,1,held}')::numeric IS DISTINCT FROM 1000.05
    OR (result#>>'{history,0,return_amount}')::numeric IS DISTINCT FROM 990.05
    OR public.publish_lease_move_out_settlement(owner_id,ended_lease,990.05,itemized,draft,NULL,final_version)->>'outcome' IS DISTINCT FROM 'conflict'
  THEN RAISE EXCEPTION 'Acceptance rewrote history, allowed revision, or changed the reviewed amount: %', result; END IF;
  RESET ROLE;
  IF (SELECT status FROM public.leases WHERE id = ended_lease) IS DISTINCT FROM 'expired'
    OR (SELECT deposit_status FROM public.leases WHERE id = ended_lease) IS DISTINCT FROM 'held'
    OR EXISTS (SELECT 1 FROM public.payments WHERE lease_id = ended_lease)
  THEN RAISE EXCEPTION 'Review generated a payment or modified actual lease/deposit state'; END IF;
  BEGIN
    UPDATE public.lease_move_out_statements SET note = 'Rewrite' WHERE id = final_version;
    RAISE EXCEPTION 'Accepted snapshot could be mutated';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE public.leases SET deposit_status = 'partially_refunded',deposit_refunded = 25 WHERE id = ended_lease;
  SET LOCAL ROLE service_role;
  result := public.get_lease_move_out_settlements(renter_id,'tenant',ended_lease);
  IF result#>>'{rows,0,refund_needs_review}' IS DISTINCT FROM 'true'
    OR (result#>>'{rows,0,held}')::numeric IS DISTINCT FROM 965.05
    OR (result#>>'{history,0,return_amount}')::numeric IS DISTINCT FROM 990.05
    OR result#>>'{history,0,status}' IS DISTINCT FROM 'agreed'
  THEN RAISE EXCEPTION 'A subsequently changed recorded balance did not mark the original return for review: %',result; END IF;
  RESET ROLE;
  groups := groups+1;

  SET LOCAL ROLE service_role;
  draft := public.get_lease_move_out_settlements(owner_id,'landlord',actual_past)#>>'{rows,0,draft_scope}';
  result := public.publish_lease_move_out_settlement(owner_id,actual_past,550,'[]',draft);
  IF result->>'outcome' IS DISTINCT FROM 'proposed' THEN RAISE EXCEPTION 'Valid preexisting USD balance failed: %',result; END IF;
  result := public.get_lease_move_out_settlements(renter_id,'tenant',actual_past);
  IF result#>>'{history,0,currency}' IS DISTINCT FROM 'USD' OR (result#>>'{history,0,held}')::numeric IS DISTINCT FROM 550
  THEN RAISE EXCEPTION 'Legacy partial balance/currency was lost: %',result; END IF;
  result := public.prepare_lease_deposit_payment(renter_id,verified_lease,600,'254712345678');
  active_attempt := (result->>'attempt_id')::uuid;
  result := public.apply_lease_deposit_payment(result->>'merchant_reference',provider_transaction,provider_channel,600,'KES',
    'SUCCESS','MOVEOUT123',statement_timestamp());
  IF result->>'outcome' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'Existing verified payment path failed: %',result; END IF;
  RESET ROLE;
  UPDATE public.leases SET status = 'terminated',end_date = statement_timestamp()::date,terminated_at = statement_timestamp()
  WHERE id = verified_lease;
  UPDATE public.units SET currency = 'USD' WHERE id = verified_lease;
  SET LOCAL ROLE service_role;
  draft := public.get_lease_move_out_settlements(owner_id,'landlord',verified_lease)#>>'{rows,0,draft_scope}';
  result := public.publish_lease_move_out_settlement(owner_id,verified_lease,600,'[]',draft);
  verify_version := (result->>'id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'proposed' OR
    public.get_lease_move_out_settlements(renter_id,'tenant',verified_lease)#>>'{history,0,currency}' IS DISTINCT FROM 'KES'
  THEN RAISE EXCEPTION 'Frozen verified currency or actual ending date was ignored: %',result; END IF;
  RESET ROLE;
  UPDATE public.lease_deposit_payment_attempts SET review_reason = 'unexpected_reversal' WHERE id = active_attempt;
  SET LOCAL ROLE service_role;
  IF public.decide_lease_move_out_settlement(renter_id,verify_version,'accept')->>'outcome' IS DISTINCT FROM 'changed'
    OR public.get_lease_move_out_settlements(renter_id,'tenant',verified_lease)#>>'{rows,0,blocked_reason}'
      IS DISTINCT FROM 'payment_review'
  THEN RAISE EXCEPTION 'Subsequent deposit evidence conflict did not hold acceptance'; END IF;
  RESET ROLE;
  groups := groups+1;

  UPDATE public.tenants SET user_id = NULL WHERE id = tenant_id;
  SET LOCAL ROLE service_role;
  IF public.get_lease_move_out_settlements(owner_id,'landlord',unlinked_lease)#>>'{rows,0,blocked_reason}'
    IS DISTINCT FROM 'renter_unlinked' THEN RAISE EXCEPTION 'An unlinked renter could receive a new statement'; END IF;
  RESET ROLE;
  UPDATE public.tenants SET user_id = other_renter WHERE id = tenant_id;
  SET LOCAL ROLE service_role;
  IF public.get_lease_move_out_settlements(other_renter,'tenant',ended_lease)->>'count' IS DISTINCT FROM '0'
    OR public.get_lease_move_out_settlements(renter_id,'tenant',ended_lease) IS NOT NULL
    OR public.decide_lease_move_out_settlement(other_renter,verify_version,'accept')->>'outcome' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'A relinked payer received someone else’s itemized evidence'; END IF;
  RESET ROLE;
  groups := groups+1;

  RAISE EXCEPTION 'LEASE_MOVE_OUT_SETTLEMENTS_RESULT pass=% fail=0',groups;
END
$test$;
