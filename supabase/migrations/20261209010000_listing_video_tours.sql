-- =============================================================================
-- Video tours for listings, and the publication boundary that was never there
-- =============================================================================
-- THREE THINGS, in the order they matter.
--
-- 1. A LANDLORD COULD VERIFY THEMSELVES.
--    `authenticated` held column-level UPDATE on is_verified, verified_at,
--    verified_by and featured_until. The UPDATE policy on public.listings is
--    USING (auth.uid() = landlord_id) with WITH CHECK NULL, so Postgres reuses
--    the USING expression as the check. That constrains WHICH ROW may be
--    written and says nothing about which columns or values. No trigger on the
--    table referenced is_verified either (checked with pg_get_functiondef over
--    all three). So a single PostgREST call set is_verified = true and extended
--    featured_until on your own listing: the platform's verification badge and
--    featured placement, self-awarded. Measured 2026-12-08: all 26 live
--    listings were false, so nothing had been exploited. Part 1 revokes those
--    column privileges. They are set by staff paths running as service_role,
--    which is unaffected by a revoke from anon and authenticated.
--
-- 2. THERE WAS NO PUBLICATION BOUNDARY AT ALL.
--    src/app/dashboard/landlord/listings/new/listing-service.ts:8 imports the
--    BROWSER Supabase client and :361 inserts status='active' straight into the
--    table. The title >= 10, description >= 50, rent > 0 and area checks at
--    :288-333 are client JavaScript. Live, the INSERT policy tested only
--    (auth.uid() = landlord_id); there were zero INSERT triggers; and all 14
--    CHECK constraints were enum-domain tests naming none of title, rent,
--    photos or video. Any rule added to the wizard is a suggestion that devtools
--    removes.
--
--    Worse, publication had a second door. markAsRented
--    (src/app/dashboard/landlord/listings/actions.ts:268-321) is a real server
--    action that SELECTs status at :281 and never tests it, then writes
--    status='rented'. `rented` is publicly readable (listings_public_read, and
--    the WHERE of listings_public below). So draft -> rented published a listing
--    while skipping even the client-side checks.
--
--    Part 4 puts a BEFORE INSERT OR UPDATE trigger on the table, which is the
--    only place a precondition cannot be bypassed.
--
-- 3. VIDEO TOURS.
--    public.listings.video_url has existed since
--    20260101000005_listings_table.sql:72 and is written by
--    listing-service.ts:166 and read back by the edit form's
--    transform-listing.ts:115 -- but no component in the repository collects a
--    value for it or renders it, and all 26 live listings have it NULL. It is a
--    free-text URL with no collector and no player. Parts 2, 3 and 5 replace it
--    with a real uploaded file.
--
-- WHAT THIS DELIBERATELY DOES NOT CLAIM
--    Not "unedited", and not "recorded in app". Tour uploads go browser-direct
--    with the public anon key (src/lib/supabase/client.ts:16-21 inlines
--    NEXT_PUBLIC_SUPABASE_ANON_KEY into the bundle), so every value the client
--    writes is chosen by the client. A boolean saying "I recorded this in the
--    app" is worth exactly nothing, and routing it through a server action does
--    not help, because the server would only be relaying the same claim. There
--    is no trusted party in that path, so there is no such column here.
--
--    What the trigger CAN establish, and does: a real object exists in the
--    listing-tours bucket, under a path pinned to this landlord's own id, within
--    the size limit, and carrying a DECLARED video mime type and a DECLARED
--    duration inside a plausible band.
--
--    "Declared" is doing work in that sentence. Storage enforces
--    allowed_mime_types against the Content-Type the browser sends and does not
--    sniff the bytes, so metadata->>'mimetype' is chosen by the uploader, not
--    established by the server. The mime check below therefore stops an honest
--    mistake and a careless script; it does not stop someone determined to
--    mislabel a file. Size is the one value here that storage measures itself.
--
--    So this is an integrity floor -- there is really an object, it is really
--    this landlord's, and it is really within the limit -- and not a claim about
--    what the video shows. Only a person can judge that, which is what
--    is_verified is for, now that part 1 has made it mean something. Verifying
--    the container properly would mean reading the leading bytes for an ftyp or
--    1A45DFA3 magic in a server route before the row is allowed to reference it;
--    that is a sensible later step and is deliberately not claimed here.
--
-- ROLLOUT: incentivise first, enforce second.
--    The feature flag `listing_tour_required` is seeded DISABLED in part 6. With
--    it off, the trigger validates a tour when one is present and never demands
--    one. Flipping it to true starts requiring a tour, and only for a listing
--    ENTERING a publicly readable status. That is also why there is no cutoff
--    date: `authenticated` holds INSERT on created_at, so a date-based
--    grandfather clause would be dodged by backdating. The "entering" test
--    grandfathers the 26 already-active listings for free, because for them
--    OLD.status is already public and the gate returns early.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. A landlord may no longer award themselves verification or featured placement
-- -----------------------------------------------------------------------------
-- The obvious spelling of this fix does nothing, and a test caught it:
--
--   REVOKE UPDATE (is_verified) ON public.listings FROM authenticated;
--
-- is a silent no-op while the role holds UPDATE at TABLE level, because a
-- column-level revoke cannot subtract from a table-level grant -- the table
-- grant keeps covering every column, including ones added later. The privilege
-- has to be taken away wholesale and handed back column by column. That happens
-- in part 2b, after the new columns exist, so they are covered by the re-grant
-- rather than stranded without one.
--
-- anon is not re-granted anything. It held table-level INSERT and UPDATE, but
-- the policies gate every write on auth.uid() = landlord_id and auth.uid() is
-- NULL for anon, so anon could never reach a row. Taking the grant away makes
-- the privilege match the reality.
--
-- Checked before removing it, so this does not break a writer:
--   increment_listing_views and erase_account_internal are both SECURITY
--   DEFINER, so client grants do not apply to them.
--   src/app/api/inquiries/route.ts:205 writes inquiries_count through
--   createAdminClient (service_role), which this does not touch.
--   src/app/api/listings/inquire/route.ts:155 writes inquiries_count with the
--   INQUIRING TENANT's session, so RLS already refuses it -- that counter has
--   never incremented from this path. Left alone here; it is not this change's
--   to fix.
REVOKE INSERT, UPDATE ON public.listings FROM anon, authenticated;

-- The UPDATE policy's WITH CHECK was NULL, which makes Postgres fall back to
-- USING. That already blocks reassigning landlord_id, so this is explicitness
-- rather than a fix -- it states the intent at the policy instead of leaving a
-- reader to know the fallback rule.
DROP POLICY IF EXISTS "Landlords can update own listings" ON public.listings;
CREATE POLICY "Landlords can update own listings" ON public.listings
  FOR UPDATE USING (auth.uid() = landlord_id) WITH CHECK (auth.uid() = landlord_id);

-- -----------------------------------------------------------------------------
-- 2. Tour columns
-- -----------------------------------------------------------------------------
-- tour_size_bytes carries no client value: the trigger overwrites it from
-- storage.objects.metadata on every write, and the privilege is revoked below so
-- a client that sends it gets an error rather than silent disagreement.
-- has_tour is GENERATED, so nothing can write it, which is what makes it safe to
-- hang a tenant-visible badge on.
ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS tour_path text,
  ADD COLUMN IF NOT EXISTS tour_duration_seconds numeric(5, 2),
  ADD COLUMN IF NOT EXISTS tour_size_bytes bigint,
  ADD COLUMN IF NOT EXISTS tour_uploaded_at timestamptz;

ALTER TABLE public.listings
  ADD COLUMN IF NOT EXISTS has_tour boolean
    GENERATED ALWAYS AS (tour_path IS NOT NULL AND length(btrim(tour_path)) > 0) STORED;

-- -----------------------------------------------------------------------------
-- 2b. Hand back INSERT and UPDATE, column by column, minus the protected five
-- -----------------------------------------------------------------------------
-- MAINTENANCE HAZARD, read this before adding a column to public.listings.
-- These are column-level grants taken as a snapshot of the table as it stands
-- here. A column added by a later migration gets NO grant and the wizard will
-- fail on it with "permission denied for column". Any migration that adds a
-- landlord-writable column to this table must also grant it:
--
--   GRANT INSERT (new_col), UPDATE (new_col) ON public.listings TO authenticated;
--
-- supabase/tests/listing_video_tour_test.sql asserts that every non-generated,
-- non-protected column carries both grants, so forgetting fails the build
-- rather than reaching a landlord.
DO $grants$
DECLARE
  cols text;
  protected constant text[] := ARRAY[
    'is_verified', 'verified_at', 'verified_by', 'featured_until', 'tour_size_bytes'];
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO cols
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'listings'
     AND is_generated = 'NEVER'
     AND NOT (column_name = ANY (protected));
  IF cols IS NULL THEN
    RAISE EXCEPTION 'No grantable columns on public.listings: refusing to leave it unwritable';
  END IF;
  EXECUTE format('GRANT INSERT (%s) ON public.listings TO authenticated', cols);
  EXECUTE format('GRANT UPDATE (%s) ON public.listings TO authenticated', cols);
END
$grants$;

-- READ access for the five new columns, which they do not otherwise have.
-- 20260340000000 revoked table-level SELECT from both client roles and handed
-- back column-level SELECT in a dynamic loop (:297) over the columns that
-- existed THEN, so a column added later starts unreadable. Measured on a clean
-- build before this line was added: has_column_privilege was false for anon and
-- authenticated on all five.
--
-- (An earlier reading of mine said true, which was wrong: it was taken after a
-- replay had re-run 20260340000000 with the columns already in place. The
-- clean-build figure is the real one.)
--
-- A tour lives in a public bucket and is meant to be seen, so both roles get it.
-- This also keeps select("*") on the base table working and satisfies guard (e)
-- of 20260340000000 on replay, which requires every non-masked column to be
-- client-readable.
GRANT SELECT (tour_path, tour_duration_seconds, tour_size_bytes, tour_uploaded_at, has_tour)
  ON public.listings TO anon, authenticated;

COMMENT ON COLUMN public.listings.tour_path IS
  'storage.objects.name in the listing-tours bucket. Always tours/<landlord_id>/<file>.';
COMMENT ON COLUMN public.listings.tour_duration_seconds IS
  'Declared by the browser and bounded by the trigger to 20-90s. Untrusted to the second.';
COMMENT ON COLUMN public.listings.tour_size_bytes IS
  'Set by enforce_listing_tour from storage metadata. Never accepted from a client.';
COMMENT ON COLUMN public.listings.has_tour IS
  'Generated. Unwritable by anyone, which is why the tenant-facing badge reads this.';

-- Serves both the "has a tour" filter and the ranking tiebreak, and stays small
-- because it only covers rows a tenant can be shown.
CREATE INDEX IF NOT EXISTS listings_tour_browse
  ON public.listings (has_tour DESC, published_at DESC NULLS LAST)
  WHERE status = 'active';

-- -----------------------------------------------------------------------------
-- 3. The listing-tours bucket
-- -----------------------------------------------------------------------------
-- 52428800 is the project-wide storage limit measured on 2026-12-08
-- (GET /v1/projects/<ref>/config/storage -> fileSizeLimit). A bucket cannot
-- exceed it, so this is the ceiling, not a preference. It is also why the client
-- records at a capped bitrate instead of sending a raw camera file: a stock
-- 1080p30 phone capture runs well past 50 MB in 60 seconds.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('listing-tours', 'listing-tours', true, 52428800,
        ARRAY['video/mp4', 'video/webm', 'video/quicktime'])
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Public read, because the bucket is public and a tenant must be able to play a
-- tour without a session. Writes are pinned to tours/<own uid>/ on all three
-- verbs; the pre-existing property-photos policies check the owner segment on
-- UPDATE and DELETE but not the 'listings' prefix, and that asymmetry is not
-- copied here.
DROP POLICY IF EXISTS "Public can view listing tours" ON storage.objects;
CREATE POLICY "Public can view listing tours" ON storage.objects
  FOR SELECT USING (bucket_id = 'listing-tours');

DROP POLICY IF EXISTS "Landlords can upload own listing tours" ON storage.objects;
CREATE POLICY "Landlords can upload own listing tours" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'listing-tours'
    AND (storage.foldername(name))[1] = 'tours'
    AND (storage.foldername(name))[2] = (auth.uid())::text);

DROP POLICY IF EXISTS "Landlords can update own listing tours" ON storage.objects;
CREATE POLICY "Landlords can update own listing tours" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'listing-tours'
    AND (storage.foldername(name))[1] = 'tours'
    AND (storage.foldername(name))[2] = (auth.uid())::text)
  WITH CHECK (bucket_id = 'listing-tours'
    AND (storage.foldername(name))[1] = 'tours'
    AND (storage.foldername(name))[2] = (auth.uid())::text);

DROP POLICY IF EXISTS "Landlords can delete own listing tours" ON storage.objects;
CREATE POLICY "Landlords can delete own listing tours" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'listing-tours'
    AND (storage.foldername(name))[1] = 'tours'
    AND (storage.foldername(name))[2] = (auth.uid())::text);

-- -----------------------------------------------------------------------------
-- 4. The publication boundary
-- -----------------------------------------------------------------------------
-- SECURITY DEFINER because it reads storage.objects and public.feature_flags,
-- neither of which a landlord can select. search_path is pinned to '' and every
-- name below is schema-qualified.
CREATE OR REPLACE FUNCTION public.enforce_listing_tour()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  obj_size bigint;
  obj_mime text;
  obj_found boolean := false;
  tour_required boolean;
  public_statuses constant text[] := ARRAY['active', 'paused', 'rented'];
BEGIN
  -- INTEGRITY. Runs whatever the flag says, on every insert and update, because
  -- a half-written tour is worse than no tour: the badge would claim a video
  -- that will not play.
  IF NEW.tour_path IS NOT NULL AND length(btrim(NEW.tour_path)) > 0 THEN
    NEW.tour_path := btrim(NEW.tour_path);

    IF NEW.tour_path NOT LIKE ('tours/' || NEW.landlord_id::text || '/%') THEN
      RAISE EXCEPTION 'A tour has to be stored under your own folder.'
        USING ERRCODE = '22023';
    END IF;

    SELECT true, (o.metadata ->> 'size')::bigint, o.metadata ->> 'mimetype'
      INTO obj_found, obj_size, obj_mime
      FROM storage.objects o
     WHERE o.bucket_id = 'listing-tours' AND o.name = NEW.tour_path;

    IF NOT coalesce(obj_found, false) THEN
      RAISE EXCEPTION 'That tour video is not in storage. Upload it again.'
        USING ERRCODE = '22023';
    END IF;

    IF obj_mime IS NOT NULL
       AND obj_mime NOT IN ('video/mp4', 'video/webm', 'video/quicktime') THEN
      RAISE EXCEPTION 'A tour has to be an mp4, webm or mov file.'
        USING ERRCODE = '22023';
    END IF;

    IF obj_size IS NOT NULL AND obj_size > 52428800 THEN
      RAISE EXCEPTION 'A tour has to be 50 MB or smaller.'
        USING ERRCODE = '22023';
    END IF;

    IF NEW.tour_duration_seconds IS NULL
       OR NEW.tour_duration_seconds < 20
       OR NEW.tour_duration_seconds > 90 THEN
      RAISE EXCEPTION 'A tour has to run between 20 and 90 seconds.'
        USING ERRCODE = '22023';
    END IF;

    -- From storage, not from the caller.
    NEW.tour_size_bytes := obj_size;
    NEW.tour_uploaded_at := coalesce(NEW.tour_uploaded_at, now());
  ELSE
    -- No path means no tour, and none of its companions may linger.
    NEW.tour_path := NULL;
    NEW.tour_duration_seconds := NULL;
    NEW.tour_size_bytes := NULL;
    NEW.tour_uploaded_at := NULL;
  END IF;

  -- PUBLICATION GATE. Only when the row ENTERS a status a stranger can read.
  IF NOT (NEW.status = ANY (public_statuses)) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = ANY (public_statuses) THEN
    RETURN NEW;
  END IF;

  SELECT coalesce(f.is_enabled, false) INTO tour_required
    FROM public.feature_flags f
   WHERE f.flag_key = 'listing_tour_required';

  IF coalesce(tour_required, false) AND NEW.tour_path IS NULL THEN
    RAISE EXCEPTION 'Add a 20 to 90 second video tour before you publish.'
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_listing_tour() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_listing_tour ON public.listings;
CREATE TRIGGER enforce_listing_tour
  BEFORE INSERT OR UPDATE ON public.listings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_listing_tour();

-- -----------------------------------------------------------------------------
-- 5. listings_public has to carry the tour, or the player has nothing to read
-- -----------------------------------------------------------------------------
-- Rebuilt from pg_get_viewdef of the DEPLOYED view, captured 2026-12-08, with
-- the five tour columns appended -- not retyped from
-- 20260340000000_enforce_hide_exact_address.sql, so the address masking below is
-- what production actually runs rather than what a file says it runs. The
-- reveal/round(0.005) logic and the WHERE are byte-for-byte the deployed ones.
-- CREATE OR REPLACE VIEW only permits adding columns at the end, which is why
-- they are appended rather than grouped with the other media columns.
-- security_invoker stays false (the deployed reloption), so the view's own WHERE
-- remains the row gate.
CREATE OR REPLACE VIEW public.listings_public AS
 WITH v AS (
         SELECT l.id,
            l.landlord_id,
            l.building_id,
            l.unit_id,
            l.title,
            l.description,
            l.property_type,
            l.building_name,
            l.address,
            l.area,
            l.city,
            l.landmarks,
            l.latitude,
            l.longitude,
            l.hide_exact_address,
            l.bedrooms,
            l.bathrooms,
            l.size_sqft,
            l.size_unit,
            l.floor_level,
            l.total_floors,
            l.year_built,
            l.condition,
            l.furnishing,
            l.amenities,
            l.parking,
            l.parking_spaces,
            l.pet_policy,
            l.smoking_policy,
            l.security_features,
            l.utilities,
            l.photos,
            l.cover_photo,
            l.video_url,
            l.rent_amount,
            l.currency,
            l.rent_negotiable,
            l.deposit_months,
            l.deposit_amount,
            l.service_charge,
            l.lease_term,
            l.min_lease_months,
            l.available_from,
            l.available_now,
            l.payment_methods,
            l.rent_includes,
            l.status,
            l.views_count,
            l.inquiries_count,
            l.applications_count,
            l.featured_until,
            l.is_verified,
            l.verified_at,
            l.verified_by,
            l.published_at,
            l.expires_at,
            l.created_at,
            l.updated_at,
            l.listing_category,
            l.commercial_type,
            l.commercial_subtype,
            l.size_sqm,
            l.building_grade,
            l.ceiling_height_m,
            l.fitout_level,
            l.workstation_capacity,
            l.meeting_rooms,
            l.private_offices,
            l.has_reception,
            l.has_server_room,
            l.frontage_width_m,
            l.has_display_windows,
            l.seating_capacity,
            l.kitchen_area_sqm,
            l.has_grease_trap,
            l.has_exhaust_system,
            l.clear_height_m,
            l.loading_docks,
            l.drive_in_doors,
            l.floor_load_capacity,
            l.has_dock_levelers,
            l.vehicle_access,
            l.parking_spaces_count,
            l.ev_charging_stations,
            l.work_bays,
            l.plot_size_sqm,
            l.plot_size_acres,
            l.zoning_type,
            l.permitted_uses,
            l.room_count,
            l.star_rating,
            l.event_capacity_seated,
            l.event_capacity_standing,
            l.consultation_rooms,
            l.treatment_rooms,
            l.has_pharmacy_license,
            l.classroom_count,
            l.total_student_capacity,
            l.ministry_approved,
            l.commercial_attributes,
            l.tour_path,
            l.tour_duration_seconds,
            l.tour_size_bytes,
            l.tour_uploaded_at,
            l.has_tour,
            l.landlord_id = auth.uid() OR NOT COALESCE(l.hide_exact_address, false) AS reveal
           FROM public.listings l
          WHERE l.landlord_id = auth.uid() OR (l.status = ANY (ARRAY['active'::text, 'paused'::text, 'rented'::text]))
        )
 SELECT id,
    landlord_id,
    building_id,
    unit_id,
    title,
    description,
    property_type,
        CASE
            WHEN reveal THEN building_name
            ELSE NULL::text
        END AS building_name,
        CASE
            WHEN reveal THEN address
            ELSE NULL::text
        END AS address,
    area,
    city,
    landmarks,
        CASE
            WHEN reveal THEN latitude
            ELSE round(latitude / 0.005) * 0.005
        END AS latitude,
        CASE
            WHEN reveal THEN longitude
            ELSE round(longitude / 0.005) * 0.005
        END AS longitude,
    hide_exact_address,
    bedrooms,
    bathrooms,
    size_sqft,
    size_unit,
    floor_level,
    total_floors,
    year_built,
    condition,
    furnishing,
    amenities,
    parking,
    parking_spaces,
    pet_policy,
    smoking_policy,
    security_features,
    utilities,
    photos,
    cover_photo,
    video_url,
    rent_amount,
    currency,
    rent_negotiable,
    deposit_months,
    deposit_amount,
    service_charge,
    lease_term,
    min_lease_months,
    available_from,
    available_now,
    payment_methods,
    rent_includes,
    status,
    views_count,
    inquiries_count,
    applications_count,
    featured_until,
    is_verified,
    verified_at,
    verified_by,
    published_at,
    expires_at,
    created_at,
    updated_at,
    listing_category,
    commercial_type,
    commercial_subtype,
    size_sqm,
    building_grade,
    ceiling_height_m,
    fitout_level,
    workstation_capacity,
    meeting_rooms,
    private_offices,
    has_reception,
    has_server_room,
    frontage_width_m,
    has_display_windows,
    seating_capacity,
    kitchen_area_sqm,
    has_grease_trap,
    has_exhaust_system,
    clear_height_m,
    loading_docks,
    drive_in_doors,
    floor_load_capacity,
    has_dock_levelers,
    vehicle_access,
    parking_spaces_count,
    ev_charging_stations,
    work_bays,
    plot_size_sqm,
    plot_size_acres,
    zoning_type,
    permitted_uses,
    room_count,
    star_rating,
    event_capacity_seated,
    event_capacity_standing,
    consultation_rooms,
    treatment_rooms,
    has_pharmacy_license,
    classroom_count,
    total_student_capacity,
    ministry_approved,
    commercial_attributes,
    tour_path,
    tour_duration_seconds,
    tour_size_bytes,
    tour_uploaded_at,
    has_tour
   FROM v;

-- -----------------------------------------------------------------------------
-- 6. The rollout switch, off
-- -----------------------------------------------------------------------------
-- Off means: validate a tour when one is given, never demand one. The incentives
-- (ranking tiebreak, the browse filter, the badge) are live immediately and need
-- no flag, because they reward a tour rather than withholding anything.
--
-- Turning it on is a one-line UPDATE, and it only ever affects a listing
-- entering a publicly readable status. update_admin_feature_flag
-- (20261208090000_admin_feature_flags.sql:57) hard-codes its allowlist to
-- 'provider_comparison', so this key is deliberately not reachable from the
-- admin UI yet: switching it on is an explicit, authorised act, not a toggle
-- someone can flip while exploring a settings page.
INSERT INTO public.feature_flags (flag_key, flag_name, description, is_enabled, rollout_percentage)
VALUES (
  'listing_tour_required',
  'Require a video tour to publish',
  'When on, a listing needs a 20 to 90 second video tour before it can go live.',
  false,
  0
)
ON CONFLICT (flag_key) DO NOTHING;
