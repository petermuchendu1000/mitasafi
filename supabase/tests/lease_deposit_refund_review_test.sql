DO $test$
<<fixture>>
DECLARE
  operator_id uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  statement_id uuid;
  authorization_id uuid;
  transaction_id uuid := gen_random_uuid();
  ending date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date - 4;
  paid_at timestamptz;
  reference text;
  result jsonb;
BEGIN
  IF has_function_privilege('authenticated','public.get_admin_lease_deposit_refund_evidence(uuid,uuid,integer)','EXECUTE')
    OR has_function_privilege('service_role','public.notify_lease_deposit_refund_payment()','EXECUTE') THEN
    RAISE EXCEPTION 'Refund evidence scope or notification privileges are too broad';
  END IF;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text, ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email) VALUES (operator_id,'refund-review-operator@test.invalid'),
    (owner_id,'refund-review-owner@test.invalid'),(renter_id,'refund-review-tenant@test.invalid');
  UPDATE auth.users SET phone = '254713224579', phone_confirmed_at = statement_timestamp()-interval '1 day' WHERE id = renter_id;
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (operator_id,owner_id,renter_id);
  PERFORM public.grant_admin_role(operator_id,'Refund review fixture');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true);
  INSERT INTO public.tenants(id,created_by,user_id,full_name,phone)
    VALUES (tenant_id,owner_id,renter_id,'Review renter','+12025550146');
  INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency)
    VALUES (lease_id,owner_id,'Review unit','1br',13000,'KES');
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,deposit_amount,deposit_status)
    VALUES (lease_id,lease_id,tenant_id,owner_id,ending-180,ending,13000,'expired',12000,'held');

  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.get_admin_lease_deposit_refund_evidence(owner_id);
    RAISE EXCEPTION 'Landlord received the admin evidence report';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  result := public.publish_lease_move_out_settlement(owner_id,lease_id,12000,'[]',
    public.get_lease_move_out_settlements(owner_id,'landlord',lease_id)#>>'{rows,0,draft_scope}');
  statement_id := (result->>'id')::uuid;
  PERFORM public.decide_lease_move_out_settlement(renter_id,statement_id,'accept');
  PERFORM public.review_lease_deposit_refund_source(operator_id,owner_id,merchant_id,'verify',NULL,'REFUND-REVIEW-CASE');
  PERFORM public.confirm_lease_deposit_refund_recipient(renter_id,statement_id,
    public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'recipient_token');
  result := public.authorize_lease_deposit_refund(owner_id,statement_id,
    public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token');
  authorization_id := (result->>'id')::uuid;
  reference := 'DF-' || authorization_id::text;
  paid_at := clock_timestamp();
  result := public.apply_lease_deposit_refund_evidence(authorization_id,'review-test-1',merchant_id,transaction_id,reference,
    12000,'KES','254713224579','SUCCESS','QRFVERIFY1',paid_at,'review-wallet-1');
  IF result->>'outcome' IS DISTINCT FROM 'confirmed' THEN RAISE EXCEPTION 'Could not confirm fixture refund: %',result; END IF;
  IF public.get_admin_lease_deposit_refund_evidence(operator_id,statement_id)->>'count' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'Confirmed refund appeared in the review queue';
  END IF;
  paid_at := clock_timestamp();
  result := public.apply_lease_deposit_refund_evidence(authorization_id,'review-test-2',merchant_id,transaction_id,reference,
    12000,'KES','254713224579','REVERSED','QRFVERIFY1',paid_at,'review-wallet-2');
  IF result->>'outcome' IS DISTINCT FROM 'review' THEN RAISE EXCEPTION 'Reversal did not enter review: %',result; END IF;
  result := public.apply_lease_deposit_refund_evidence(authorization_id,'review-test-2',merchant_id,transaction_id,reference,
    12000,'KES','254713224579','REVERSED','QRFVERIFY1',paid_at,'review-wallet-2');
  IF result->>'outcome' IS DISTINCT FROM 'duplicate' THEN RAISE EXCEPTION 'Duplicate reversal was not acknowledged: %',result; END IF;

  result := public.get_admin_lease_deposit_refund_evidence(operator_id,statement_id);
  IF result->>'count' IS DISTINCT FROM '1'
    OR result#>>'{rows,0,rationale}' IS DISTINCT FROM 'provider_reversed'
    OR result#>>'{rows,0,reversal_applied}' IS DISTINCT FROM 'true'
    OR result#>>'{rows,0,transaction_id}' IS DISTINCT FROM transaction_id::text
    OR result::text ~ '(254713224579|review-wallet|REFUND-REVIEW-CASE|recipient_mac|QRFVERIFY1)'
    OR public.get_admin_lease_deposit_refund_evidence(operator_id,gen_random_uuid())->>'count' IS DISTINCT FROM '0'
    OR public.get_admin_lease_deposit_refund_evidence(operator_id,statement_id,25)->'rows' IS DISTINCT FROM '[]'::jsonb
  THEN RAISE EXCEPTION 'Admin review report leaked private details or had invalid scope: %',result; END IF;
  RESET ROLE;

  IF (SELECT count(*) FROM public.notifications AS notice WHERE notice.entity_id = fixture.lease_id
    AND notice.metadata->>'event' IN ('lease_refund_payment_confirmed','lease_refund_payment_review')) <> 4
    OR EXISTS (SELECT 1 FROM public.notifications AS notice WHERE notice.entity_id = fixture.lease_id
      AND notice.metadata->>'event' IN ('lease_refund_payment_confirmed','lease_refund_payment_review')
      AND (notice.user_id NOT IN (owner_id,renter_id) OR notice.in_app IS DISTINCT FROM true
        OR notice.email IS DISTINCT FROM false OR notice.sms IS DISTINCT FROM false
        OR notice.metadata - ARRAY['event','statement_id'] <> '{}'::jsonb
        OR notice.action_url IS DISTINCT FROM CASE notice.user_id WHEN owner_id
          THEN '/dashboard/landlord/rent/deposits/refunds?statement=' || fixture.statement_id::text
          ELSE '/dashboard/rent/deposits/refunds?statement=' || fixture.statement_id::text END
        OR concat_ws(' ',notice.title,notice.message) ~ '(4579|12000|QRFVERIFY1)'))
  THEN RAISE EXCEPTION 'Refund notices leaked fields, used the wrong channels or repeated an event'; END IF;
  RAISE EXCEPTION 'LEASE_DEPOSIT_REFUND_REVIEW_RESULT pass=3 fail=0';
END;
$test$;
