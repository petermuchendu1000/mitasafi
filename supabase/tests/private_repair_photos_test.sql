-- Transaction-scoped fixtures. The final verdict rolls back all writes.
DO $photos$
DECLARE
  renter uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid();
  staff_row uuid;
  building_id uuid := gen_random_uuid();
  other_building uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  lease_id uuid := gen_random_uuid();
  repair_id uuid;
  other_repair uuid;
  photo_a uuid := gen_random_uuid();
  photo_b uuid := gen_random_uuid();
  photo_c uuid := gen_random_uuid();
  photo_d uuid := gen_random_uuid();
  today date := (clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  jpeg text := '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAEAAQDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpAB//Z';
  result jsonb;
  revision timestamptz;
  invite_code text;
  signature text;
  passed integer := 0;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.list_repair_photos(uuid,uuid)',
    'public.get_repair_photo(uuid,uuid,uuid)',
    'public.add_repair_photo(uuid,uuid,uuid,text,integer,integer)',
    'public.remove_repair_photo(uuid,uuid,uuid)'
  ] LOOP
    IF has_function_privilege('anon', signature, 'EXECUTE')
      OR has_function_privilege('authenticated', signature, 'EXECUTE')
      OR NOT has_function_privilege('service_role', signature, 'EXECUTE')
    THEN RAISE EXCEPTION 'Wrong privilege for %.', signature; END IF;
  END LOOP;
  IF has_schema_privilege('authenticated', 'repair_media_private', 'USAGE')
    OR has_schema_privilege('service_role', 'repair_media_private', 'USAGE')
    OR has_table_privilege('service_role', 'repair_media_private.photos', 'SELECT,INSERT,UPDATE,DELETE')
    OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'repair_media_private.photos'::regclass)
  THEN RAISE EXCEPTION 'Photo storage is not private.'; END IF;
  passed := passed + 1;

  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;
  INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
    (renter,'photo-renter@test.invalid',now()), (outsider,'photo-other@test.invalid',now()),
    (owner_id,'photo-owner@test.invalid',now()), (member_id,'photo-staff@test.invalid',now());
  UPDATE auth.users SET phone = '254711555127', phone_confirmed_at = now() - interval '1 day'
  WHERE id = member_id;
  INSERT INTO public.profiles(id,email,full_name) VALUES
    (renter,'photo-renter@test.invalid','Sample renter'), (outsider,'photo-other@test.invalid','Other landlord'),
    (owner_id,'photo-owner@test.invalid','Sample landlord'), (member_id,'photo-staff@test.invalid','Sample staff');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES (owner_id,'landlord',true), (outsider,'landlord',true);
  INSERT INTO public.buildings(id,landlord_id,name,address,area,building_type) VALUES
    (building_id,owner_id,'Photo Court','1 Road','Example','apartment'),
    (other_building,owner_id,'Other Court','2 Road','Example','apartment');
  INSERT INTO public.units(id,landlord_id,building_id,unit_number,unit_type,monthly_rent)
    VALUES (unit_id,owner_id,building_id,'A1','1br',20000);
  INSERT INTO public.tenants(id,created_by,full_name,phone,user_id)
    VALUES (tenant_id,owner_id,'Sample renter','+254711555126',renter);
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,status,start_date,monthly_rent)
    VALUES (lease_id,unit_id,tenant_id,owner_id,'active',today-2,20000);
  SET LOCAL ROLE service_role;
  result := public.report_tenant_repair(renter,lease_id,gen_random_uuid(),'plumbing','Leaking tap',
    'Water is leaking underneath the kitchen tap.',NULL,NULL,NULL);
  repair_id := (result->>'repair_id')::uuid;
  result := public.report_tenant_repair(renter,lease_id,gen_random_uuid(),'electrical','Porch light failure',
    'The outdoor porch light does not turn on.',NULL,NULL,NULL);
  other_repair := (result->>'repair_id')::uuid;
  RESET ROLE;
  IF repair_id IS NULL OR other_repair IS NULL THEN RAISE EXCEPTION 'Could not seed tenant repairs.'; END IF;
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.property_staff
    (first_name,last_name,email,phone,building_ids,access_maintenance,maintenance_category_mode,maintenance_categories)
  VALUES ('Sample','Reviewer','photo-staff@test.invalid','+254711555127',ARRAY[building_id],'view','specific',ARRAY['plumbing'])
  RETURNING id INTO staff_row;
  RESET ROLE;
  SELECT updated_at INTO revision FROM public.maintenance_requests WHERE id = repair_id;

  SET LOCAL ROLE service_role;
  IF public.list_repair_photos(renter,repair_id) IS DISTINCT FROM '{"status":"ok","can_attach":true,"slots_remaining":3,"photos":[]}'::jsonb
    OR public.list_repair_photos(owner_id,repair_id) IS DISTINCT FROM '{"status":"ok","can_attach":false,"slots_remaining":0,"photos":[]}'::jsonb
    OR public.list_repair_photos(outsider,repair_id) IS DISTINCT FROM '{"status":"not_eligible"}'::jsonb
  THEN RAISE EXCEPTION 'The empty list or account scope is wrong.'; END IF;
  passed := passed + 1;

  IF (public.add_repair_photo(renter,repair_id,photo_a,jpeg,1281,4)->>'status') IS DISTINCT FROM 'invalid'
    OR (public.add_repair_photo(renter,repair_id,photo_a,jpeg,4,NULL)->>'status') IS DISTINCT FROM 'invalid'
    OR (public.add_repair_photo(renter,repair_id,photo_a,'invalid==',4,4)->>'status') IS DISTINCT FROM 'invalid'
    OR (public.add_repair_photo(renter,repair_id,photo_a,'SGVsbG8=',4,4)->>'status') IS DISTINCT FROM 'invalid'
    OR (public.add_repair_photo(renter,repair_id,photo_a,repeat('A',524289),4,4)->>'status') IS DISTINCT FROM 'invalid'
    OR (public.add_repair_photo(owner_id,repair_id,photo_a,jpeg,4,4)->>'status') IS DISTINCT FROM 'not_eligible'
    OR (public.add_repair_photo(member_id,repair_id,photo_a,jpeg,4,4)->>'status') IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'Invalid data or a non-renter can create a photo.'; END IF;
  passed := passed + 1;

  IF (public.add_repair_photo(renter,repair_id,photo_a,jpeg,4,4)->>'status') IS DISTINCT FROM 'created'
    OR (public.add_repair_photo(renter,repair_id,photo_b,jpeg,4,4)->>'status') IS DISTINCT FROM 'created'
    OR (public.add_repair_photo(renter,repair_id,photo_c,jpeg,4,4)->>'status') IS DISTINCT FROM 'created'
    OR (public.add_repair_photo(renter,repair_id,photo_d,jpeg,4,4)->>'status') IS DISTINCT FROM 'limit'
    OR (public.add_repair_photo(renter,repair_id,photo_a,jpeg,4,4)->>'status') IS DISTINCT FROM 'existing'
    OR (public.add_repair_photo(renter,repair_id,photo_a,replace(jpeg,'AKpAB','AJUAB'),4,4)->>'status') IS DISTINCT FROM 'conflict'
  THEN RAISE EXCEPTION 'Photo upload, total limit or retry failed.'; END IF;
  passed := passed + 1;

  result := public.list_repair_photos(renter,repair_id);
  IF result->>'can_attach' IS DISTINCT FROM 'true'
    OR result->>'slots_remaining' IS DISTINCT FROM '0'
    OR jsonb_array_length(result->'photos') IS DISTINCT FROM 3
    OR NOT (result->'photos') @> jsonb_build_array(jsonb_build_object('id',photo_a,'width',4,'height',4,'can_remove',true))
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(result->'photos') item
      WHERE item - ARRAY['id','width','height','created_at','can_remove'] <> '{}'::jsonb)
  THEN RAISE EXCEPTION 'The photo listing included the wrong fields or attachment permissions.'; END IF;
  passed := passed + 1;

  IF public.get_repair_photo(renter,repair_id,photo_a) IS DISTINCT FROM jpeg
    OR public.get_repair_photo(owner_id,repair_id,photo_a) IS DISTINCT FROM jpeg
    OR public.get_repair_photo(member_id,repair_id,photo_a) IS DISTINCT FROM jpeg
    OR public.get_repair_photo(outsider,repair_id,photo_a) IS NOT NULL
    OR public.get_repair_photo(renter,other_repair,photo_a) IS NOT NULL
    OR (public.list_repair_photos(member_id,other_repair)->>'status') IS DISTINCT FROM 'not_eligible'
    OR (public.list_repair_photos(member_id,repair_id)->'photos'->0->>'can_remove') IS DISTINCT FROM 'false'
    OR (public.remove_repair_photo(owner_id,repair_id,photo_a)->>'status') IS DISTINCT FROM 'not_eligible'
    OR (public.remove_repair_photo(member_id,repair_id,photo_a)->>'status') IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'Read or remove scope is wrong.'; END IF;
  RESET ROLE;
  passed := passed + 1;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.property_staff SET building_ids = ARRAY[other_building] WHERE id = staff_row;
  RESET ROLE;
  IF public.get_repair_photo(member_id,repair_id,photo_a) IS NOT NULL
  THEN RAISE EXCEPTION 'Staff retained access after losing the property assignment.'; END IF;
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.property_staff SET building_ids = ARRAY[building_id] WHERE id = staff_row;
  RESET ROLE;
  IF public.get_repair_photo(member_id,repair_id,photo_a) IS DISTINCT FROM jpeg
  THEN RAISE EXCEPTION 'Restoring the property assignment did not restore authorized access.'; END IF;
  UPDATE auth.users SET phone_confirmed_at = NULL WHERE id = member_id;
  IF public.get_repair_photo(member_id,repair_id,photo_a) IS NOT NULL
  THEN RAISE EXCEPTION 'Staff retained access after losing phone verification.'; END IF;
  UPDATE public.user_roles SET is_active = false WHERE user_id = owner_id AND role = 'landlord';
  IF public.get_repair_photo(owner_id,repair_id,photo_a) IS NOT NULL
  THEN RAISE EXCEPTION 'Inactive landlord retained access.'; END IF;
  UPDATE public.user_roles SET is_active = true WHERE user_id = owner_id AND role = 'landlord';
  passed := passed + 1;

  IF (SELECT updated_at FROM public.maintenance_requests WHERE id = repair_id) IS DISTINCT FROM revision
  THEN RAISE EXCEPTION 'Upload should not change the repair revision.'; END IF;
  UPDATE public.maintenance_requests SET status = 'completed', completed_at = now() WHERE id = repair_id;
  UPDATE public.leases SET end_date = today-1 WHERE id = lease_id;
  SELECT updated_at INTO revision FROM public.maintenance_requests WHERE id = repair_id;
  result := public.list_repair_photos(renter,repair_id);
  IF result->>'status' IS DISTINCT FROM 'ok' OR result->>'can_attach' IS DISTINCT FROM 'false'
    OR result->>'slots_remaining' IS DISTINCT FROM '0'
    OR result->'photos'->0->>'can_remove' IS DISTINCT FROM 'true'
    OR (public.add_repair_photo(renter,repair_id,photo_a,jpeg,4,4)->>'status') IS DISTINCT FROM 'existing'
    OR (public.add_repair_photo(renter,repair_id,photo_d,jpeg,4,4)->>'status') IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'Closing and expiry violated photo scope or retry behavior.'; END IF;
  IF (public.remove_repair_photo(renter,repair_id,photo_a)->>'status') IS DISTINCT FROM 'removed'
    OR (public.remove_repair_photo(renter,repair_id,photo_a)->>'status') IS DISTINCT FROM 'removed'
  THEN RAISE EXCEPTION 'A linked renter could not remove their photo after closing and expiry.'; END IF;
  IF public.get_repair_photo(owner_id,repair_id,photo_a) IS NOT NULL
    OR (public.add_repair_photo(renter,repair_id,photo_a,jpeg,4,4)->>'status') IS DISTINCT FROM 'conflict'
    OR NOT EXISTS (SELECT 1 FROM repair_media_private.photos AS photo WHERE photo.request_id = repair_id
      AND photo.id = photo_a AND photo.removed_at IS NOT NULL AND photo.jpeg IS NULL)
    OR (SELECT updated_at FROM public.maintenance_requests WHERE id = repair_id) IS DISTINCT FROM revision
  THEN RAISE EXCEPTION 'Removing a photo violated deletion, retry or revision behavior.'; END IF;
  passed := passed + 1;

  UPDATE public.maintenance_requests SET status = 'open', completed_at = NULL WHERE id = repair_id;
  IF (public.add_repair_photo(renter,repair_id,photo_d,jpeg,4,4)->>'status') IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'An expired lease received a new photo.'; END IF;
  UPDATE public.leases lease SET end_date = NULL WHERE lease.id = lease_id;
  UPDATE auth.users SET phone_confirmed_at = now() - interval '1 day' WHERE id = member_id;

  SET LOCAL ROLE service_role;
  IF public.unlink_tenant_account(owner_id,tenant_id)->>'status' IS DISTINCT FROM 'unlinked'
  THEN RAISE EXCEPTION 'Could not unlink the original account.'; END IF;
  RESET ROLE;
  IF (public.list_repair_photos(renter,repair_id)->>'status') IS DISTINCT FROM 'not_eligible'
    OR public.get_repair_photo(renter,repair_id,photo_b) IS NOT NULL
    OR (public.remove_repair_photo(renter,repair_id,photo_b)->>'status') IS DISTINCT FROM 'not_eligible'
    OR public.get_repair_photo(owner_id,repair_id,photo_b) IS DISTINCT FROM jpeg
  THEN RAISE EXCEPTION 'Unlinking tenancy did not revoke the renter alone.'; END IF;
  SET LOCAL ROLE service_role;
  invite_code := public.issue_tenant_account_invite(owner_id,tenant_id,'photo-other@test.invalid')->>'code';
  IF public.claim_tenant_account(outsider,invite_code)->>'status' IS DISTINCT FROM 'linked'
  THEN RAISE EXCEPTION 'Could not link the replacement account.'; END IF;
  RESET ROLE;
  IF public.list_repair_photos(outsider,repair_id) IS DISTINCT FROM '{"status":"ok","can_attach":true,"slots_remaining":1,"photos":[]}'::jsonb
    OR public.get_repair_photo(outsider,repair_id,photo_b) IS NOT NULL
    OR public.get_repair_photo(renter,repair_id,photo_b) IS NOT NULL
    OR public.get_repair_photo(owner_id,repair_id,photo_b) IS DISTINCT FROM jpeg
    OR public.get_repair_photo(member_id,repair_id,photo_b) IS DISTINCT FROM jpeg
    OR (public.remove_repair_photo(outsider,repair_id,photo_b)->>'status') IS DISTINCT FROM 'not_eligible'
    OR (public.add_repair_photo(outsider,repair_id,photo_b,jpeg,4,4)->>'status') IS DISTINCT FROM 'not_eligible'
  THEN RAISE EXCEPTION 'A replacement renter inherited another account''s private photos.'; END IF;

  IF (public.add_repair_photo(outsider,repair_id,photo_d,jpeg,4,4)->>'status') IS DISTINCT FROM 'created'
  THEN RAISE EXCEPTION 'A replacement renter could not use the freed slot.'; END IF;
  result := public.list_repair_photos(outsider,repair_id);
  IF result->>'slots_remaining' IS DISTINCT FROM '0'
    OR jsonb_array_length(result->'photos') <> 1 OR result->'photos'->0->>'id' IS DISTINCT FROM photo_d::text
    OR public.get_repair_photo(outsider,repair_id,photo_d) IS DISTINCT FROM jpeg
    OR jsonb_array_length(public.list_repair_photos(owner_id,repair_id)->'photos') <> 3
    OR jsonb_array_length(public.list_repair_photos(member_id,repair_id)->'photos') <> 3
  THEN RAISE EXCEPTION 'A replacement renter had the wrong photo list or remaining slots.'; END IF;
  SET LOCAL ROLE service_role;
  IF public.unlink_tenant_account(owner_id,tenant_id)->>'status' IS DISTINCT FROM 'unlinked'
  THEN RAISE EXCEPTION 'Could not unlink the replacement account.'; END IF;
  invite_code := public.issue_tenant_account_invite(owner_id,tenant_id,'photo-renter@test.invalid')->>'code';
  IF public.claim_tenant_account(renter,invite_code)->>'status' IS DISTINCT FROM 'linked'
  THEN RAISE EXCEPTION 'Could not restore the original account.'; END IF;
  RESET ROLE;
  IF public.get_repair_photo(renter,repair_id,photo_d) IS NOT NULL
    OR (public.add_repair_photo(renter,repair_id,gen_random_uuid(),jpeg,4,4)->>'status') IS DISTINCT FROM 'limit'
    OR (public.add_repair_photo(renter,other_repair,photo_a,jpeg,4,4)->>'status') IS DISTINCT FROM 'created'
  THEN RAISE EXCEPTION 'Photos were not isolated to their uploader and repair while preserving the cap.'; END IF;
  passed := passed + 1;

  DELETE FROM public.maintenance_requests WHERE id = other_repair;
  IF EXISTS (SELECT 1 FROM repair_media_private.photos WHERE request_id = other_repair)
  THEN RAISE EXCEPTION 'Request deletion did not remove its photos.'; END IF;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  PERFORM public.erase_account(renter,'Private repair photo SQL regression');
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM repair_media_private.photos WHERE uploader_id = renter)
    OR public.get_repair_photo(owner_id,repair_id,photo_b) IS NOT NULL
    OR public.get_repair_photo(owner_id,repair_id,photo_d) IS DISTINCT FROM jpeg
    OR (public.list_repair_photos(renter,repair_id)->>'status') IS DISTINCT FROM 'not_eligible'
    OR NOT EXISTS (SELECT 1 FROM public.maintenance_requests WHERE id = repair_id)
  THEN RAISE EXCEPTION 'Account erasure did not purge photo content and tombstones while preserving the request.'; END IF;
  passed := passed + 1;

  RAISE EXCEPTION 'PRIVATE_REPAIR_PHOTOS_RESULT pass=% fail=0', passed;
END;
$photos$;
