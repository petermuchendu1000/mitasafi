DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  second_owner uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  second_renter uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  bill_id uuid := gen_random_uuid();
  queued_notice uuid := gen_random_uuid();
  skipped_notice uuid := gen_random_uuid();
  previous_notice uuid := gen_random_uuid();
  now_at constant timestamptz := statement_timestamp();
  current_month constant date := date_trunc('month', now_at AT TIME ZONE 'Africa/Nairobi')::date;
  result jsonb;
BEGIN
  IF has_function_privilege('authenticated','public.get_landlord_rent_notice_delivery(uuid)','execute')
    OR has_function_privilege('authenticated','public.stop_rent_notice_whatsapp(text,timestamptz)','execute')
    OR NOT has_function_privilege('service_role','public.get_landlord_rent_notice_delivery(uuid)','execute')
    OR NOT has_function_privilege('service_role','public.stop_rent_notice_whatsapp(text,timestamptz)','execute') THEN
    RAISE EXCEPTION 'Wrong rent notice report or inbound opt-out grants';
  END IF;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text,
    ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users (id,email,phone,phone_confirmed_at) VALUES
    (owner_id,'delivery-owner@test.invalid',NULL,NULL), (second_owner,'delivery-other-owner@test.invalid',NULL,NULL),
    (renter_id,'delivery-tenant@test.invalid','254712000731',now_at),
    (second_renter,'delivery-other-tenant@test.invalid','254712000732',now_at);
  INSERT INTO public.profiles (id,email) SELECT id,email FROM auth.users
    WHERE id IN (owner_id,second_owner,renter_id,second_renter);
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (owner_id,'landlord',true),(second_owner,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone)
    VALUES (tenant_id,owner_id,renter_id,'Synthetic delivery tenant','+12025550126');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency)
    VALUES (unit_id,owner_id,'N1','1br',1000,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
    VALUES (lease_id,unit_id,tenant_id,owner_id,current_month-1,1000,'active');
  INSERT INTO public.rent_bills (id,lease_id,landlord_id,tenant_id,unit_id,period_start,due_on,grace_ends_on,amount,currency)
    VALUES (bill_id,lease_id,owner_id,tenant_id,unit_id,current_month,current_month+8,current_month+12,1000,'KES');

  INSERT INTO public.rent_notices (id,renter_id,bill_id,kind,month,amount,currency,due_on,expires_at,created_at) VALUES
    (queued_notice,renter_id,bill_id,'due_soon',current_month,1000,'KES',current_month+8,now_at+interval '1 day',now_at),
    (skipped_notice,renter_id,bill_id,'due_today',current_month,1000,'KES',current_month+8,now_at+interval '1 day',now_at),
    (previous_notice,renter_id,bill_id,'overdue',current_month,1000,'KES',current_month+8,now_at-interval '30 days',now_at-interval '31 days');
  INSERT INTO public.rent_notice_deliveries (notice_id,channel,consent_id,status,provider_id) VALUES
    (queued_notice,'email',gen_random_uuid(),'delivered','example-private-provider-id'),
    (skipped_notice,'sms',gen_random_uuid(),'suppressed',NULL),
    (previous_notice,'whatsapp',gen_random_uuid(),'accepted','wamid.fixture');

  SET LOCAL ROLE service_role;
  result := public.get_landlord_rent_notice_delivery(owner_id);
  IF result->>'updates' IS DISTINCT FROM '2' OR jsonb_array_length(result->'channels') <> 2
    OR result->'channels'->0->>'delivered' IS DISTINCT FROM '1'
    OR result->'channels'->1->>'skipped' IS DISTINCT FROM '1'
    OR result::text LIKE '%example-private-provider-id%' OR result::text LIKE '%254712000731%'
    OR public.get_landlord_rent_notice_delivery(second_owner) <> '{"updates":0,"channels":[]}'::jsonb THEN
    RAISE EXCEPTION 'Landlord notice status was unscoped, counted old data or leaked private evidence: %', result;
  END IF;
  BEGIN
    PERFORM public.get_landlord_rent_notice_delivery(renter_id);
    RAISE EXCEPTION 'A tenant unexpectedly accessed the landlord report';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  IF public.set_my_rent_notice_channel(renter_id,'whatsapp')->>'channel' IS DISTINCT FROM 'whatsapp'
    OR public.set_my_rent_notice_channel(second_renter,'sms')->>'channel' IS DISTINCT FROM 'sms' THEN
    RAISE EXCEPTION 'Could not set confirmed-contact opt-in fixtures';
  END IF;
  PERFORM public.stop_rent_notice_whatsapp('254712000731', now_at - interval '1 hour');
  PERFORM public.stop_rent_notice_whatsapp('254712000732', now_at);
  IF public.get_my_rent_notices(renter_id)->>'channel' IS DISTINCT FROM 'whatsapp'
    OR public.get_my_rent_notices(second_renter)->>'channel' IS DISTINCT FROM 'sms' THEN
    RAISE EXCEPTION 'An older STOP event or wrong channel changed current consent';
  END IF;
  PERFORM public.stop_rent_notice_whatsapp('254712000731', clock_timestamp());
  PERFORM public.stop_rent_notice_whatsapp('254712000731', clock_timestamp());
  IF public.get_my_rent_notices(renter_id)->>'channel' IS DISTINCT FROM 'in_app'
    OR public.get_my_rent_notices(second_renter)->>'channel' IS DISTINCT FROM 'sms' THEN
    RAISE EXCEPTION 'A matching STOP did not switch the sender to in-app only';
  END IF;
  RESET ROLE;
  RAISE EXCEPTION 'RENT_NOTICE_OWNER_DELIVERY_RESULT pass=3 fail=0';
END
$test$;
