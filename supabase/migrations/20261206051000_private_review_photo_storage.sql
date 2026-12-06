BEGIN;

-- Keep the existing review upload limits. Only the application proxy serves files.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('review-photos', 'review-photos', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Restrict this bucket even if a permissive object policy applies more broadly.
-- The service-role client uses its existing RLS bypass for uploads and downloads.
DROP POLICY IF EXISTS review_photos_no_client_objects ON storage.objects;
CREATE POLICY review_photos_no_client_objects ON storage.objects
  AS RESTRICTIVE FOR ALL TO PUBLIC
  USING (bucket_id IS DISTINCT FROM 'review-photos')
  WITH CHECK (bucket_id IS DISTINCT FROM 'review-photos');

COMMIT;
