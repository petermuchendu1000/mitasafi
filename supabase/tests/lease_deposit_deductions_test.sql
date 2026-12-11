DO $test$
<<fixture>>
DECLARE
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  second_owner uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  full_lease uuid := gen_random_uuid();
  partial_lease uuid := gen_random_uuid();
  historical_lease uuid := gen_random_uuid();
  legacy_lease uuid := gen_random_uuid();
  statement_id uuid;
  full_statement uuid;
  legacy_statement uuid;
  authorization_id uuid;
  payout uuid;
  returned_at timestamptz;
  result jsonb;
  scope jsonb;
  current_lease uuid;
  refund_reference text;
  receipt text;
  phone text := '254712668721';
  ending date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  groups integer := 0;
BEGIN
  IF has_function_privilege('authenticated','public.post_lease_deposit_deductions(uuid,uuid)','EXECUTE')
    OR has_function_privilege('anon','public.post_lease_deposit_deductions(uuid,uuid)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.post_lease_deposit_deductions(uuid,uuid)','EXECUTE')
    OR has_table_privilege('service_role','public.lease_deposit_deductions','SELECT,INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'Unsafe deduction grants'; END IF;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text,ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email) VALUES (owner_id,'deduction-owner@test.invalid'),(renter_id,'deduction-renter@test.invalid'),
    (second_owner,'deduction-other@test.invalid'),(admin_id,'deduction-admin@test.invalid');
  UPDATE auth.users SET phone=fixture.phone,phone_confirmed_at=statement_timestamp()-interval '1 day' WHERE id=renter_id;
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (owner_id,renter_id,second_owner,admin_id);
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true),(second_owner,'landlord',true);
  PERFORM public.grant_admin_role(admin_id,'Deduction fixture');
  INSERT INTO public.tenants(id,created_by,user_id,full_name,phone)
  VALUES (tenant_id,owner_id,renter_id,'Test renter','+12025550127');
  INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency)
  SELECT id,owner_id,'Deductions '||n,'1br',9000,'KES'
  FROM unnest(ARRAY[full_lease,partial_lease,historical_lease,legacy_lease]) WITH ORDINALITY AS unit(id,n);
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,deposit_amount,deposit_status)
  SELECT id,id,tenant_id,owner_id,ending-90,ending-1,9000,'expired',1000,'held'
  FROM unnest(ARRAY[full_lease,partial_lease,historical_lease,legacy_lease]) AS lease(id);
  groups := groups+1;

  SET LOCAL ROLE service_role;
  PERFORM public.review_lease_deposit_refund_source(admin_id,owner_id,merchant_id,'verify',NULL,'DED-FUND-1');
  result := public.publish_lease_move_out_settlement(owner_id,full_lease,1000,
    '[{"category":"repairs","description":"Full agreed deduction","amount":1000}]',
    public.get_lease_move_out_settlements(owner_id,'landlord',full_lease)#>>'{rows,0,draft_scope}');
  full_statement := (result->>'id')::uuid;
  IF full_statement IS NULL THEN RAISE EXCEPTION 'Could not publish full deduction: %', result; END IF;
  IF public.post_lease_deposit_deductions(owner_id,full_statement)->>'outcome' IS DISTINCT FROM 'changed'
    OR public.post_lease_deposit_deductions(second_owner,full_statement)->>'outcome' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'An unapproved or foreign deduction could post'; END IF;
  PERFORM public.decide_lease_move_out_settlement(renter_id,full_statement,'accept');
  IF public.get_lease_move_out_settlements(owner_id,'landlord',full_lease)#>>'{rows,0,can_post_deductions}' IS DISTINCT FROM 'true'
    OR public.get_lease_move_out_settlements(renter_id,'tenant',full_lease)#>>'{rows,0,can_post_deductions}' IS DISTINCT FROM 'false'
    OR public.post_lease_deposit_deductions(owner_id,full_statement)->>'outcome' IS DISTINCT FROM 'posted'
    OR public.post_lease_deposit_deductions(owner_id,full_statement)->>'outcome' IS DISTINCT FROM 'duplicate'
  THEN RAISE EXCEPTION 'Approval, tenant action scope, posting, or replay failed'; END IF;
  scope := public.get_lease_deposits(renter_id,'tenant',full_lease)#>'{rows,0}';
  IF scope->>'status' IS DISTINCT FROM 'settled' OR (scope->>'held')::numeric IS DISTINCT FROM 0
    OR (scope->>'refunded')::numeric IS DISTINCT FROM 0 OR (scope->>'deducted')::numeric IS DISTINCT FROM 1000
    OR public.get_lease_deposits(second_owner,'landlord',full_lease) IS NOT NULL
    OR public.get_lease_move_out_settlements(renter_id,'tenant',full_lease)#>>'{rows,0,deductions_posted_at}' IS NULL
    OR (public.get_lease_move_out_settlements(owner_id,'landlord',full_lease)#>>'{rows,0,latest,held}')::numeric IS DISTINCT FROM 1000
  THEN RAISE EXCEPTION 'Full deduction did not close the held balance without altering the agreement: %', scope; END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.payments AS p WHERE p.lease_id=full_lease)
    OR NOT EXISTS (SELECT 1 FROM public.lease_deposit_deductions WHERE lease_id=full_lease AND amount=1000 AND landlord_id=owner_id)
  THEN RAISE EXCEPTION 'Full deduction produced a cash payment or lacks audit evidence'; END IF;
  BEGIN
    UPDATE public.leases SET deposit_deducted = 0 WHERE id=full_lease;
    RAISE EXCEPTION 'Direct write changed the deduction projection';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.leases SET deposit_refunded=500 WHERE id=full_lease;
    RAISE EXCEPTION 'Direct write created a refund after deduction';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.payments(lease_id,amount,payment_type,payment_method,payment_date,status)
    VALUES (full_lease,500,'deposit_refund','cash',ending,'confirmed');
    RAISE EXCEPTION 'Direct write created cash evidence for the closed full deduction';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE public.lease_deposit_deductions SET amount=500 WHERE lease_id=full_lease;
    RAISE EXCEPTION 'Recorded deduction evidence could change';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  groups := groups+1;

  SET LOCAL ROLE service_role;
  FOREACH current_lease IN ARRAY ARRAY[partial_lease,historical_lease] LOOP
    result := public.publish_lease_move_out_settlement(owner_id,current_lease,1000,
      '[{"category":"cleaning","description":"Agreed cleaning item","amount":300.25}]',
      public.get_lease_move_out_settlements(owner_id,'landlord',current_lease)#>>'{rows,0,draft_scope}');
    statement_id := (result->>'id')::uuid;
    PERFORM public.decide_lease_move_out_settlement(renter_id,statement_id,'accept');
    PERFORM public.confirm_lease_deposit_refund_recipient(renter_id,statement_id,
      public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'recipient_token');
    result := public.authorize_lease_deposit_refund(owner_id,statement_id,
      public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token');
    authorization_id := (result->>'id')::uuid;
    IF result->>'outcome' IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION 'Fixture refund authorization failed: %',result; END IF;
    refund_reference := 'DF-'||authorization_id::text;
    payout := gen_random_uuid();
    receipt := CASE WHEN current_lease=partial_lease THEN 'DEDRFND001' ELSE 'DEDRFND002' END;
    IF current_lease=partial_lease THEN
      result := public.post_lease_deposit_deductions(owner_id,statement_id);
      scope := public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id);
      IF result->>'outcome' IS DISTINCT FROM 'posted' OR scope->>'status' IS DISTINCT FROM 'authorized'
      THEN RAISE EXCEPTION 'Posted deduction invalidated an exact outstanding refund: %, %',result,scope->>'status'; END IF;
      scope := public.get_lease_deposits(renter_id,'tenant',current_lease)#>'{rows,0}';
      IF (scope->>'held')::numeric IS DISTINCT FROM 699.75
        OR public.get_lease_move_out_settlements(renter_id,'tenant',current_lease)#>>'{rows,0,refund_needs_review}' IS DISTINCT FROM 'false'
      THEN RAISE EXCEPTION 'Posted deduction misstates the current held balance: %',scope; END IF;
    END IF;
    result := public.apply_lease_deposit_refund_evidence(authorization_id,'success-'||receipt,merchant_id,payout,
      refund_reference,699.75,'KES',phone,'SUCCESS',receipt,clock_timestamp(),'debit-'||receipt);
    IF result->>'outcome' IS DISTINCT FROM 'confirmed' THEN RAISE EXCEPTION 'Exact payout failed to reconcile: %',result; END IF;
    IF current_lease=historical_lease AND public.post_lease_deposit_deductions(owner_id,statement_id)->>'outcome' IS DISTINCT FROM 'posted'
    THEN RAISE EXCEPTION 'Could not post an existing agreed deduction after an exact historic payout'; END IF;
    scope := public.get_lease_deposits(owner_id,'landlord',current_lease)#>'{rows,0}';
    IF scope->>'status' IS DISTINCT FROM 'settled'
      OR (scope->>'held')::numeric IS DISTINCT FROM 0
      OR (scope->>'refunded')::numeric IS DISTINCT FROM 699.75
      OR (scope->>'deducted')::numeric IS DISTINCT FROM 300.25
    THEN RAISE EXCEPTION 'Mixed deposit did not settle with both legs separate: %',scope; END IF;
    returned_at := clock_timestamp();
    result := public.apply_lease_deposit_refund_evidence(authorization_id,'reverse-'||receipt,merchant_id,payout,
      refund_reference,699.75,'KES',phone,'REVERSED',receipt,returned_at,'credit-'||receipt);
    scope := public.get_lease_deposits(owner_id,'landlord',current_lease)#>'{rows,0}';
    IF result->>'outcome' IS DISTINCT FROM 'review'
      OR (scope->>'held')::numeric IS DISTINCT FROM 699.75
      OR (scope->>'refunded')::numeric IS DISTINCT FROM 0
      OR (scope->>'deducted')::numeric IS DISTINCT FROM 300.25
      OR public.post_lease_deposit_deductions(owner_id,statement_id)->>'outcome' IS DISTINCT FROM 'duplicate'
    THEN RAISE EXCEPTION 'Verified reversal failed to restore only the cash refund leg: %, %',result,scope; END IF;
    groups := groups+1;
  END LOOP;

  result := public.publish_lease_move_out_settlement(owner_id,legacy_lease,1000,
    '[{"category":"cleaning","description":"Agreed cleaning item","amount":300.25}]',
    public.get_lease_move_out_settlements(owner_id,'landlord',legacy_lease)#>>'{rows,0,draft_scope}');
  legacy_statement := (result->>'id')::uuid;
  PERFORM public.decide_lease_move_out_settlement(renter_id,legacy_statement,'accept');
  RESET ROLE;
  UPDATE public.leases SET deposit_deductions='[{"amount":300.25,"reason":"Legacy entry"}]'::jsonb WHERE id=legacy_lease;
  SET LOCAL ROLE service_role;
  IF public.post_lease_deposit_deductions(owner_id,legacy_statement)->>'outcome' IS DISTINCT FROM 'changed'
    OR public.get_lease_move_out_settlements(owner_id,'landlord',legacy_lease)#>>'{rows,0,can_post_deductions}' IS DISTINCT FROM 'false'
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',legacy_statement)->>'status' IS DISTINCT FROM 'review'
  THEN RAISE EXCEPTION 'Unverified legacy deductions were interpreted as available funds'; END IF;
  RESET ROLE;
  groups := groups+1;
  RAISE EXCEPTION 'LEASE_DEPOSIT_DEDUCTIONS_RESULT pass=% fail=0',groups;
END
$test$;
