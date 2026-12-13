DO $test$
DECLARE
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  renter_a uuid := gen_random_uuid();
  renter_b uuid := gen_random_uuid();
  tenant_a uuid := gen_random_uuid();
  tenant_b uuid := gen_random_uuid();
  building_a uuid := gen_random_uuid();
  building_b uuid := gen_random_uuid();
  unit_a uuid := gen_random_uuid();
  unit_b uuid := gen_random_uuid();
  lease_a uuid := gen_random_uuid();
  lease_b uuid := gen_random_uuid();
  local_day date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  passed int := 0;
BEGIN
  INSERT INTO auth.users(id, email) VALUES
    (owner_a, 'contact-owner-a@test.invalid'), (owner_b, 'contact-owner-b@test.invalid'),
    (renter_a, 'contact-renter-a@test.invalid'), (renter_b, 'contact-renter-b@test.invalid');
  INSERT INTO public.profiles(id, email, full_name) VALUES
    (owner_a, 'contact-owner-a@test.invalid', 'Owner A'), (owner_b, 'contact-owner-b@test.invalid', 'Owner B'),
    (renter_a, 'contact-renter-a@test.invalid', 'Renter A'), (renter_b, 'contact-renter-b@test.invalid', 'Renter B');
  INSERT INTO public.buildings(id, landlord_id, name, address, area, building_type) VALUES
    (building_a, owner_a, 'Building A', 'Example Road', 'Westlands', 'apartment'),
    (building_b, owner_b, 'Building B', 'Example Road', 'Kilimani', 'apartment');
  INSERT INTO public.units(id, landlord_id, building_id, unit_number, unit_type, monthly_rent) VALUES
    (unit_a, owner_a, building_a, 'A1', '1br', 20000), (unit_b, owner_b, building_b, 'A1', '1br', 20000);
  INSERT INTO public.tenants(id, created_by, user_id, full_name, phone) VALUES
    (tenant_a, owner_a, renter_a, 'Tenant A', '+254711000011'), (tenant_b, owner_b, renter_b, 'Tenant B', '+254711000012');
  INSERT INTO public.leases(id, unit_id, tenant_id, landlord_id, start_date, end_date, monthly_rent, status) VALUES
    (lease_a, unit_a, tenant_a, owner_a, local_day, local_day + 2, 20000, 'active'),
    (lease_b, unit_b, tenant_b, owner_b, local_day, NULL, 20000, 'active');

  PERFORM set_config('request.jwt.claim.sub', renter_a::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.get_my_home_contact(renter_a, lease_a);
    RAISE EXCEPTION 'An authenticated client could supply an arbitrary resident identity';
  EXCEPTION WHEN insufficient_privilege THEN
    passed := passed + 1;
  END;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  IF EXISTS (SELECT FROM public.get_my_home_contact(renter_a, lease_a)) THEN
    RAISE EXCEPTION 'An unpublished lease contact was returned';
  END IF;
  passed := passed + 1;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.building_resident_contacts VALUES (building_a, owner_a, 'Building office', '+254201234567');
  IF NOT EXISTS (SELECT FROM public.building_resident_contacts WHERE building_id = building_a) THEN
    RAISE EXCEPTION 'The building owner cannot read their published contact';
  END IF;
  passed := passed + 1;
  BEGIN
    INSERT INTO public.building_resident_contacts VALUES (building_b, owner_a, 'Illicit contact', '+254201234567');
    RAISE EXCEPTION 'A landlord published a contact for a building they do not own';
  EXCEPTION WHEN insufficient_privilege THEN
    passed := passed + 1;
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', owner_b::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.building_resident_contacts VALUES (building_b, owner_b, 'Second office', '+254201234568');
  UPDATE public.building_resident_contacts SET name = 'Wrong owner' WHERE building_id = building_a;
  IF FOUND OR EXISTS (SELECT FROM public.building_resident_contacts WHERE building_id = building_a) THEN
    RAISE EXCEPTION 'Another landlord could read or edit the stored contact';
  END IF;
  passed := passed + 1;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', renter_a::text, true);
  SET LOCAL ROLE authenticated;
  IF EXISTS (SELECT FROM public.building_resident_contacts WHERE building_id IN (building_a, building_b)) THEN
    RAISE EXCEPTION 'A tenant could browse the contact table';
  END IF;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  IF (SELECT to_jsonb(c) FROM public.get_my_home_contact(renter_a, lease_a) c) IS DISTINCT FROM
    jsonb_build_object('name','Building office','phone','+254201234567') THEN
    RAISE EXCEPTION 'The linked resident did not receive exactly the published name and phone';
  END IF;
  passed := passed + 1;
  IF EXISTS (SELECT FROM public.get_my_home_contact(renter_a, lease_b))
    OR EXISTS (SELECT FROM public.get_my_home_contact(NULL, lease_a)) THEN
    RAISE EXCEPTION 'An anonymous or unrelated actor could read a lease contact';
  END IF;
  passed := passed + 1;
  RESET ROLE;

  UPDATE public.leases SET start_date = local_day + 1 WHERE id = lease_a;
  SET LOCAL ROLE service_role;
  IF EXISTS (SELECT FROM public.get_my_home_contact(renter_a, lease_a)) THEN
    RAISE EXCEPTION 'A lease that starts tomorrow revealed the contact';
  END IF;
  passed := passed + 1;
  RESET ROLE;

  UPDATE public.leases SET start_date = local_day - 7, end_date = local_day - 1 WHERE id = lease_a;
  SET LOCAL ROLE service_role;
  IF EXISTS (SELECT FROM public.get_my_home_contact(renter_a, lease_a)) THEN
    RAISE EXCEPTION 'An active-marked lease past its end date revealed the contact';
  END IF;
  passed := passed + 1;
  RESET ROLE;

  UPDATE public.leases SET end_date = local_day, status = 'terminated' WHERE id = lease_a;
  SET LOCAL ROLE service_role;
  IF EXISTS (SELECT FROM public.get_my_home_contact(renter_a, lease_a)) THEN
    RAISE EXCEPTION 'A terminated lease revealed the contact';
  END IF;
  passed := passed + 1;
  RESET ROLE;

  UPDATE public.leases SET status = 'active' WHERE id = lease_a;
  UPDATE public.tenants SET user_id = NULL WHERE id = tenant_a;
  SET LOCAL ROLE service_role;
  IF EXISTS (SELECT FROM public.get_my_home_contact(renter_a, lease_a)) THEN
    RAISE EXCEPTION 'An unlinked resident retained access to the contact';
  END IF;
  passed := passed + 1;
  RESET ROLE;

  UPDATE public.tenants SET user_id = renter_a WHERE id = tenant_a;
  UPDATE public.tenants SET status = 'blacklisted' WHERE id = tenant_a;
  SET LOCAL ROLE service_role;
  IF EXISTS (SELECT FROM public.get_my_home_contact(renter_a, lease_a)) THEN
    RAISE EXCEPTION 'A blacklisted resident received the contact';
  END IF;
  passed := passed + 1;
  RESET ROLE;

  UPDATE public.tenants SET status = 'active' WHERE id = tenant_a;
  PERFORM set_config('request.jwt.claim.sub', owner_a::text, true);
  SET LOCAL ROLE authenticated;
  DELETE FROM public.building_resident_contacts WHERE building_id = building_a AND landlord_id = owner_a;
  IF NOT FOUND THEN RAISE EXCEPTION 'Owner could not remove the contact'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', renter_a::text, true);
  SET LOCAL ROLE service_role;
  IF EXISTS (SELECT FROM public.get_my_home_contact(renter_a, lease_a)) THEN
    RAISE EXCEPTION 'Removing the contact failed to revoke resident visibility';
  END IF;
  passed := passed + 1;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM public.get_my_home_contact(renter_b, lease_b);
    RAISE EXCEPTION 'An anonymous caller could execute the contact lookup';
  EXCEPTION WHEN insufficient_privilege THEN
    passed := passed + 1;
  END;
  RESET ROLE;

  RAISE EXCEPTION 'MY_HOME_CONTACT_RESULT pass=% fail=0', passed;
END;
$test$;
