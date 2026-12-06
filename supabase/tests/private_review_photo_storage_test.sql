-- Verify bucket configuration and RLS without creating or changing storage objects.
DO $$
DECLARE
  policy record;
  bucket text;
  allowed_read boolean;
  allowed_write boolean;
  browser_role name;
  query_plan json;
  pass int := 0;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets WHERE id = 'review-photos' AND name = 'review-photos'
      AND public IS FALSE AND file_size_limit = 5242880
      AND allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
  ) THEN
    RAISE EXCEPTION 'FAIL the review photo bucket is missing, public, or has the wrong upload limits';
  END IF;
  pass := pass + 1;

  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'provider-public' AND public IS TRUE
      AND file_size_limit = 5242880 AND allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']) THEN
    RAISE EXCEPTION 'FAIL visibility or upload limits changed for nonreview provider images';
  END IF;
  pass := pass + 1;

  SELECT * INTO STRICT policy FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'review_photos_no_client_objects';
  IF policy.permissive <> 'RESTRICTIVE' OR policy.cmd <> 'ALL' OR policy.roles <> ARRAY['public'::name]
    OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'storage.objects'::regclass) THEN
    RAISE EXCEPTION 'FAIL the object policy could grant access or leave a client operation unguarded';
  END IF;
  pass := pass + 1;

  FOREACH bucket IN ARRAY ARRAY['review-photos', 'provider-public', 'provider-documents', NULL] LOOP
    EXECUTE format('SELECT (%s), (%s) FROM (SELECT $1::text AS bucket_id) AS fixture', policy.qual, policy.with_check)
      INTO allowed_read, allowed_write USING bucket;
    IF allowed_read IS DISTINCT FROM (bucket IS DISTINCT FROM 'review-photos')
      OR allowed_write IS DISTINCT FROM (bucket IS DISTINCT FROM 'review-photos') THEN
      RAISE EXCEPTION 'FAIL the policy predicates unexpectedly allow or block bucket %', bucket;
    END IF;
  END LOOP;
  pass := pass + 1;

  -- Give browser roles hypothetical broad read access. Query planning proves
  -- the existing restrictive policy still applies without seeding object rows.
  GRANT SELECT ON storage.objects TO anon, authenticated;
  CREATE POLICY private_review_photo_test_wide_read ON storage.objects
    FOR SELECT TO anon, authenticated USING (true);

  FOREACH browser_role IN ARRAY ARRAY['anon'::name, 'authenticated'::name] LOOP
    EXECUTE format('SET LOCAL ROLE %I', browser_role);
    EXECUTE 'EXPLAIN (FORMAT JSON) SELECT bucket_id FROM storage.objects' INTO query_plan;
    RESET ROLE;
    IF position('review-photos' IN (query_plan->0->'Plan'->>'Filter')) IS NOT DISTINCT FROM 0
      OR query_plan->0->'Plan'->>'Filter' IS NULL THEN
      RAISE EXCEPTION 'FAIL a broad storage policy bypassed the bucket restriction for %', browser_role;
    END IF;
    pass := pass + 1;
  END LOOP;

  SET LOCAL ROLE service_role;
  EXECUTE 'EXPLAIN (FORMAT JSON) SELECT bucket_id FROM storage.objects' INTO query_plan;
  RESET ROLE;
  IF position('review-photos' IN query_plan::text) > 0
    OR NOT (SELECT rolbypassrls FROM pg_roles WHERE rolname = 'service_role') THEN
    RAISE EXCEPTION 'FAIL the service role cannot access private photos for application authorization';
  END IF;
  pass := pass + 1;

  RAISE EXCEPTION 'PRIVATE_REVIEW_PHOTO_STORAGE_RESULT pass=% fail=0', pass;
END
$$;
