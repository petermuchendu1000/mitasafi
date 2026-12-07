DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  tenant_user uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  other_unit uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  other_renter uuid := gen_random_uuid();
  owned_lease uuid := gen_random_uuid();
  other_lease uuid := gen_random_uuid();
  staged_id uuid;
  other_staged uuid;
  link_id uuid;
  rollback_id uuid;
  payment_id uuid;
  match_payment_id uuid;
  old_payment_id uuid;
  receipt text := 'LRENT00001';
  shared_code text := 'LRENT00002';
  today constant date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  paid_on constant date := today - 1;
  billing_year integer := EXTRACT(YEAR FROM paid_on)::integer;
  billing_month integer := EXTRACT(MONTH FROM paid_on)::integer;
  result jsonb;
  role_name text;
  passes integer := 0;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF has_table_privilege(role_name, 'public.mpesa_inbox', 'INSERT, UPDATE, DELETE, TRUNCATE')
      OR has_any_column_privilege(role_name, 'public.mpesa_inbox', 'INSERT, UPDATE')
      OR has_table_privilege(role_name, 'public.payments', 'INSERT, UPDATE, DELETE, TRUNCATE')
      OR has_any_column_privilege(role_name, 'public.payments', 'INSERT, UPDATE')
      OR has_function_privilege(role_name, 'public.import_landlord_mpesa_rent(uuid,text,numeric,date,text,text,text)', 'EXECUTE') IS DISTINCT FROM (role_name = 'service_role')
      OR has_function_privilege(role_name, 'public.act_on_landlord_mpesa_rent(uuid,uuid,text,uuid,date,integer,integer,boolean,text)', 'EXECUTE') IS DISTINCT FROM (role_name = 'service_role')
      OR has_function_privilege(role_name, 'public.record_landlord_rent_payment(uuid,uuid,numeric,text,text,date,integer,integer,text,text,text)', 'EXECUTE') IS DISTINCT FROM (role_name = 'service_role')
      OR has_function_privilege(role_name, 'public.find_landlord_mpesa_rent_matches(uuid,uuid[])', 'EXECUTE') IS DISTINCT FROM (role_name = 'service_role') THEN
      RAISE EXCEPTION 'A direct rent writer or unauthorized RPC grant exists for %', role_name;
    END IF;
  END LOOP;
  passes := passes + 1;

  INSERT INTO auth.users (id,email) VALUES (owner_id,'rent-match-owner@test.invalid'),
    (other_id,'rent-match-other@test.invalid'),(tenant_user,'rent-match-tenant@test.invalid');
  INSERT INTO public.profiles (id,email) VALUES (owner_id,'rent-match-owner@test.invalid'),
    (other_id,'rent-match-other@test.invalid'),(tenant_user,'rent-match-tenant@test.invalid');
  INSERT INTO public.user_roles (user_id,role,is_active) VALUES
    (owner_id,'landlord',true),(other_id,'landlord',true),(tenant_user,'landlord',false);
  INSERT INTO public.units (id,landlord_id,unit_number,unit_type,monthly_rent,currency) VALUES
    (unit_id,owner_id,'A1','1br',15000,'KES'),(other_unit,other_id,'A1','1br',32000,'KES');
  INSERT INTO public.tenants (id,created_by,full_name,phone) VALUES
    (renter_id,owner_id,'Fixture private renter','+12025550123'),(other_renter,other_id,'Fixture separate renter','+12025550124');
  INSERT INTO public.leases (id,unit_id,tenant_id,landlord_id,start_date,monthly_rent,status) VALUES
    (owned_lease,unit_id,renter_id,owner_id,today-90,15000,'active'),
    (other_lease,other_unit,other_renter,other_id,today-90,32000,'active');

  SET LOCAL ROLE service_role;
  SET LOCAL TIME ZONE 'Pacific/Honolulu';
  BEGIN
    PERFORM public.import_landlord_mpesa_rent(tenant_user,receipt,100,paid_on);
    RAISE EXCEPTION 'Inactive actor could import';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.import_landlord_mpesa_rent(owner_id, '1234567890', 100, paid_on);
    RAISE EXCEPTION 'Digits-only phone-like code was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.import_landlord_mpesa_rent(owner_id, receipt, 'NaN'::numeric, paid_on);
    RAISE EXCEPTION 'Invalid amount was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  result := public.import_landlord_mpesa_rent(owner_id, lower(receipt) || ' ', 14900.75, paid_on, ' A1 ', '12025550123', 'Payer label');
  IF result->>'outcome' IS DISTINCT FROM 'staged' OR result->'payment_id' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Receipt was not safely staged: %', result;
  END IF;
  staged_id := (result->>'inbox_id')::uuid;
  result := public.import_landlord_mpesa_rent(owner_id, receipt, 14900.75, paid_on);
  IF result->>'outcome' IS DISTINCT FROM 'duplicate' OR result->>'inbox_id' IS DISTINCT FROM staged_id::text
    OR public.import_landlord_mpesa_rent(owner_id, receipt, 1, paid_on)->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.import_landlord_mpesa_rent(owner_id, receipt, 14900.75, paid_on - 2)->>'outcome' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Stable, conflicting or normalized imports did not resolve correctly';
  END IF;
  other_staged := (public.import_landlord_mpesa_rent(other_id, receipt, 32000, paid_on)->>'inbox_id')::uuid;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.mpesa_inbox WHERE id = staged_id AND status = 'unmatched'
      AND receipt_date = paid_on AND raw IS NULL AND msisdn IS NULL AND bill_ref = 'A1')
    OR EXISTS (SELECT 1 FROM public.payments WHERE lease_id IN (owned_lease, other_lease)) THEN
    RAISE EXCEPTION 'Staged receipt retained raw/phone data or posted unverified rent';
  END IF;
  passes := passes + 1;

  SET LOCAL ROLE service_role;
  IF public.act_on_landlord_mpesa_rent(other_id, staged_id, 'ignore')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.find_landlord_mpesa_rent_matches(other_id, ARRAY[staged_id]) IS DISTINCT FROM '[]'::jsonb
    OR public.find_landlord_mpesa_rent_matches(owner_id, ARRAY[staged_id,other_staged])->0->>'outcome' IS DISTINCT FROM 'none'
    OR public.act_on_landlord_mpesa_rent(owner_id, staged_id, 'assign', other_lease, paid_on, billing_year, billing_month, true)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.act_on_landlord_mpesa_rent(owner_id, staged_id, 'assign', owned_lease, paid_on - 1, billing_year, billing_month, true)->>'outcome' IS DISTINCT FROM 'date_conflict'
    OR public.act_on_landlord_mpesa_rent(owner_id, staged_id, 'assign', owned_lease, paid_on, billing_year - 1, billing_month, true)->>'outcome' IS DISTINCT FROM 'outside_lease' THEN
    RAISE EXCEPTION 'Cross-owner, date or lease period guard failed';
  END IF;
  BEGIN
    PERFORM public.act_on_landlord_mpesa_rent(owner_id, staged_id, 'assign', owned_lease, paid_on, billing_year, billing_month, false);
    RAISE EXCEPTION 'Unverified staged receipt was posted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF public.act_on_landlord_mpesa_rent(owner_id, staged_id, 'ignore', p_reason => 'A review is needed')->>'outcome' IS DISTINCT FROM 'ignored'
    OR public.act_on_landlord_mpesa_rent(owner_id, staged_id, 'assign', owned_lease, paid_on, billing_year, billing_month, true)->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.act_on_landlord_mpesa_rent(owner_id, staged_id, 'reopen')->>'outcome' IS DISTINCT FROM 'reopened' THEN
    RAISE EXCEPTION 'Ignored rows did not require an explicit reopen';
  END IF;
  result := public.act_on_landlord_mpesa_rent(owner_id, staged_id, 'assign', owned_lease, paid_on, billing_year, billing_month, true);
  IF result->>'outcome' IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'Could not post valid confirmed receipt: %', result; END IF;
  payment_id := (result->>'payment_id')::uuid;
  IF public.act_on_landlord_mpesa_rent(owner_id, staged_id, 'assign', owned_lease, paid_on, billing_year, billing_month, true)->>'outcome' IS DISTINCT FROM 'already_matched'
    OR public.act_on_landlord_mpesa_rent(owner_id, staged_id, 'ignore')->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.act_on_landlord_mpesa_rent(owner_id, staged_id, 'reopen')->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.record_landlord_rent_payment(owner_id, owned_lease, 14900.75, 'rent', 'mpesa', paid_on,
      billing_year, billing_month, p_receipt => receipt)->>'outcome' IS DISTINCT FROM 'duplicate'
    OR public.record_landlord_rent_payment(owner_id, owned_lease, 1, 'rent', 'mpesa', paid_on,
      billing_year, billing_month, p_receipt => receipt)->>'outcome' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Retry, manual duplicate or posted-row mutation was not handled';
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.payments AS pay WHERE pay.lease_id = owned_lease) <> 1
    OR NOT EXISTS (SELECT 1 FROM public.payments AS pay WHERE pay.id = payment_id AND pay.payment_date = paid_on
      AND pay.period_year = billing_year AND pay.period_month = billing_month AND pay.amount = 14900.75 AND pay.confirmed_by = owner_id) THEN
    RAISE EXCEPTION 'Wrong rent ledger record after posting and retry';
  END IF;
  passes := passes + 1;

  INSERT INTO public.payments (lease_id, amount, payment_type, payment_date, payment_method, status, reference_number, period_year, period_month)
  VALUES (owned_lease, 6000, 'rent', paid_on, 'mpesa', 'confirmed', lower(shared_code) || ' ', billing_year, billing_month)
  RETURNING id INTO old_payment_id;
  SET LOCAL ROLE service_role;
  link_id := (public.import_landlord_mpesa_rent(owner_id, shared_code, 6000)->>'inbox_id')::uuid;
  result := public.find_landlord_mpesa_rent_matches(owner_id, ARRAY[link_id,other_staged]);
  IF result IS DISTINCT FROM jsonb_build_array(jsonb_build_object('inbox_id', link_id, 'outcome', 'exact',
      'lease_id', owned_lease, 'payment_date', paid_on, 'period_year', billing_year, 'period_month', billing_month)) THEN
    RAISE EXCEPTION 'Exact match discovery was absent or over-disclosed: %', result;
  END IF;
  IF public.act_on_landlord_mpesa_rent(owner_id, link_id, 'assign', owned_lease, paid_on, billing_year, billing_month, true)->>'outcome' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Existing receipt should be linked rather than posted again';
  END IF;
  result := public.act_on_landlord_mpesa_rent(owner_id, link_id, 'link_existing', p_verified => true);
  match_payment_id := (result->>'payment_id')::uuid;
  IF result->>'outcome' IS DISTINCT FROM 'linked' OR match_payment_id IS DISTINCT FROM old_payment_id THEN
    RAISE EXCEPTION 'Could not link the unambiguous legacy reference: %', result;
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.id = old_payment_id AND p.reference_number = lower(shared_code) || ' '
      AND p.mpesa_receipt IS NULL AND p.period_year = billing_year AND p.period_month = billing_month) THEN
    RAISE EXCEPTION 'Link rewrote a historical payment';
  END IF;
  passes := passes + 1;

  INSERT INTO public.payments (lease_id, amount, payment_type, payment_date, payment_method, status, mpesa_receipt) VALUES
    (owned_lease, 500, 'rent', paid_on, 'mpesa', 'confirmed', 'LRENT00003'),
    (owned_lease, 500, 'rent', paid_on, 'mpesa', 'confirmed', ' lrent00003 '),
    (owned_lease, 800, 'rent', paid_on, 'mpesa', 'reversed', 'LRENT00004');
  SET LOCAL ROLE service_role;
  link_id := (public.import_landlord_mpesa_rent(owner_id, 'LRENT00003', 500, paid_on)->>'inbox_id')::uuid;
  IF public.act_on_landlord_mpesa_rent(owner_id, link_id, 'link_existing', p_verified => true)->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.find_landlord_mpesa_rent_matches(owner_id, ARRAY[link_id])->0->>'outcome' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Multiple matching historical receipts must stay untouched';
  END IF;
  link_id := (public.import_landlord_mpesa_rent(owner_id, 'LRENT00004', 800, paid_on)->>'inbox_id')::uuid;
  IF public.act_on_landlord_mpesa_rent(owner_id, link_id, 'link_existing', p_verified => true)->>'outcome' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Reversed money was accepted as confirmed rent';
  END IF;
  rollback_id := (public.import_landlord_mpesa_rent(owner_id, 'LRENT00005', 1500, paid_on)->>'inbox_id')::uuid;
  RESET ROLE;
  ALTER TABLE public.mpesa_inbox ADD CONSTRAINT rent_test_rollback CHECK (trans_id <> 'LRENT00005' OR status <> 'matched');
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.act_on_landlord_mpesa_rent(owner_id, rollback_id, 'assign', owned_lease, paid_on, billing_year, billing_month, true);
    RAISE EXCEPTION 'Fixture did not force a failure on the second write';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.payments WHERE mpesa_receipt = 'LRENT00005')
    OR NOT EXISTS (SELECT 1 FROM public.mpesa_inbox WHERE id = rollback_id AND status = 'unmatched' AND matched_payment_id IS NULL) THEN
    RAISE EXCEPTION 'A failed link left a money record or changed the review queue';
  END IF;
  passes := passes + 1;

  SET LOCAL ROLE service_role;
  link_id := (public.import_landlord_mpesa_rent(owner_id, 'LRENT00006', 2500, paid_on - 1)->>'inbox_id')::uuid;
  IF public.record_landlord_rent_payment(owner_id, owned_lease, 2500, 'rent', 'mpesa', paid_on,
      billing_year, billing_month, p_receipt => 'LRENT00006')->>'outcome' IS DISTINCT FROM 'conflict'
    OR public.act_on_landlord_mpesa_rent(owner_id, link_id, 'ignore')->>'outcome' IS DISTINCT FROM 'ignored' THEN
    RAISE EXCEPTION 'Manual correction bypassed an unresolved pasted entry';
  END IF;
  result := public.record_landlord_rent_payment(owner_id, owned_lease, 2500, 'rent', 'mpesa', paid_on,
      billing_year, billing_month, p_receipt => 'LRENT00006');
  IF result->>'outcome' IS DISTINCT FROM 'recorded'
    OR public.record_landlord_rent_payment(owner_id, owned_lease, 2500, 'rent', 'mpesa', paid_on,
      billing_year, billing_month, p_receipt => 'LRENT00006')->>'outcome' IS DISTINCT FROM 'duplicate' THEN
    RAISE EXCEPTION 'Ignoring an erroneous paste did not permit one unambiguous manual correction: %', result;
  END IF;
  IF public.act_on_landlord_mpesa_rent(owner_id, link_id, 'reopen')->>'outcome' IS DISTINCT FROM 'reopened' THEN
    RAISE EXCEPTION 'An ignored receipt could not be reopened after a manual correction';
  END IF;
  IF public.find_landlord_mpesa_rent_matches(owner_id, ARRAY[link_id])->0->>'outcome' IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'The reopened receipt concealed its conflict with the original payment';
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.payments WHERE mpesa_receipt = 'LRENT00006') <> 1
    OR NOT EXISTS (SELECT 1 FROM public.mpesa_inbox WHERE id = link_id AND receipt_date = paid_on - 1 AND matched_payment_id IS NULL) THEN
    RAISE EXCEPTION 'A manual correction discarded source evidence or credited twice';
  END IF;
  passes := passes + 1;

  RAISE EXCEPTION 'LANDLORD_RENT_RECONCILIATION_RESULT pass=% fail=0', passes;
END;
$test$;
