DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  second_owner uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  channel_id uuid := gen_random_uuid();
  bank_id uuid := gen_random_uuid();
  paybill_id uuid := gen_random_uuid();
  first_attempt uuid := gen_random_uuid();
  second_attempt uuid := gen_random_uuid();
  first_payment uuid := gen_random_uuid();
  second_payment uuid := gen_random_uuid();
  current_month constant date := date_trunc('month',statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  paid_month constant date := (current_month - interval '2 months')::date;
  posted_month constant date := (current_month - interval '1 month')::date;
  year_num constant int := extract(year FROM paid_month);
  month_num constant int := extract(month FROM paid_month);
  result jsonb;
  saved jsonb;
  groups integer := 0;
BEGIN
  IF has_function_privilege('authenticated','public.close_rent_settlement_months(integer)','EXECUTE')
    OR has_function_privilege('authenticated','public.export_landlord_rent_settlements(uuid,date)','EXECUTE')
    OR has_table_privilege('service_role','public.rent_settlement_month_snapshots','SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'Monthly snapshot/export grants were too broad';
  END IF;
  INSERT INTO auth.users (id,email) VALUES (owner_id,'snapshot-owner@test.invalid'),
    (second_owner,'snapshot-other@test.invalid'),(renter_id,'snapshot-renter@test.invalid');
  INSERT INTO public.profiles (id,email) SELECT id,email FROM auth.users WHERE id IN(owner_id,second_owner,renter_id);
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (owner_id,'landlord',true),(second_owner,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone) VALUES (tenant_id,owner_id,renter_id,'Snapshot fixture','+12025550184');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency) VALUES (unit_id,owner_id,'S1','1br',1000,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status)
    VALUES (lease_id,unit_id,tenant_id,owner_id,paid_month-2,1000,'active');
  INSERT INTO public.landlord_palpluss_channels (landlord_id,channel_id,enabled,verified_at)
    VALUES (owner_id,channel_id,true,paid_month::timestamptz);
  INSERT INTO public.rent_settlement_sources (id,landlord_id,channel_id,kind,label,enabled,verified_at,accept_from)
    VALUES (bank_id,owner_id,channel_id,'bank','Bank fixture',true,statement_timestamp(),paid_month),
      (paybill_id,owner_id,channel_id,'paybill','Paybill fixture',true,statement_timestamp(),paid_month);
  INSERT INTO public.payments (id,lease_id,amount,payment_date,status,payment_type,payment_method,period_year,period_month,mpesa_receipt)
    VALUES (first_payment,lease_id,721.50,paid_month+3,'confirmed','rent','mpesa',year_num,month_num,'CLOSETEST1');
  INSERT INTO public.tenant_rent_payment_attempts (id,merchant_reference,lease_id,actor_id,landlord_id,channel_id,
    period_year,period_month,amount,status,provider_transaction_id,receipt,payment_id)
    VALUES (first_attempt,'R000000000AB',lease_id,renter_id,owner_id,channel_id,year_num,month_num,721.50,'paid',gen_random_uuid(),'CLOSETEST1',first_payment);
  INSERT INTO public.tenant_rent_receipts (attempt_id,payment_id,period_year,period_month,amount,currency,receipt,paid_on,verified_at)
    VALUES (first_attempt,first_payment,year_num,month_num,721.50,'KES','CLOSETEST1',paid_month+3,statement_timestamp());

  SET LOCAL ROLE service_role;
  PERFORM public.ingest_rent_settlement_entry(paybill_id,'PAYBILL-1',paid_month+4,721.50,'KES','CLOSETEST1');
  IF public.close_rent_settlement_months(25)->>'closed' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'A Paybill posting was treated as bank evidence';
  END IF;
  PERFORM public.ingest_rent_settlement_entry(bank_id,'BANK-1',posted_month+3,721.50,'KES','CLOSETEST1');
  IF public.close_rent_settlement_months(25)->>'closed' IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'A fully matched past collection month was not snapshotted';
  END IF;
  result := public.get_landlord_rent_settlements(owner_id,paid_month);
  saved := result->'snapshot';
  IF saved->>'payments' IS DISTINCT FROM '1' OR (saved->>'collected')::numeric IS DISTINCT FROM 721.50
    OR public.close_rent_settlement_months(25)->>'closed' IS DISTINCT FROM '0' THEN
    RAISE EXCEPTION 'Collection snapshot was not exact and idempotent: %', saved;
  END IF;
  IF public.export_landlord_rent_settlements(owner_id,paid_month)->'rows'->0->>'included_in_snapshot' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'The export cannot identify the original captured member';
  END IF;
  groups := groups + 1;

  result := public.export_landlord_rent_settlements(owner_id,posted_month);
  IF jsonb_array_length(result->'rows') <> 1 OR result->'rows'->0->>'record_type' IS DISTINCT FROM 'statement_entry'
    OR result->'rows'->0->>'bank_posted_on' IS DISTINCT FROM (posted_month+3)::text
    OR result->'rows'->0->>'paid_on' IS DISTINCT FROM (paid_month+3)::text
    OR result::text LIKE '%BANK-1%' OR result::text LIKE '%snapshot-renter%' THEN
    RAISE EXCEPTION 'CSV data mixed dates or disclosed feed-private evidence';
  END IF;
  IF public.export_landlord_rent_settlements(second_owner,posted_month)->'rows' IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'A foreign landlord could export statement records';
  END IF;
  BEGIN
    PERFORM public.export_landlord_rent_settlements(renter_id,posted_month);
    RAISE EXCEPTION 'A renter could export through the owner path';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  groups := groups + 1;
  RESET ROLE;

  INSERT INTO public.payments (id,lease_id,amount,payment_date,status,payment_type,payment_method,period_year,period_month,mpesa_receipt)
    VALUES (second_payment,lease_id,100,paid_month+6,'confirmed','rent','mpesa',year_num,month_num,'CLOSETEST2');
  INSERT INTO public.tenant_rent_payment_attempts (id,merchant_reference,lease_id,actor_id,landlord_id,channel_id,
    period_year,period_month,amount,status,provider_transaction_id,receipt,payment_id)
    VALUES (second_attempt,'R000000000AC',lease_id,renter_id,owner_id,channel_id,year_num,month_num,100,'paid',gen_random_uuid(),'CLOSETEST2',second_payment);
  INSERT INTO public.tenant_rent_receipts (attempt_id,payment_id,period_year,period_month,amount,currency,receipt,paid_on,verified_at)
    VALUES (second_attempt,second_payment,year_num,month_num,100,'KES','CLOSETEST2',paid_month+6,statement_timestamp());
  SET LOCAL ROLE service_role;
  result := public.get_landlord_rent_settlements(owner_id,paid_month);
  IF result->'snapshot' IS DISTINCT FROM saved OR result->'totals'->>'payments' IS DISTINCT FROM '2'
    OR (result->'totals'->>'collected')::numeric IS DISTINCT FROM 821.50 THEN
    RAISE EXCEPTION 'Late verified payment silently rewrote history or was not in the live report';
  END IF;
  groups := groups + 1;
  RESET ROLE;

  RAISE EXCEPTION 'RENT_SETTLEMENT_SNAPSHOTS_RESULT pass=% fail=0',groups;
END
$test$;
