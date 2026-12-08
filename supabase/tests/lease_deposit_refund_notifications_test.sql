DO $test$
<<fixture>>
DECLARE
  operator_id uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  statement_id uuid;
  authorization_id uuid;
  ending date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date - 5;
  confirmation_token text;
  draft_scope text;
  result jsonb;
  notice_count int;
BEGIN
  IF has_function_privilege('authenticated','public.notify_lease_deposit_refund_progress()','EXECUTE')
    OR has_function_privilege('service_role','public.notify_lease_deposit_refund_progress()','EXECUTE') THEN
    RAISE EXCEPTION 'Refund notices must follow a persisted transition';
  END IF;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text, ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email) VALUES (operator_id,'refund-notice-admin@test.invalid'),
    (owner_id,'refund-notice-landlord@test.invalid'),(renter_id,'refund-notice-tenant@test.invalid');
  UPDATE auth.users SET phone = '254712445900', phone_confirmed_at = statement_timestamp() - interval '1 day' WHERE id = renter_id;
  INSERT INTO public.profiles(id,email) SELECT id,email FROM auth.users WHERE id IN (operator_id,owner_id,renter_id);
  PERFORM public.grant_admin_role(operator_id,'Refund notice fixture');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true);
  INSERT INTO public.tenants(id,created_by,user_id,full_name,phone)
    VALUES (tenant_id,owner_id,renter_id,'Refund notice renter','+12025550144');
  INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent,currency)
    VALUES (lease_id,owner_id,'Refund notice unit','1br',29000,'KES');
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status,deposit_amount,deposit_status)
    VALUES (lease_id,lease_id,tenant_id,owner_id,ending-180,ending,29000,'expired',23000,'held');

  SET LOCAL ROLE service_role;
  draft_scope := public.get_lease_move_out_settlements(owner_id,'landlord',lease_id)#>>'{rows,0,draft_scope}';
  result := public.publish_lease_move_out_settlement(owner_id,lease_id,23000,'[]',draft_scope);
  statement_id := (result->>'id')::uuid;
  IF statement_id IS NULL THEN RAISE EXCEPTION 'Statement could not be shared: %',result; END IF;
  result := public.decide_lease_move_out_settlement(renter_id,statement_id,'accept');
  result := public.review_lease_deposit_refund_source(operator_id,owner_id,merchant_id,'verify',NULL,'TEST-PRIVATE-PROOF');
  IF result->>'outcome' IS DISTINCT FROM 'verified' THEN RAISE EXCEPTION 'Source verification failed: %',result; END IF;

  confirmation_token := public.get_lease_deposit_refund_readiness(renter_id,'tenant',statement_id)->>'recipient_token';
  result := public.confirm_lease_deposit_refund_recipient(renter_id,statement_id,confirmation_token);
  IF result->>'outcome' IS DISTINCT FROM 'confirmed' THEN RAISE EXCEPTION 'Consent verification failed: %',result; END IF;
  result := public.confirm_lease_deposit_refund_recipient(renter_id,statement_id,confirmation_token);
  IF result->>'outcome' IS DISTINCT FROM 'confirmed' THEN RAISE EXCEPTION 'Receipt of consent retry failed: %',result; END IF;

  confirmation_token := public.get_lease_deposit_refund_readiness(owner_id,'landlord',statement_id)->>'authorization_token';
  result := public.authorize_lease_deposit_refund(owner_id,statement_id,confirmation_token);
  authorization_id := (result->>'id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'authorized' OR authorization_id IS NULL THEN
    RAISE EXCEPTION 'Refund authorization failed: %',result;
  END IF;
  result := public.authorize_lease_deposit_refund(owner_id,statement_id,confirmation_token);
  IF result->>'outcome' IS DISTINCT FROM 'duplicate' THEN RAISE EXCEPTION 'Authorization retry failed: %',result; END IF;

  result := public.cancel_lease_deposit_refund_authorization(owner_id,authorization_id);
  IF result->>'outcome' IS DISTINCT FROM 'cancelled' THEN RAISE EXCEPTION 'Authorization cancellation failed: %',result; END IF;
  result := public.cancel_lease_deposit_refund_authorization(owner_id,authorization_id);
  IF result->>'outcome' IS DISTINCT FROM 'cancelled' THEN RAISE EXCEPTION 'Cancellation retry failed: %',result; END IF;
  RESET ROLE;

  SELECT count(*) INTO notice_count FROM public.notifications AS notice WHERE notice.entity_id = lease_id
    AND notice.metadata->>'event' LIKE 'lease_refund_%';
  IF notice_count <> 3 THEN RAISE EXCEPTION 'Expected exactly three lifecycle notices, got %',notice_count; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.notifications AS notice WHERE notice.entity_id = lease_id
      AND notice.user_id = owner_id AND notice.user_role = 'landlord'
      AND notice.action_url = '/dashboard/landlord/rent/deposits/refunds?statement=' || statement_id::text
      AND notice.metadata->>'event' = 'lease_refund_recipient_confirmed')
    OR (SELECT count(*) FROM public.notifications AS notice WHERE notice.entity_id = lease_id
      AND notice.user_id = renter_id AND notice.user_role = 'customer'
      AND notice.action_url = '/dashboard/rent/deposits/refunds?statement=' || statement_id::text
      AND notice.metadata->>'event' IN ('lease_refund_authorized','lease_refund_authorization_cancelled')) <> 2
    OR EXISTS (SELECT 1 FROM public.notifications AS notice WHERE notice.entity_id = lease_id
      AND notice.metadata->>'event' LIKE 'lease_refund_%'
      AND (notice.in_app IS DISTINCT FROM true OR notice.email IS DISTINCT FROM false OR notice.sms IS DISTINCT FROM false
        OR notice.metadata - ARRAY['event','statement_id'] <> '{}'::jsonb
        OR concat_ws(' ',notice.title,notice.message) ~ '(5900|23000|TEST-PRIVATE-PROOF)'))
    OR EXISTS (SELECT 1 FROM public.payments AS payment WHERE payment.lease_id = fixture.lease_id)
  THEN RAISE EXCEPTION 'Notice target, privacy or financial boundary failed'; END IF;

  RAISE EXCEPTION 'LEASE_DEPOSIT_REFUND_NOTIFICATIONS_RESULT pass=3 fail=0';
END;
$test$;
