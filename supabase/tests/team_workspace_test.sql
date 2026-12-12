-- The stock suite rolls these synthetic accounts back at the final verdict.
DO $team$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  staff_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  building_id uuid := gen_random_uuid();
  second_building uuid := gen_random_uuid();
  foreign_building uuid := gen_random_uuid();
  local_unit uuid := gen_random_uuid();
  second_unit uuid := gen_random_uuid();
  detached_unit uuid := gen_random_uuid();
  foreign_unit uuid := gen_random_uuid();
  repair_id uuid := gen_random_uuid();
  member_id uuid;
  revision timestamptz := '2026-01-01T00:00:00Z';
  rows_found integer;
  passed integer := 0;
BEGIN
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users (id, email) VALUES
    (owner_id, 'team-owner@test.invalid'), (other_owner, 'team-peer@test.invalid'),
    (staff_id, 'team-staff@test.invalid'), (viewer_id, 'team-view@test.invalid');
  UPDATE auth.users
  SET phone = CASE id WHEN staff_id THEN '254711333101' ELSE '254711333102' END,
      phone_confirmed_at = now() - interval '1 day'
  WHERE id IN (staff_id, viewer_id);
  INSERT INTO public.profiles (id,email,full_name) VALUES
    (owner_id,'team-owner@test.invalid','Sample owner'),
    (other_owner,'team-peer@test.invalid','Other owner'),
    (staff_id,'team-staff@test.invalid','Sample staff'),
    (viewer_id,'team-view@test.invalid','Read-only staff');
  INSERT INTO public.user_roles (user_id, role, is_active) VALUES (owner_id, 'landlord', true);

  INSERT INTO public.buildings (id,landlord_id,name,address,area,building_type) VALUES
    (building_id,owner_id,'Assigned Court','1 Rd','Example','apartment'),
    (second_building,owner_id,'Other Court','2 Rd','Example','apartment'),
    (foreign_building,other_owner,'Separate Court','3 Rd','Example','apartment');
  INSERT INTO public.units (id,landlord_id,building_id,unit_number,unit_type,monthly_rent) VALUES
    (local_unit,owner_id,building_id,'A1','1br',20000),
    (second_unit,owner_id,second_building,'B1','1br',20000),
    (detached_unit,owner_id,NULL,'Standalone','1br',20000),
    (foreign_unit,other_owner,foreign_building,'C1','1br',20000);
  INSERT INTO public.maintenance_requests (id,unit_id,landlord_id,category,title,description,status,updated_at) VALUES
    (repair_id,local_unit,owner_id,'plumbing','Leaking tap','Kitchen tap','open',revision),
    (gen_random_uuid(),local_unit,owner_id,'electrical','Light repair','Hall light','assigned',revision),
    (gen_random_uuid(),second_unit,owner_id,'plumbing','Drain repair','Shared drain','open',revision),
    (gen_random_uuid(),detached_unit,owner_id,'plumbing','Pipe repair','Kitchen pipe','open',revision),
    (gen_random_uuid(),foreign_unit,other_owner,'plumbing','Other repair','Separate portfolio','open',revision);

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.property_staff
    (first_name,last_name,email,phone,building_ids,access_maintenance,maintenance_category_mode,maintenance_categories)
  VALUES ('Sample','Staff','team-staff@test.invalid','+254711333101',ARRAY[building_id],'all','specific',ARRAY['plumbing'])
  RETURNING id INTO member_id;
  INSERT INTO public.property_staff
    (first_name,last_name,email,phone,building_ids,access_maintenance)
  VALUES ('Read-only','Staff','team-view@test.invalid','+254711333102',ARRAY[building_id],'view');
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', viewer_id::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO rows_found FROM public.maintenance_requests WHERE id = repair_id;
  IF rows_found <> 1 THEN RAISE EXCEPTION 'Read-only assignment should see its repair'; END IF;
  passed := passed + 1;
  UPDATE public.maintenance_requests SET status = 'in_progress' WHERE id = repair_id AND status = 'open';
  GET DIAGNOSTICS rows_found = ROW_COUNT;
  IF rows_found <> 0 THEN RAISE EXCEPTION 'Read-only assignment should not change progress'; END IF;
  passed := passed + 1;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO rows_found FROM public.property_staff
  WHERE id = member_id AND user_id = auth.uid() AND status = 'active' AND access_property = 'none';
  IF rows_found <> 1 THEN RAISE EXCEPTION 'Verified roleless staff should see the active assignment'; END IF;
  passed := passed + 1;
  SELECT count(*) INTO rows_found
  FROM public.maintenance_requests AS request JOIN public.units AS unit ON unit.id = request.unit_id
  WHERE request.landlord_id = owner_id AND unit.landlord_id = owner_id;
  IF rows_found <> 1 THEN RAISE EXCEPTION 'Scoped maintenance reads should include only one repair'; END IF;
  passed := passed + 1;
  UPDATE public.maintenance_requests SET status = 'in_progress'
  WHERE id = repair_id AND landlord_id = owner_id AND unit_id = local_unit
    AND category = 'plumbing' AND status = 'open' AND updated_at = revision;
  GET DIAGNOSTICS rows_found = ROW_COUNT;
  IF rows_found <> 1 THEN RAISE EXCEPTION 'Edit assignment should advance the repair'; END IF;
  passed := passed + 1;
  UPDATE public.maintenance_requests SET status = 'completed', completed_at = now()
  WHERE id = repair_id AND landlord_id = owner_id AND unit_id = local_unit
    AND category = 'plumbing' AND status = 'open' AND updated_at = revision;
  GET DIAGNOSTICS rows_found = ROW_COUNT;
  IF rows_found <> 0 THEN RAISE EXCEPTION 'Stale status or revision should match no row'; END IF;
  passed := passed + 1;
  SELECT updated_at INTO revision FROM public.maintenance_requests WHERE id = repair_id;
  UPDATE public.maintenance_requests SET status = 'completed', completed_at = now()
  WHERE id = repair_id AND landlord_id = owner_id AND unit_id = local_unit
    AND category = 'plumbing' AND status = 'in_progress' AND updated_at = revision;
  GET DIAGNOSTICS rows_found = ROW_COUNT;
  IF rows_found <> 1 OR NOT EXISTS (
    SELECT 1 FROM public.maintenance_requests
    WHERE id = repair_id AND status = 'completed' AND completed_at IS NOT NULL AND description = 'Kitchen tap'
  ) THEN RAISE EXCEPTION 'Completion should update status and time without changing the request'; END IF;
  passed := passed + 1;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.property_staff SET all_properties = true WHERE id = member_id;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO rows_found
  FROM public.maintenance_requests AS request JOIN public.units AS unit ON unit.id = request.unit_id
  WHERE request.landlord_id = owner_id AND unit.landlord_id = owner_id;
  IF rows_found <> 3 THEN RAISE EXCEPTION 'All-property access should include the standalone unit within the portfolio'; END IF;
  passed := passed + 1;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.property_staff SET status = 'suspended' WHERE id = member_id;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO rows_found FROM public.maintenance_requests WHERE landlord_id = owner_id;
  IF rows_found <> 0 THEN RAISE EXCEPTION 'Suspension should end request visibility'; END IF;
  passed := passed + 1;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.property_staff SET status = 'active' WHERE id = member_id;
  RESET ROLE;
  UPDATE auth.users SET phone_confirmed_at = NULL WHERE id = staff_id;
  PERFORM set_config('request.jwt.claim.sub', staff_id::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO rows_found FROM public.property_staff WHERE id = member_id AND status = 'active';
  IF rows_found <> 0 THEN RAISE EXCEPTION 'Revoked phone proof should end assignment visibility'; END IF;
  passed := passed + 1;
  UPDATE public.maintenance_requests SET status = 'in_progress' WHERE unit_id = second_unit AND status = 'open';
  GET DIAGNOSTICS rows_found = ROW_COUNT;
  IF rows_found <> 0 THEN RAISE EXCEPTION 'Revoked phone proof should end progress updates'; END IF;
  passed := passed + 1;
  RESET ROLE;

  RAISE EXCEPTION 'TEAM_WORKSPACE_RESULT pass=% fail=0', passed;
END
$team$;
