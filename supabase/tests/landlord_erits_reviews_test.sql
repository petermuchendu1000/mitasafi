DO $test$
DECLARE
  owner_fixture uuid := gen_random_uuid();
  other_fixture uuid := gen_random_uuid();
  tenant_fixture uuid := gen_random_uuid();
  unit_fixture uuid := gen_random_uuid();
  zero_unit uuid := gen_random_uuid();
  foreign_unit uuid := gen_random_uuid();
  lease_fixture uuid := gen_random_uuid();
  first_id uuid;
  second_id uuid;
  first_revision text;
  second_revision text;
  view_data jsonb;
  saved jsonb;
  current_month constant date := date_trunc('month',statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  paid_month constant date := (current_month - interval '1 month')::date;
  bill_month constant date := (current_month - interval '2 months')::date;
  bill_year constant int := extract(year FROM bill_month);
  bill_number constant int := extract(month FROM bill_month);
  property_scope text := 'unit:' || unit_fixture;
  zero_scope text := 'unit:' || zero_unit;
  foreign_scope text := 'unit:' || foreign_unit;
  checks integer := 0;
BEGIN
  IF has_table_privilege('service_role','public.landlord_erits_reviews','SELECT,INSERT,UPDATE,DELETE')
    OR has_function_privilege('authenticated','public.save_landlord_erits_review(uuid,date,text,text)','EXECUTE')
    OR has_function_privilege('anon','public.export_landlord_erits_review(uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Review evidence was exposed outside the scoped RPC';
  END IF;

  INSERT INTO auth.users (id,email) VALUES (owner_fixture,'rental-review-owner@test.invalid'),(other_fixture,'rental-review-other@test.invalid');
  INSERT INTO public.profiles (id,email) SELECT id,email FROM auth.users WHERE id IN (owner_fixture,other_fixture);
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES (owner_fixture,'landlord',true),(other_fixture,'landlord',true);
  INSERT INTO public.tenants (id,created_by,full_name,phone) VALUES (tenant_fixture,owner_fixture,'Rental review fixture','+12025550161');
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency) VALUES
    (unit_fixture,owner_fixture,'R6','1br',1400,'KES'),(zero_unit,owner_fixture,'R7','1br',1200,'KES'),
    (foreign_unit,other_fixture,'B4','1br',600,'KES');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status) VALUES
    (lease_fixture,unit_fixture,tenant_fixture,owner_fixture,bill_month-10,1400,'active');
  INSERT INTO public.rent_bills (lease_id,landlord_id,tenant_id,unit_id,period_start,due_on,grace_ends_on,amount,currency)
  VALUES (lease_fixture,owner_fixture,tenant_fixture,unit_fixture,bill_month,bill_month+4,bill_month+7,1400,'KES');
  INSERT INTO public.payments (lease_id,amount,payment_date,status,payment_type,payment_method,period_year,period_month)
  VALUES (lease_fixture,901.35,paid_month+6,'confirmed','rent','cash',bill_year,bill_number);

  SET LOCAL ROLE service_role;
  IF public.get_landlord_erits_review(owner_fixture,paid_month,foreign_scope) IS NOT NULL
    OR public.get_landlord_erits_review(owner_fixture,current_month,foreign_scope) IS NOT NULL
    OR public.get_landlord_erits_review(owner_fixture,current_month,property_scope)->>'state' IS DISTINCT FROM 'open'
    OR public.save_landlord_erits_review(owner_fixture,current_month,property_scope,repeat('a',64))->>'outcome' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'Review recognized an unowned property or allowed saving an open month';
  END IF;
  view_data := public.get_landlord_erits_review(owner_fixture,paid_month,property_scope);
  first_revision := view_data->>'revision';
  IF view_data->>'state' IS DISTINCT FROM 'ready' OR first_revision IS NULL
    OR (view_data->>'received')::numeric IS DISTINCT FROM 901.35 OR view_data->>'count' IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'Review did not read the exact selected source evidence: %',view_data;
  END IF;
  IF (public.get_landlord_erits_review(owner_fixture,paid_month,zero_scope)->>'received')::numeric IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'A valid property without records could not be reviewed';
  END IF;
  saved := public.save_landlord_erits_review(owner_fixture,paid_month,property_scope,first_revision);
  first_id := (saved->>'id')::uuid;
  IF saved->>'outcome' IS DISTINCT FROM 'saved' OR first_id IS NULL THEN RAISE EXCEPTION 'Initial save failed: %',saved; END IF;
  IF public.save_landlord_erits_review(owner_fixture,paid_month,property_scope,first_revision)->>'id' IS DISTINCT FROM first_id::text
    OR public.export_landlord_erits_review(other_fixture,first_id) IS NOT NULL THEN
    RAISE EXCEPTION 'Review retry was duplicated or a foreign landlord could export it';
  END IF;
  checks := checks + 1;
  RESET ROLE;

  INSERT INTO public.payments (lease_id,amount,payment_date,status,payment_type,payment_method,period_year,period_month)
  VALUES (lease_fixture,56.20,paid_month+8,'confirmed','rent','cash',bill_year,bill_number);
  SET LOCAL ROLE service_role;
  view_data := public.get_landlord_erits_review(owner_fixture,paid_month,property_scope);
  second_revision := view_data->>'revision';
  IF second_revision IS NULL OR second_revision = first_revision
    OR view_data->'versions'->0->>'current' IS DISTINCT FROM 'false'
    OR view_data->'versions'->0->>'flagged' IS DISTINCT FROM '1'
    OR view_data->'versions'->0->>'unresolved' IS DISTINCT FROM '0'
    OR view_data->'versions'->0->>'excluded' IS DISTINCT FROM '0'
    OR public.save_landlord_erits_review(owner_fixture,paid_month,property_scope,repeat('b',64))->>'outcome' IS DISTINCT FROM 'changed' THEN
    RAISE EXCEPTION 'A late receipt did not invalidate the old review preview: %',view_data;
  END IF;
  saved := public.save_landlord_erits_review(owner_fixture,paid_month,property_scope,second_revision);
  second_id := (saved->>'id')::uuid;
  IF second_id IS NULL OR second_id = first_id THEN RAISE EXCEPTION 'A changed review was not versioned: %',saved; END IF;
  view_data := public.export_landlord_erits_review(owner_fixture,first_id);
  IF view_data->>'scope' IS DISTINCT FROM property_scope OR (view_data->'totals'->>'received')::numeric IS DISTINCT FROM 901.35
    OR jsonb_array_length(view_data->'rows') IS DISTINCT FROM 1 OR jsonb_array_length(view_data->'properties') IS DISTINCT FROM 1
    OR (public.export_landlord_erits_review(owner_fixture,second_id)->'totals'->>'received')::numeric IS DISTINCT FROM 957.55 THEN
    RAISE EXCEPTION 'A repeat review rewrote the first version or returned evidence beyond the selected property: %',view_data;
  END IF;
  checks := checks + 1;
  RESET ROLE;

  BEGIN
    UPDATE public.landlord_erits_reviews SET report = '{}'::jsonb WHERE id = first_id;
    RAISE EXCEPTION 'Privileged update rewrote snapshot evidence';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  checks := checks + 1;

  RAISE EXCEPTION 'LANDLORD_ERITS_REVIEWS_RESULT pass=% fail=0',checks;
END
$test$;
