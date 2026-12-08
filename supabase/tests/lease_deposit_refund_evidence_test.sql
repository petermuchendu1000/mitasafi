DO $test$
<<fixture>>
DECLARE
  manager uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  second_owner uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  review_lease uuid := gen_random_uuid();
  channel_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  transaction_id uuid := gen_random_uuid();
  intake_transaction uuid := gen_random_uuid();
  review_transaction uuid := gen_random_uuid();
  statement_id uuid;
  review_statement uuid;
  authorization_id uuid;
  review_authorization uuid;
  phone text := '254712888981';
  new_phone text := '254725888981';
  reference text;
  review_reference text;
  paid_at timestamptz;
  returned_at timestamptz;
  refunded_payment uuid;
  ending date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  result jsonb;
  groups int := 0;
BEGIN
  IF has_function_privilege('authenticated','public.apply_lease_deposit_refund_evidence(uuid,text,uuid,uuid,text,numeric,text,text,text,text,timestamptz,text)','EXECUTE')
    OR has_function_privilege('service_role','public.lease_deposit_refund_evidence_payload(uuid)','EXECUTE')
    OR has_table_privilege('service_role','public.lease_deposit_refund_evidence_events','SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role','public.lease_deposit_refund_settlements','SELECT,INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'Refund evidence or payment authorities have unsafe privileges'; END IF;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text,ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email) VALUES (manager,'refund-evidence-admin@test.invalid'),(owner_id,'refund-evidence-owner@test.invalid'),
    (second_owner,'refund-evidence-other-owner@test.invalid'),(renter_id,'refund-evidence-renter@test.invalid'),
    (outsider,'refund-evidence-other-renter@test.invalid');
  UPDATE auth.users SET phone=fixture.phone,phone_confirmed_at=statement_timestamp()-interval '1 day' WHERE id=renter_id;
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (manager,owner_id,second_owner,renter_id,outsider);
  PERFORM public.grant_admin_role(manager,'Refund evidence fixture');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true),(second_owner,'landlord',true);
  INSERT INTO public.tenants(id,created_by,user_id,full_name,phone)
  VALUES (tenant_id,owner_id,renter_id,'Verified refund evidence fixture','+12025550127');
  INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency)
  VALUES (lease_id,owner_id,'Collected deposit fixture','1br',8000,'KES'),(review_lease,owner_id,'Review fixture','1br',7500,'KES');
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,deposit_amount,deposit_status)
  VALUES (lease_id,lease_id,tenant_id,owner_id,ending-60,NULL,8000,'active',5000,'pending'),
    (review_lease,review_lease,tenant_id,owner_id,ending-90,ending-1,7500,'expired',2000,'held');
  INSERT INTO public.landlord_palpluss_channels(landlord_id,channel_id,enabled,verified_at)
  VALUES (owner_id,channel_id,true,statement_timestamp());

  SET LOCAL ROLE service_role;
  result := public.prepare_lease_deposit_payment(renter_id,lease_id,5000,phone);
  result := public.apply_lease_deposit_payment(result->>'merchant_reference',intake_transaction,channel_id,5000,'KES',
    'SUCCESS','DEPRFND102',statement_timestamp());
  IF result->>'outcome' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'Existing security deposit fixture failed: %',result; END IF;
  RESET ROLE;
  UPDATE public.leases SET status='expired',end_date=ending WHERE id=lease_id;
  SET LOCAL ROLE service_role;
  result := public.review_lease_deposit_refund_source(manager,owner_id,merchant_id,'verify',NULL,'CASE-FUNDING-21');
  IF result->>'outcome' IS DISTINCT FROM 'verified' THEN RAISE EXCEPTION 'Could not register fixture source: %',result; END IF;
  result := public.publish_lease_move_out_settlement(owner_id,lease_id,5000,
    '[{"category":"repairs","description":"Damaged fixture","amount":500}]',
    public.get_lease_move_out_settlements(owner_id,'landlord',lease_id)#>>'{rows,0,draft_scope}');
  statement_id := (result->>'id')::uuid;
  PERFORM public.decide_lease_move_out_settlement(renter_id,statement_id,'accept');
  PERFORM public.confirm_lease_deposit_refund_recipient(renter_id,statement_id,
    public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'recipient_token');
  result := public.authorize_lease_deposit_refund(owner_id,statement_id,
    public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token');
  authorization_id := (result->>'id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION 'Could not authorize exact fixture refund: %',result; END IF;
  reference := 'DF-' || authorization_id::text;
  paid_at := clock_timestamp();
  IF public.apply_lease_deposit_refund_evidence(authorization_id,'success-1',merchant_id,transaction_id,reference,4500,'KES',
      phone,'SUCCESS','RENTRFND01',paid_at)->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.apply_lease_deposit_refund_evidence(authorization_id,'success-test',merchant_id,transaction_id,reference,4500,'KES',
      phone,'SUCCESS','TESTFUND01',paid_at,'debit-test')->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.apply_lease_deposit_refund_evidence(authorization_id,'success-1',gen_random_uuid(),transaction_id,reference,4500,'KES',
      phone,'SUCCESS','RENTRFND01',paid_at,'debit-1')->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.apply_lease_deposit_refund_evidence(authorization_id,'success-1',merchant_id,transaction_id,reference,4500,'KES',
      phone,'SUCCESS','RENTRFND01',paid_at-interval '1 day','debit-1')->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.get_lease_deposit_refund_evidence(renter_id,'tenant',statement_id) IS NOT NULL
  THEN RAISE EXCEPTION 'Unreadable wallet evidence or unstamped payout created a refund'; END IF;
  groups := groups+1;

  result := public.apply_lease_deposit_refund_evidence(authorization_id,'success-1',merchant_id,transaction_id,reference,4500,'KES',
    phone,'SUCCESS','RENTRFND01',paid_at,'debit-1');
  IF result->>'outcome' IS DISTINCT FROM 'confirmed'
  THEN RAISE EXCEPTION 'Paired B2C receipt did not reconcile: %',result; END IF;
  result := public.get_lease_deposit_refund_evidence(renter_id,'tenant',statement_id);
  IF result->>'status' IS DISTINCT FROM 'confirmed' OR result->>'receipt' IS DISTINCT FROM 'RENTRFND01'
    OR result->>'reference' IS DISTINCT FROM reference OR result->>'authorization_id' IS DISTINCT FROM authorization_id::text
    OR result->>'paid_on' IS DISTINCT FROM ((paid_at AT TIME ZONE 'Africa/Nairobi')::date)::text
    OR result::text LIKE '%' || phone || '%' OR result::text LIKE '%debit-1%'
    OR public.get_lease_deposit_refund_evidence(outsider,'tenant',statement_id) IS NOT NULL
    OR public.get_lease_deposit_refund_evidence(second_owner,'landlord',statement_id) IS NOT NULL
    OR public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'status' IS DISTINCT FROM 'paid'
    OR public.cancel_lease_deposit_refund_authorization(owner_id,authorization_id)->>'outcome' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'Confirmed evidence or scoped controls did not reflect cash reality: %',result; END IF;
  IF public.apply_lease_deposit_refund_evidence(authorization_id,'success-1-redelivery',merchant_id,transaction_id,reference,4500,'KES',
    '+'||phone,'SUCCESS','RENTRFND01',paid_at,'debit-1')->>'outcome' IS DISTINCT FROM 'duplicate'
    OR public.apply_lease_deposit_refund_evidence(authorization_id,'success-1',merchant_id,transaction_id,reference,4500,'KES',
      phone,'SUCCESS','RENTRFND01',paid_at,'bogus-debit')->>'outcome' IS DISTINCT FROM 'conflict'
  THEN RAISE EXCEPTION 'Equivalent retries reposted or replaced independent wallet evidence'; END IF;
  RESET ROLE;
  SELECT id INTO STRICT refunded_payment FROM public.payments AS payment
    WHERE payment.lease_id = fixture.lease_id AND payment.payment_type = 'deposit_refund' AND payment.status = 'confirmed'
      AND payment.amount = 4500 AND payment.mpesa_receipt = 'RENTRFND01';
  IF NOT EXISTS (SELECT 1 FROM public.leases WHERE id=lease_id AND deposit_status='partially_refunded' AND deposit_refunded=4500)
  THEN RAISE EXCEPTION 'Confirmed payout did not leave the agreed 500 deductions held'; END IF;
  BEGIN
    UPDATE public.payments SET status='reversed' WHERE id=refunded_payment;
    RAISE EXCEPTION 'Direct write reversed a provider refund without verified evidence';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.payments(lease_id,amount,payment_type,payment_method,payment_date,status,mpesa_receipt)
    VALUES (review_lease,4500,'rent','mpesa',ending,'confirmed','RENTRFND01');
    RAISE EXCEPTION 'Refund evidence could also post to rent';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.tenant_rent_payment_attempts(lease_id,actor_id,landlord_id,merchant_reference,channel_id,
      period_year,period_month,amount,status,provider_transaction_id)
    VALUES (review_lease,renter_id,owner_id,'R0000000F0A2',channel_id,extract(year FROM ending),
      extract(month FROM ending),4500,'pending',transaction_id);
    RAISE EXCEPTION 'Refund transaction was reusable on a collection rail';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  groups := groups+1;

  SET LOCAL ROLE service_role;
  returned_at := clock_timestamp();
  result := public.apply_lease_deposit_refund_evidence(authorization_id,'return-1',merchant_id,transaction_id,reference,4500,'KES',
    phone,'REVERSED','RENTRFND01',returned_at,'credit-1');
  IF result->>'outcome' IS DISTINCT FROM 'review' THEN RAISE EXCEPTION 'Paired wallet return did not record a review: %',result; END IF;
  result := public.get_lease_deposit_refund_evidence(renter_id,'tenant',statement_id);
  IF result->>'status' IS DISTINCT FROM 'review' OR result->>'receipt' IS DISTINCT FROM 'RENTRFND01'
    OR result->>'balance_needs_review' IS DISTINCT FROM 'false'
    OR public.authorize_lease_deposit_refund(owner_id,statement_id,repeat('0',64))->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.apply_lease_deposit_refund_evidence(authorization_id,'return-1',merchant_id,transaction_id,reference,4500,'KES',
      phone,'REVERSED','RENTRFND01',returned_at,'credit-1')->>'outcome' IS DISTINCT FROM 'duplicate'
  THEN RAISE EXCEPTION 'Verified reversal overwrote receipt history or reopened payout: %',result; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.leases WHERE id=lease_id AND deposit_status='held' AND deposit_refunded=0)
    OR NOT EXISTS (SELECT 1 FROM public.payments WHERE id=refunded_payment AND status='reversed' AND amount=4500 AND mpesa_receipt='RENTRFND01')
    OR (SELECT count(*) FROM public.payments AS payment WHERE payment.lease_id=fixture.lease_id AND payment_type='deposit_refund') <> 1
  THEN RAISE EXCEPTION 'Exact reversal did not restore held balance without erasing the refund record'; END IF;
  groups := groups+1;

  SET LOCAL ROLE service_role;
  result := public.publish_lease_move_out_settlement(owner_id,review_lease,2000,'[]',
    public.get_lease_move_out_settlements(owner_id,'landlord',review_lease)#>>'{rows,0,draft_scope}');
  review_statement := (result->>'id')::uuid;
  PERFORM public.decide_lease_move_out_settlement(renter_id,review_statement,'accept');
  PERFORM public.confirm_lease_deposit_refund_recipient(renter_id,review_statement,
    public.get_lease_deposit_refund_readiness(renter_id,'tenant',review_statement)->>'recipient_token');
  result := public.authorize_lease_deposit_refund(owner_id,review_statement,
    public.get_lease_deposit_refund_readiness(owner_id,'landlord',review_statement)->>'authorization_token');
  review_authorization := (result->>'id')::uuid;
  review_reference := 'DF-' || review_authorization::text;
  RESET ROLE;
  UPDATE auth.users SET phone=new_phone,phone_confirmed_at=statement_timestamp()-interval '30 minutes' WHERE id=renter_id;
  SET LOCAL ROLE service_role;
  result := public.apply_lease_deposit_refund_evidence(review_authorization,'success-2',merchant_id,review_transaction,review_reference,2000,'KES',
    phone,'SUCCESS','RENTRFND02',clock_timestamp(),'debit-2');
  IF result->>'outcome' IS DISTINCT FROM 'review' THEN RAISE EXCEPTION 'Phone rotation should quarantine observed transfer: %',result; END IF;
  result := public.get_lease_deposit_refund_evidence(owner_id,'landlord',review_statement);
  IF result->>'status' IS DISTINCT FROM 'review' OR result->>'receipt' IS NOT NULL OR result->>'paid_on' IS NOT NULL
    OR result->>'balance_needs_review' IS DISTINCT FROM 'true'
    OR public.cancel_lease_deposit_refund_authorization(owner_id,review_authorization)->>'outcome' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'Unresolved evidence changed paid status or permitted a new authorization: %',result; END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.payments AS payment WHERE payment.lease_id=review_lease)
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_evidence_events AS event
      WHERE to_jsonb(event)::text LIKE '%'||phone||'%' OR to_jsonb(event)::text LIKE '%'||new_phone||'%')
  THEN RAISE EXCEPTION 'Quarantined payout posted cash or stored a raw phone'; END IF;
  groups := groups+1;
  RAISE EXCEPTION 'LEASE_DEPOSIT_REFUND_EVIDENCE_RESULT pass=% fail=0',groups;
END
$test$;
