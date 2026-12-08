DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  other_tenant uuid := gen_random_uuid();
  building_id uuid := gen_random_uuid();
  empty_building_id uuid := gen_random_uuid();
  foreign_building_id uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  standalone_id uuid := gen_random_uuid();
  foreign_unit_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  standalone_lease uuid := gen_random_uuid();
  foreign_lease uuid := gen_random_uuid();
  bill_id uuid := gen_random_uuid();
  proof_payment uuid := gen_random_uuid();
  bill_payment uuid := gen_random_uuid();
  legacy_payment uuid := gen_random_uuid();
  mismatch_payment uuid := gen_random_uuid();
  proof_attempt uuid := gen_random_uuid();
  mismatch_attempt uuid := gen_random_uuid();
  channel_id uuid := gen_random_uuid();
  bank_id uuid := gen_random_uuid();
  paybill_id uuid := gen_random_uuid();
  current_month constant date := date_trunc('month',statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  cash_month constant date := (current_month - interval '1 month')::date;
  previous_month constant date := (cash_month - interval '1 month')::date;
  rent_month constant date := (cash_month - interval '2 months')::date;
  rent_y constant integer := extract(year FROM rent_month);
  rent_m constant integer := extract(month FROM rent_month);
  prior_y constant integer := extract(year FROM previous_month);
  prior_m constant integer := extract(month FROM previous_month);
  result jsonb;
  full_export jsonb;
  groups integer := 0;
BEGIN
  IF NOT has_function_privilege('service_role','public.get_landlord_erits_collections(uuid,date,integer,integer,text)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.export_landlord_erits_collections(uuid,date,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.get_landlord_erits_collections(uuid,date,integer,integer,text)','EXECUTE')
    OR has_function_privilege('anon','public.export_landlord_erits_collections(uuid,date,text)','EXECUTE')
    OR has_function_privilege('service_role','public.landlord_erits_collection_rows(uuid,date,text)','EXECUTE')
    OR has_function_privilege('service_role','public.landlord_erits_properties(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Cash worksheet grants are too broad or unavailable';
  END IF;
  groups := groups + 1;

  INSERT INTO auth.users (id,email) VALUES (owner_id,'erits-owner@test.invalid'),
    (other_owner,'erits-foreign@test.invalid'),(renter_id,'erits-renter@test.invalid');
  INSERT INTO public.profiles (id,email) SELECT id,email FROM auth.users WHERE id IN (owner_id,other_owner,renter_id);
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (owner_id,'landlord',true),(other_owner,'landlord',true);
  INSERT INTO public.tenants (id,created_by,user_id,full_name,phone)
    VALUES (tenant_id,owner_id,renter_id,'Test renter','+12025550129'),
      (other_tenant,other_owner,NULL,'Foreign renter','+12025550130');
  INSERT INTO public.buildings (id,landlord_id,name,building_type,address,area)
    VALUES (building_id,owner_id,'Kifaru Court','apartment','Sample address','Sample area'),
      (empty_building_id,owner_id,'Empty Court','apartment','Sample address','Sample area'),
      (foreign_building_id,other_owner,'Private Court','apartment','Sample address','Sample area');
  INSERT INTO public.units (id,landlord_id,building_id,unit_number,unit_type,monthly_rent,currency)
    VALUES (unit_id,owner_id,building_id,'C12','1br',1000,'USD'),
      (standalone_id,owner_id,NULL,'Garden annex','1br',1000,'KES'),
      (foreign_unit_id,other_owner,foreign_building_id,'Hidden apartment','1br',1000,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,end_date,monthly_rent,status)
    VALUES (lease_id,unit_id,tenant_id,owner_id,rent_month-2,cash_month-1,1000,'expired'),
      (standalone_lease,standalone_id,tenant_id,owner_id,rent_month-2,NULL,1000,'active'),
      (foreign_lease,foreign_unit_id,other_tenant,other_owner,rent_month-2,NULL,1000,'active');
  INSERT INTO public.rent_bills (id,landlord_id,tenant_id,lease_id,unit_id,period_start,due_on,grace_ends_on,amount,currency,issued_at)
    VALUES (bill_id,owner_id,tenant_id,lease_id,unit_id,rent_month,rent_month+4,rent_month+7,1000,'KES',rent_month::timestamptz);
  INSERT INTO public.landlord_palpluss_channels (landlord_id,channel_id,enabled,verified_at)
    VALUES (owner_id,channel_id,true,rent_month::timestamptz);
  INSERT INTO public.rent_settlement_sources (id,landlord_id,channel_id,kind,label,enabled,verified_at,accept_from)
    VALUES (bank_id,owner_id,channel_id,'bank','Fixture bank',true,statement_timestamp(),cash_month),
      (paybill_id,owner_id,channel_id,'paybill','Fixture Paybill',true,statement_timestamp(),cash_month);

  INSERT INTO public.payments (id,lease_id,amount,payment_date,status,payment_type,payment_method,period_year,period_month,mpesa_receipt)
    VALUES
      (proof_payment,lease_id,321.50,cash_month+2,'confirmed','rent','mpesa',rent_y,rent_m,'ERITSPROOF'),
      (bill_payment,lease_id,100,cash_month+5,'confirmed','rent','cash',rent_y,rent_m,NULL),
      (legacy_payment,standalone_lease,75,cash_month+5,'confirmed','rent','bank',prior_y,prior_m,NULL),
      (mismatch_payment,lease_id,200,cash_month+5,'confirmed','rent','mpesa',rent_y,rent_m,'ERITSDISAG'),
      (gen_random_uuid(),lease_id,900,cash_month+5,'confirmed','rent','cash',prior_y,prior_m,NULL),
      (gen_random_uuid(),standalone_lease,1000,cash_month+5,'confirmed','rent','cash',NULL,NULL,NULL),
      (gen_random_uuid(),standalone_lease,-10,cash_month+5,'confirmed','rent','cash',prior_y,prior_m,NULL),
      (gen_random_uuid(),standalone_lease,300,cash_month+5,'pending','rent','cash',prior_y,prior_m,NULL),
      (gen_random_uuid(),standalone_lease,50,cash_month+5,'reversed','rent','cash',prior_y,prior_m,NULL),
      (gen_random_uuid(),standalone_lease,2000,cash_month+5,'confirmed','deposit','cash',NULL,NULL,NULL),
      (gen_random_uuid(),standalone_lease,2000,cash_month+5,'confirmed','late_fee','cash',prior_y,prior_m,NULL),
      (gen_random_uuid(),standalone_lease,2000,cash_month+5,'confirmed','deposit_refund','cash',NULL,NULL,NULL),
      (gen_random_uuid(),standalone_lease,15,previous_month+1,'confirmed','rent','bank',rent_y,rent_m,NULL),
      (gen_random_uuid(),foreign_lease,9999,cash_month+5,'confirmed','rent','cash',prior_y,prior_m,NULL);
  INSERT INTO public.tenant_rent_payment_attempts (id,merchant_reference,lease_id,actor_id,landlord_id,channel_id,
    period_year,period_month,amount,status,provider_transaction_id,receipt,payment_id,bill_id,review_reason)
    VALUES (proof_attempt,'R000000000A1',lease_id,renter_id,owner_id,channel_id,rent_y,rent_m,321.50,
      'paid',gen_random_uuid(),'ERITSPROOF',proof_payment,bill_id,'unexpected_reversal'),
      (mismatch_attempt,'R000000000A2',lease_id,renter_id,owner_id,channel_id,rent_y,rent_m,200,
      'paid',gen_random_uuid(),'ERITSDISAG',mismatch_payment,bill_id,NULL);
  INSERT INTO public.tenant_rent_receipts (attempt_id,bill_id,payment_id,period_year,period_month,amount,currency,receipt,paid_on,verified_at)
    VALUES (proof_attempt,bill_id,proof_payment,rent_y,rent_m,321.50,'KES','ERITSPROOF',cash_month+2,statement_timestamp()),
      (mismatch_attempt,bill_id,mismatch_payment,rent_y,rent_m,200,'KES','ERITSDISAG',cash_month+6,statement_timestamp());

  SET LOCAL ROLE service_role;
  IF public.ingest_rent_settlement_entry(bank_id,'BANK-ERITS-1',cash_month+3,321.50,'KES','ERITSPROOF')->>'outcome' IS DISTINCT FROM 'accepted'
    OR public.ingest_rent_settlement_entry(paybill_id,'PAYBILL-ERITS-1',cash_month+4,321.50,'KES','ERITSPROOF')->>'outcome' IS DISTINCT FROM 'accepted' THEN
    RAISE EXCEPTION 'Synthetic duplicate settlement evidence was not recorded';
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.rent_settlement_matches WHERE attempt_id = proof_attempt) <> 2 THEN
    RAISE EXCEPTION 'Expected both bank and Paybill evidence for one cash receipt';
  END IF;
  SET LOCAL ROLE service_role;
  IF public.get_landlord_erits_collections(owner_id,rent_month)->>'count' IS DISTINCT FROM '0'
    OR public.get_landlord_erits_collections(owner_id,previous_month)->'totals'->>'received' IS DISTINCT FROM '15.00' THEN
    RAISE EXCEPTION 'Worksheet used billed month or posting date for recognized cash';
  END IF;
  result := public.get_landlord_erits_collections(owner_id,cash_month);
  IF result->>'month' IS DISTINCT FROM cash_month::text OR result->>'count' IS DISTINCT FROM '3'
    OR (result->'totals'->>'received')::numeric IS DISTINCT FROM 496.50
    OR (result->'totals'->>'palpluss')::numeric IS DISTINCT FROM 321.50
    OR (result->'totals'->>'ledger')::numeric IS DISTINCT FROM 175
    OR result->'totals'->>'flagged' IS DISTINCT FROM '2'
    OR result->'totals'->>'excluded' IS DISTINCT FROM '4'
    OR result->'totals'->>'unresolved' IS DISTINCT FROM '2'
    OR jsonb_array_length(result->'rows') IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'Gross cash, channels, exceptions or duplicates were incorrect: %',result;
  END IF;
  groups := groups + 1;

  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(result->'rows') AS row
      WHERE row->>'id' = proof_payment::text AND row->>'source' = 'palpluss'
        AND row->>'currency_basis' = 'palpluss' AND row->>'period' = to_char(rent_month,'YYYY-MM')
        AND row->>'received_on' = (cash_month+2)::text AND row->>'needs_review' = 'true')
    OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(result->'rows') AS row
      WHERE row->>'id' = bill_payment::text AND row->>'currency_basis' = 'bill' AND row->>'needs_review' = 'false')
    OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(result->'rows') AS row
      WHERE row->>'id' = legacy_payment::text AND row->>'currency_basis' = 'legacy_unit' AND row->>'needs_review' = 'true')
    OR result::text LIKE '%ERITSPROOF%' OR result::text LIKE '%Private Court%' THEN
    RAISE EXCEPTION 'Evidence precedence or private fields were incorrect: %',result;
  END IF;
  groups := groups + 1;

  full_export := public.export_landlord_erits_collections(owner_id,cash_month,'building:' || building_id);
  IF full_export->>'scope' IS DISTINCT FROM 'building:' || building_id
    OR full_export->>'count' IS DISTINCT FROM '2' OR jsonb_array_length(full_export->'properties') <> 3
    OR (full_export->'totals'->>'received')::numeric IS DISTINCT FROM 421.50
    OR full_export IS DISTINCT FROM public.get_landlord_erits_collections(owner_id,cash_month,25,0,'building:' || building_id)
    OR public.get_landlord_erits_collections(owner_id,cash_month,1,1,'building:' || building_id)->'rows'->0
      IS DISTINCT FROM full_export->'rows'->1
    OR public.export_landlord_erits_collections(owner_id,cash_month,'unit:' || standalone_id)->>'count' IS DISTINCT FROM '1'
    OR public.export_landlord_erits_collections(owner_id,cash_month,'building:' || empty_building_id)->>'count' IS DISTINCT FROM '0'
    OR public.export_landlord_erits_collections(owner_id,cash_month,'building:' || foreign_building_id) IS NOT NULL
    OR public.export_landlord_erits_collections(owner_id,cash_month,'unit:' || unit_id) IS NOT NULL
    OR public.export_landlord_erits_collections(owner_id,cash_month,'malformed') IS NOT NULL
    OR public.export_landlord_erits_collections(other_owner,cash_month)->>'count' IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'Property ownership, empty draft, report/export basis, or pagination were incorrect: %',full_export;
  END IF;
  groups := groups + 1;

  BEGIN
    PERFORM public.export_landlord_erits_collections(renter_id,cash_month);
    RAISE EXCEPTION 'A renter could export landlord income';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.get_landlord_erits_collections(owner_id,cash_month+1);
    RAISE EXCEPTION 'An invalid reporting month was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  RESET ROLE;
  groups := groups + 1;

  -- Test anomalous data independently from normal portfolio write paths.
  UPDATE public.units SET building_id = foreign_building_id WHERE id = standalone_id;
  SET LOCAL ROLE service_role;
  result := public.get_landlord_erits_collections(owner_id,cash_month);
  IF result->>'count' IS DISTINCT FROM '2' OR result->'totals'->>'excluded' IS DISTINCT FROM '5'
    OR result::text LIKE '%Garden annex%' OR result::text LIKE '%Private Court%' THEN
    RAISE EXCEPTION 'A cross-owner unit/building link was included or disclosed: %',result;
  END IF;
  RESET ROLE;
  groups := groups + 1;

  UPDATE public.units SET building_id = NULL WHERE id = standalone_id;
  INSERT INTO public.payments (lease_id,amount,payment_date,status,payment_type,payment_method,period_year,period_month,
    mpesa_receipt,reference_number)
  VALUES (standalone_lease,400,cash_month+8,'confirmed','rent','mpesa',rent_y,rent_m,' DUPEERITS1 ',NULL),
    (lease_id,400,previous_month+8,'confirmed','rent','mpesa',rent_y,rent_m,NULL,'dupeerits1'),
    (standalone_lease,321.50,cash_month+8,'confirmed','rent','mpesa',prior_y,prior_m,NULL,'eritsproof'),
    (standalone_lease,321.50,previous_month+8,'confirmed','rent','mpesa',prior_y,prior_m,' eritsproof ',NULL),
    (foreign_lease,411,cash_month+8,'confirmed','rent','mpesa',prior_y,prior_m,'DUPEERITS1',NULL);
  SET LOCAL ROLE service_role;
  result := public.get_landlord_erits_collections(owner_id,cash_month);
  IF result->>'count' IS DISTINCT FROM '3' OR (result->'totals'->>'received')::numeric IS DISTINCT FROM 496.50
    OR result->'totals'->>'excluded' IS DISTINCT FROM '6'
    OR public.get_landlord_erits_collections(owner_id,previous_month)->'totals'->>'excluded' IS DISTINCT FROM '2'
    OR public.get_landlord_erits_collections(other_owner,cash_month)->>'count' IS DISTINCT FROM '2' THEN
    RAISE EXCEPTION 'Duplicate receipts across months and properties inflated cash or contaminated another owner: %',result;
  END IF;
  RESET ROLE;
  groups := groups + 1;

  INSERT INTO public.payments (lease_id,amount,payment_date,status,payment_type,payment_method,period_year,period_month)
    SELECT lease_id,1,cash_month+7,'confirmed','rent','cash',rent_y,rent_m FROM generate_series(1,19999);
  SET LOCAL ROLE service_role;
  IF public.export_landlord_erits_collections(owner_id,cash_month,'building:' || building_id)
    IS DISTINCT FROM '{"too_large":true}'::jsonb
    OR public.get_landlord_erits_collections(owner_id,cash_month,1,0,'building:' || building_id)->>'count' IS DISTINCT FROM '20001' THEN
    RAISE EXCEPTION 'Oversized exports must stop without silently truncating the worksheet';
  END IF;
  RESET ROLE;
  groups := groups + 1;

  RAISE EXCEPTION 'RENT_ERITS_COLLECTIONS_RESULT pass=% fail=0',groups;
END
$test$;
