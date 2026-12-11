DO $$
DECLARE
  helper constant text := 'public.account_export_landlord(uuid,timestamptz,timestamptz)';
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  requester uuid := gen_random_uuid();
  building_id uuid := gen_random_uuid();
  other_building_id uuid := gen_random_uuid();
  first_unit_id uuid := '005f61dc-bdae-4c73-becb-629b4d74a034';
  second_unit_id uuid := '105f61dc-bdae-4c73-becb-629b4d74a034';
  other_unit_id uuid := gen_random_uuid();
  listing_id uuid := gen_random_uuid();
  mismatched_listing_id uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  mismatched_lease_id uuid := gen_random_uuid();
  archive jsonb;
  bounded jsonb;
  foreign_links jsonb;
  staff_can_see_building boolean;
  start_at constant timestamptz := '2025-02-02T00:00:00+03:00';
  until_at constant timestamptz := '2025-02-03T00:00:00+03:00';
  checked int := 0;
BEGIN
  IF has_function_privilege('anon', helper, 'EXECUTE')
    OR has_function_privilege('authenticated', helper, 'EXECUTE')
    OR has_function_privilege('service_role', helper, 'EXECUTE') THEN
    RAISE EXCEPTION 'Landlord archive builder is directly accessible';
  END IF;
  checked := checked + 1;

  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users(id, email) VALUES
    (owner_id, 'archive-landlord@test.invalid'),
    (other_id, 'archive-other-landlord@test.invalid'),
    (requester, 'archive-staff@test.invalid');
  UPDATE auth.users SET phone = '254700900002', phone_confirmed_at = now() - interval '1 day'
  WHERE id = requester;
  INSERT INTO public.profiles(id, email, full_name, phone) VALUES
    (owner_id, 'archive-landlord@test.invalid', 'Archive Landlord', NULL),
    (other_id, 'archive-other-landlord@test.invalid', 'Other Archive Landlord', NULL),
    (requester, 'archive-staff@test.invalid', 'Archive Staff', '+254700900002');
  INSERT INTO public.landlord_settings(landlord_id, marketing_sms_opt_in)
    VALUES (owner_id, true), (other_id, false);
  INSERT INTO public.buildings(id, landlord_id, name, address, area, building_type, total_floors,
    bank_details, access_instructions, cover_photo, created_at) VALUES
    (building_id, owner_id, 'Landlord export building', 'private-marker address', 'private-marker area',
      'apartment', 7, '{"account_number":"private-marker bank"}', 'private-marker access',
      'private-marker storage', start_at),
    (other_building_id, other_id, 'Other export building', 'Other address', 'Other area',
      'apartment', 99, '{}', NULL, NULL, start_at);
  INSERT INTO public.units(id, landlord_id, building_id, unit_number, unit_type, monthly_rent, currency, created_at)
    VALUES (second_unit_id, owner_id, building_id, 'private-marker unit 2', '1br', 32000, 'KES', start_at),
      (first_unit_id, owner_id, building_id, 'private-marker unit 1', '1br', 31000, 'private-marker currency', start_at),
      (other_unit_id, other_id, other_building_id, 'Other unit', '1br', 99000, 'KES', start_at);
  INSERT INTO public.listings(id, landlord_id, building_id, unit_id, title, description, property_type,
    address, area, rent_amount, created_at) VALUES
    (listing_id, owner_id, building_id, first_unit_id, 'private-marker title', 'private-marker description',
      'apartment', 'private-marker address', 'private-marker area', 31000, start_at),
    (mismatched_listing_id, owner_id, other_building_id, other_unit_id, 'Legacy reference', 'Other description',
      'apartment', 'Other address', 'Other area', 32000, until_at);
  INSERT INTO public.tenants(id, created_by, full_name, phone)
    VALUES (tenant_id, owner_id, 'private-marker tenant name', '+254700900001');
  INSERT INTO public.leases(id, landlord_id, unit_id, tenant_id, start_date, monthly_rent, status,
    lease_document_url, payment_account, occupants, special_conditions, created_at)
    VALUES (lease_id, owner_id, first_unit_id, tenant_id, '2025-01-01', 31000, 'active',
      'private-marker lease record', '{"token":"private-marker channel"}', '{"name":"private-marker renter"}',
      'private-marker conditions', start_at),
    (mismatched_lease_id, owner_id, other_unit_id, tenant_id, '2025-01-01', 99000, 'draft',
      NULL, '{}', '{}', NULL, start_at);
  INSERT INTO public.payments(lease_id, amount, status, payment_type, payment_date, payment_method,
    reference_number, mpesa_name, mpesa_phone, mpesa_receipt, receipt_number, notes) VALUES
    (lease_id, 31000, 'confirmed', 'rent', '2025-02-02', 'mpesa',
      'private-marker reference', 'private-marker payer', '+254700900001', 'private-marker mpesa',
      'private-marker receipt', 'private-marker note'),
    (lease_id, 3700, 'pending', 'service_charge', '2025-02-03', 'cash', NULL, NULL, NULL, NULL, NULL, NULL),
    (mismatched_lease_id, 99000, 'confirmed', 'rent', '2025-02-02', 'cash', NULL, NULL, NULL, NULL, NULL, NULL);
  INSERT INTO public.maintenance_requests(unit_id, landlord_id, tenant_id, category, title, description,
    assigned_to, actual_cost, cost_paid_by, status, reported_at, completed_at) VALUES
    (first_unit_id, owner_id, tenant_id, 'plumbing', 'private-marker job', 'private-marker diagnosis',
      'private-marker assignee', 5000, 'landlord', 'completed', start_at - interval '2 days', start_at),
    (first_unit_id, owner_id, tenant_id, 'general', 'Other payer', 'Test', NULL, 6200, 'tenant',
      'completed', start_at, start_at),
    (other_unit_id, owner_id, tenant_id, 'general', 'Other property', 'Test', NULL, 99000, 'landlord',
      'completed', start_at, start_at);

  archive := public.account_export_landlord(owner_id, NULL, NULL);
  IF archive->'settings'->>'marketing_sms_opt_in' IS DISTINCT FROM 'true'
    OR jsonb_array_length(archive->'buildings') <> 1
    OR archive->'buildings'->0->>'id' IS DISTINCT FROM building_id::text
    OR jsonb_array_length(archive->'units') <> 2
    OR archive->'units'->0->>'id' IS DISTINCT FROM first_unit_id::text
    OR archive->'units'->1->>'id' IS DISTINCT FROM second_unit_id::text THEN
    RAISE EXCEPTION 'Owned property and settings were not exported in stable order';
  END IF;
  checked := checked + 1;

  SELECT listing INTO foreign_links
  FROM jsonb_array_elements(archive->'listings') AS listing
  WHERE listing->>'id' = mismatched_listing_id::text;
  IF foreign_links IS NULL OR foreign_links->>'building_id' IS NOT NULL
    OR foreign_links->>'unit_id' IS NOT NULL
    OR archive->'listings'->0->>'building_id' IS DISTINCT FROM building_id::text THEN
    RAISE EXCEPTION 'Listing relationship exported another landlord’s identifiers';
  END IF;
  checked := checked + 1;

  IF jsonb_array_length(archive->'leases') <> 1
    OR archive->'leases'->0->>'monthly_rent' IS DISTINCT FROM '31000.00'
    OR jsonb_array_length(archive->'rent_payments') <> 2
    OR archive->'rent_payments'->0->>'amount' IS DISTINCT FROM '31000.00'
    OR jsonb_array_length(archive->'maintenance_costs') <> 1
    OR archive->'maintenance_costs'->0->>'actual_cost' IS DISTINCT FROM '5000.00' THEN
    RAISE EXCEPTION 'Rental financial summaries lost owned rows or included another party’s';
  END IF;
  checked := checked + 1;

  IF archive::text LIKE ANY(ARRAY['%private-marker%', '%+254700900001%',
    '%' || other_building_id::text || '%', '%' || other_unit_id::text || '%',
    '%' || lease_id::text || '%', '%' || tenant_id::text || '%',
    '%' || owner_id::text || '%']) OR archive->'units'->0->>'currency' IS NOT NULL THEN
    RAISE EXCEPTION 'Export included an unapproved field value';
  END IF;
  checked := checked + 1;

  bounded := public.account_export_landlord(owner_id, start_at, until_at);
  IF bounded->'settings' IS DISTINCT FROM archive->'settings'
    OR jsonb_array_length(bounded->'listings') <> 1
    OR bounded->'listings'->0->>'id' IS DISTINCT FROM listing_id::text
    OR jsonb_array_length(bounded->'rent_payments') <> 1
    OR bounded->'rent_payments'->0->>'payment_date' IS DISTINCT FROM '2025-02-02'
    OR jsonb_array_length(bounded->'maintenance_costs') <> 1
    OR bounded->'units' IS DISTINCT FROM archive->'units' THEN
    RAISE EXCEPTION 'Rental date filter did not honour Nairobi and exact date boundaries';
  END IF;
  checked := checked + 1;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.property_staff(first_name, last_name, email, phone, building_ids, access_property)
    VALUES ('Archive', 'Staff', 'archive-staff@test.invalid', '+254700900002', ARRAY[building_id], 'all');
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', requester::text, true);
  SET LOCAL ROLE authenticated;
  SELECT EXISTS(SELECT 1 FROM public.buildings AS b WHERE b.id = building_id) INTO staff_can_see_building;
  RESET ROLE;
  IF NOT staff_can_see_building THEN RAISE EXCEPTION 'Staff fixture lacks delegated property access'; END IF;

  archive := public.account_export_landlord(requester, NULL, NULL);
  IF archive IS DISTINCT FROM '{"settings":null,"buildings":[],"units":[],"listings":[],"leases":[],"rent_payments":[],"maintenance_costs":[]}'::jsonb THEN
    RAISE EXCEPTION 'An outside account received rental records';
  END IF;
  checked := checked + 1;

  INSERT INTO public.units(landlord_id, unit_number, unit_type, monthly_rent, created_at)
    SELECT requester, seq::text, 'bedsitter', 7000,
      CASE WHEN seq = 2001 THEN until_at ELSE start_at END
    FROM generate_series(1, 2001) AS seq;
  bounded := public.account_export_landlord(requester, start_at, until_at);
  IF jsonb_array_length(bounded->'units') <> 2000 THEN
    RAISE EXCEPTION 'The maximum complete set was not exported';
  END IF;
  BEGIN
    PERFORM public.account_export_landlord(requester, NULL, NULL);
    RAISE EXCEPTION 'The archive silently truncated too many rows';
  EXCEPTION WHEN program_limit_exceeded THEN
    NULL;
  END;
  checked := checked + 1;

  RAISE EXCEPTION 'ACCOUNT_EXPORT_LANDLORD_RESULT pass=% fail=0', checked;
END;
$$;
