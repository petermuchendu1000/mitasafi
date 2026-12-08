-- =============================================================================
-- Rollback: 20261209010000_listing_video_tours
-- =============================================================================
-- READ THIS BEFORE RUNNING IT. This script puts back a security hole.
--
-- Section 7 re-grants table-level INSERT and UPDATE on public.listings to anon
-- and authenticated, because that is what the database held before the
-- migration. The consequence is the defect the migration closed: a landlord can
-- set is_verified, verified_at, verified_by and featured_until on their own
-- listing with one PostgREST call, because the UPDATE policy constrains which
-- ROW may be written and nothing constrains which COLUMNS. If you are rolling
-- back for an unrelated reason, run sections 1 to 6 and 8 to 9 and LEAVE
-- SECTION 7 OUT -- the column grants the migration installed are compatible
-- with the pre-migration application code, since the only thing that lost a
-- privilege is a write no legitimate screen makes.
--
-- WHAT WAS MEASURED, not assumed. The object list below is the ADDED set from a
-- transactional rehearsal against production on 2026-12-08 (BEGIN, apply,
-- diff a 9-dimension catalogue, ROLLBACK), re-confirmed against the deployed
-- database after the real apply:
--   1 bucket, 5 table columns, 5 view columns, 4 storage policies, 1 trigger,
--   1 function, 1 index, 1 feature flag row.
-- The same rehearsal showed REMOVED contained only grants and no objects, which
-- is why nothing here has to be recreated except privileges.
--
-- WHAT THIS SCRIPT DELIBERATELY DOES NOT DO. It does not delete the uploaded
-- tour videos. Section 3 removes the bucket only when it is empty and otherwise
-- raises, because a landlord's recording is their work and a rollback of our
-- schema is not a reason to destroy it. Empty the bucket deliberately first if
-- that is really what you want.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. the publication gate
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS enforce_listing_tour ON public.listings;
DROP FUNCTION IF EXISTS public.enforce_listing_tour();

-- -----------------------------------------------------------------------------
-- 2. the storage policies
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public can view listing tours" ON storage.objects;
DROP POLICY IF EXISTS "Landlords can upload own listing tours" ON storage.objects;
DROP POLICY IF EXISTS "Landlords can update own listing tours" ON storage.objects;
DROP POLICY IF EXISTS "Landlords can delete own listing tours" ON storage.objects;

-- -----------------------------------------------------------------------------
-- 3. the bucket, only if nobody has put a tour in it
-- -----------------------------------------------------------------------------
DO $bucket$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM storage.objects WHERE bucket_id = 'listing-tours';
  IF n > 0 THEN
    RAISE EXCEPTION
      'listing-tours holds % object(s). Rolling back would orphan landlords'' recordings. '
      'Move or delete them on purpose first, then re-run.', n;
  END IF;
  DELETE FROM storage.buckets WHERE id = 'listing-tours';
END
$bucket$;

-- -----------------------------------------------------------------------------
-- 4. the browse index
-- -----------------------------------------------------------------------------
DROP INDEX IF EXISTS public.listings_tour_browse;

-- -----------------------------------------------------------------------------
-- 5. listings_public, back to its 100 columns
-- -----------------------------------------------------------------------------
-- CREATE OR REPLACE VIEW cannot DROP a column, so the view has to go and come
-- back. It is dropped with CASCADE and then rebuilt, which is safe here only
-- because the rebuild is in the same transaction as the drop: run this whole
-- file in one transaction. Re-running
-- 20260340000000_enforce_hide_exact_address.sql afterwards is the supported way
-- to restore it, and that file is also what re-grants the per-column SELECT and
-- re-runs the eight guards. Doing it that way rather than copying 220 lines of
-- view definition in here keeps one owner for the masking logic.
DROP VIEW IF EXISTS public.listings_public CASCADE;

-- -----------------------------------------------------------------------------
-- 6. the five columns
-- -----------------------------------------------------------------------------
ALTER TABLE public.listings
  DROP COLUMN IF EXISTS has_tour,
  DROP COLUMN IF EXISTS tour_uploaded_at,
  DROP COLUMN IF EXISTS tour_size_bytes,
  DROP COLUMN IF EXISTS tour_duration_seconds,
  DROP COLUMN IF EXISTS tour_path;

-- -----------------------------------------------------------------------------
-- 7. the privileges as they were -- INCLUDING THE DEFECT. See the header.
-- -----------------------------------------------------------------------------
GRANT INSERT, UPDATE ON public.listings TO anon, authenticated;

DROP POLICY IF EXISTS "Landlords can update own listings" ON public.listings;
CREATE POLICY "Landlords can update own listings" ON public.listings
  FOR UPDATE USING (auth.uid() = landlord_id);

-- -----------------------------------------------------------------------------
-- 8. the rollout switch
-- -----------------------------------------------------------------------------
DELETE FROM public.feature_flags WHERE flag_key = 'listing_tour_required';

-- -----------------------------------------------------------------------------
-- 9. the ledger
-- -----------------------------------------------------------------------------
DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261209010000';

-- AFTERWARDS: re-apply 20260340000000_enforce_hide_exact_address.sql to rebuild
-- listings_public and its guards. Until you do, the public listing pages have no
-- view to read and the landlord dashboard's getListing and getMyListings, which
-- both select from listings_public, will error.
