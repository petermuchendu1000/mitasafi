DO $test$
DECLARE
  passed int := 0;
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  renter_a uuid := gen_random_uuid();
  renter_b uuid := gen_random_uuid();
  staff uuid := gen_random_uuid();
  tenant_a uuid := gen_random_uuid();
  tenant_b uuid := gen_random_uuid();
  unit_a uuid := gen_random_uuid();
  unit_b uuid := gen_random_uuid();
  historical uuid := gen_random_uuid();
  unrelated uuid := gen_random_uuid();
  version_a uuid := gen_random_uuid();
  version_b uuid := gen_random_uuid();
  first_path text := historical::text || '/' || version_a::text || '.pdf';
  second_path text := historical::text || '/' || version_b::text || '.pdf';
  other_path text := unrelated::text || '/' || version_a::text || '.pdf';
  read_signature text := 'public.get_private_lease_agreement(uuid,uuid)';
  share_signature text := 'public.share_private_lease_agreement(uuid,uuid,uuid,uuid,uuid)';
  list_signature text := 'public.list_shared_lease_agreements(uuid,uuid[])';
  landlord_list_signature text := 'public.list_owned_lease_agreement_revisions(uuid,uuid[])';
  stop_signature text := 'public.stop_private_lease_agreement(uuid,uuid,uuid)';
  first_revision uuid;
  second_revision uuid;
  result jsonb;
BEGIN
  IF has_function_privilege('anon', list_signature, 'EXECUTE')
    OR has_function_privilege('authenticated', list_signature, 'EXECUTE')
    OR has_function_privilege('authenticated', landlord_list_signature, 'EXECUTE')
    OR has_function_privilege('anon', landlord_list_signature, 'EXECUTE')
    OR NOT has_function_privilege('service_role', list_signature, 'EXECUTE')
    OR NOT has_function_privilege('service_role', landlord_list_signature, 'EXECUTE')
    OR has_function_privilege('authenticated', read_signature, 'EXECUTE')
    OR has_function_privilege('authenticated', share_signature, 'EXECUTE')
    OR has_function_privilege('authenticated', stop_signature, 'EXECUTE')
    OR NOT has_function_privilege('service_role', stop_signature, 'EXECUTE')
    OR NOT has_function_privilege('service_role', read_signature, 'EXECUTE')
    OR NOT has_function_privilege('service_role', share_signature, 'EXECUTE')
    OR has_schema_privilege('authenticated', 'lease_agreements_private', 'USAGE')
    OR has_table_privilege('service_role', 'lease_agreements_private.documents', 'SELECT') THEN
    RAISE EXCEPTION 'Lease agreement privileges are broader than the guarded RPCs.';
  END IF;
  passed := passed + 1;

  IF NOT EXISTS (SELECT 1 FROM storage.buckets
    WHERE id = 'lease-agreements' AND NOT public AND file_size_limit = 8388608
      AND allowed_mime_types = ARRAY['application/pdf'])
    OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage'
      AND tablename = 'objects' AND policyname = 'lease_agreements_no_client_objects'
      AND permissive = 'RESTRICTIVE' AND cmd = 'ALL'
      AND roles @> ARRAY['anon', 'authenticated']::name[]) THEN
    RAISE EXCEPTION 'Bucket is missing its private upload and object constraints.';
  END IF;
  passed := passed + 1;

  INSERT INTO auth.users(id,email) VALUES
    (owner_a,'agreement-owner-a@test.invalid'), (owner_b,'agreement-owner-b@test.invalid'),
    (renter_a,'agreement-renter-a@test.invalid'), (renter_b,'agreement-renter-b@test.invalid'),
    (staff,'agreement-staff@test.invalid');
  INSERT INTO public.profiles(id,email,full_name) VALUES
    (owner_a,'agreement-owner-a@test.invalid','Owner A'),
    (owner_b,'agreement-owner-b@test.invalid','Owner B'),
    (renter_a,'agreement-renter-a@test.invalid','Renter A'),
    (renter_b,'agreement-renter-b@test.invalid','Renter B'),
    (staff,'agreement-staff@test.invalid','Staff');
  INSERT INTO public.user_roles(user_id,role,is_active) VALUES
    (owner_a,'landlord',true), (owner_b,'landlord',true);
  INSERT INTO public.units(id,landlord_id,unit_number,unit_type,monthly_rent) VALUES
    (unit_a,owner_a,'A1','1br',20000), (unit_b,owner_b,'B1','1br',40000);
  INSERT INTO public.tenants(id,created_by,full_name,phone,user_id) VALUES
    (tenant_a,owner_a,'Renter A','+254711120010',renter_a),
    (tenant_b,owner_b,'Renter B','+254711120011',renter_b);
  INSERT INTO public.leases(id,unit_id,tenant_id,landlord_id,status,start_date,end_date,monthly_rent) VALUES
    (historical,unit_a,tenant_a,owner_a,'expired',current_date-60,current_date-5,20000),
    (unrelated,unit_b,tenant_b,owner_b,'active',current_date-10,NULL,40000);
  INSERT INTO storage.objects(bucket_id,name) VALUES
    ('lease-agreements',first_path), ('lease-agreements',second_path), ('lease-agreements',other_path);

  IF public.share_private_lease_agreement(renter_a,historical,tenant_a,unit_a,version_a)->>'status' IS DISTINCT FROM 'not_found'
    OR public.share_private_lease_agreement(owner_b,historical,tenant_a,unit_a,version_a)->>'status' IS DISTINCT FROM 'not_found'
    OR public.share_private_lease_agreement(owner_a,historical,tenant_b,unit_a,version_a)->>'status' IS DISTINCT FROM 'not_found'
    OR public.share_private_lease_agreement(owner_a,historical,tenant_a,unit_b,version_a)->>'status' IS DISTINCT FROM 'not_found'
    OR public.share_private_lease_agreement(owner_a,historical,tenant_a,unit_a,gen_random_uuid())->>'status' IS DISTINCT FROM 'missing_upload' THEN
    RAISE EXCEPTION 'A nonowner, mismatched scope, or missing object could publish.';
  END IF;
  passed := passed + 1;

  result := public.share_private_lease_agreement(owner_a,historical,tenant_a,unit_a,version_a);
  first_revision := (result->>'revision')::uuid;
  IF result->>'status' IS DISTINCT FROM 'shared' OR first_revision IS NULL
    OR public.share_private_lease_agreement(owner_b,unrelated,tenant_b,unit_b,version_a)->>'status' IS DISTINCT FROM 'shared' THEN
    RAISE EXCEPTION 'The owner could not share their own agreement.';
  END IF;
  passed := passed + 1;
  IF public.get_private_lease_agreement(owner_a,historical) IS DISTINCT FROM first_path
    OR public.get_private_lease_agreement(renter_a,historical) IS DISTINCT FROM first_path
    OR public.get_private_lease_agreement(owner_b,historical) IS NOT NULL
    OR public.get_private_lease_agreement(renter_b,historical) IS NOT NULL
    OR public.get_private_lease_agreement(staff,historical) IS NOT NULL
    OR public.get_private_lease_agreement(renter_a,unrelated) IS NOT NULL
    OR public.get_private_lease_agreement(renter_b,unrelated) IS DISTINCT FROM other_path THEN
    RAISE EXCEPTION 'Private PDF lookup did not keep the exact current lease parties.';
  END IF;
  passed := passed + 1;

  -- A permissive Storage rule must not bypass the agreement bucket's rule.
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  GRANT USAGE ON SCHEMA storage TO authenticated;
  GRANT SELECT ON storage.objects TO authenticated;
  CREATE POLICY lease_agreement_fixture_allow_storage ON storage.objects FOR SELECT TO authenticated USING (true);

  EXECUTE 'SET LOCAL ROLE authenticated';
  IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'lease-agreements') THEN
    RAISE EXCEPTION 'Direct object reads bypassed the agreement route.';
  END IF;
  passed := passed + 1;
  EXECUTE 'RESET ROLE';

  EXECUTE 'SET LOCAL ROLE service_role';
  IF public.list_shared_lease_agreements(renter_a,ARRAY[historical,unrelated,historical]) IS DISTINCT FROM ARRAY[historical]
    OR public.list_shared_lease_agreements(renter_b,ARRAY[historical]) IS DISTINCT FROM ARRAY[]::uuid[] THEN
    RAISE EXCEPTION 'Service discovery did not return only the actor-authorized historical lease.';
  END IF;
  passed := passed + 1;
  IF public.list_owned_lease_agreement_revisions(renter_a,ARRAY[historical]) IS DISTINCT FROM '{}'::jsonb THEN
    RAISE EXCEPTION 'Renter could read the share management revision.';
  END IF;
  passed := passed + 1;
  IF public.list_owned_lease_agreement_revisions(owner_a,ARRAY[historical,unrelated]) IS DISTINCT FROM
    jsonb_build_object(historical::text, first_revision) THEN
    RAISE EXCEPTION 'Owner could not read only their own historical share revision.';
  END IF;
  passed := passed + 1;
  EXECUTE 'RESET ROLE';

  result := public.share_private_lease_agreement(owner_a,historical,tenant_a,unit_a,version_b);
  second_revision := (result->>'revision')::uuid;
  IF result->>'status' IS DISTINCT FROM 'shared' OR result->>'previous_path' IS DISTINCT FROM first_path
    OR second_revision IS NULL OR second_revision = first_revision
    OR public.get_private_lease_agreement(renter_a,historical) IS DISTINCT FROM second_path THEN
    RAISE EXCEPTION 'Replacement did not atomically pick the committed path and return only the retired object.';
  END IF;
  passed := passed + 1;
  result := public.share_private_lease_agreement(owner_a,historical,tenant_a,unit_a,version_b);
  IF result->>'previous_path' IS NOT NULL OR (result->>'revision')::uuid IS DISTINCT FROM second_revision THEN
    RAISE EXCEPTION 'A retry returned the current object as eligible for deletion.';
  END IF;
  passed := passed + 1;

  IF public.stop_private_lease_agreement(renter_a,historical,second_revision)->>'status' IS DISTINCT FROM 'not_found'
    OR public.stop_private_lease_agreement(owner_b,historical,second_revision)->>'status' IS DISTINCT FROM 'not_found'
    OR public.stop_private_lease_agreement(owner_a,historical,first_revision)->>'status' IS DISTINCT FROM 'changed'
    OR public.get_private_lease_agreement(renter_a,historical) IS DISTINCT FROM second_path THEN
    RAISE EXCEPTION 'A nonowner or stale Stop sharing operation changed an agreement.';
  END IF;
  passed := passed + 1;

  IF public.unlink_tenant_account(owner_a, tenant_a)->>'status' IS DISTINCT FROM 'unlinked' THEN
    RAISE EXCEPTION 'The historical rental record could not be disconnected.';
  END IF;
  passed := passed + 1;
  IF public.get_private_lease_agreement(renter_a,historical) IS NOT NULL
    OR public.list_shared_lease_agreements(renter_a,ARRAY[historical]) IS DISTINCT FROM ARRAY[]::uuid[]
    OR public.get_private_lease_agreement(owner_a,historical) IS DISTINCT FROM second_path THEN
    RAISE EXCEPTION 'Unlinking did not revoke historical renter access while preserving the owner copy.';
  END IF;
  passed := passed + 1;

  result := public.stop_private_lease_agreement(owner_a,historical,second_revision);
  IF result->>'status' IS DISTINCT FROM 'stopped' OR result->>'previous_path' IS DISTINCT FROM second_path
    OR public.get_private_lease_agreement(owner_a,historical) IS NOT NULL THEN
    RAISE EXCEPTION 'The owner could not unshare the correct revision.';
  END IF;
  passed := passed + 1;
  result := public.stop_private_lease_agreement(owner_a,historical,second_revision);
  IF result->>'status' IS DISTINCT FROM 'stopped' OR result->>'previous_path' IS NOT NULL THEN
    RAISE EXCEPTION 'Retrying Stop sharing returned a second deletion.';
  END IF;
  passed := passed + 1;

  RAISE EXCEPTION 'PRIVATE_LEASE_AGREEMENTS_RESULT pass=% fail=0', passed;
END;
$test$;
