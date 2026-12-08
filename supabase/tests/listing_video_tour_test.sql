-- =============================================================================
-- listing_video_tours: the publication boundary and the tour integrity floor
-- =============================================================================
-- WHAT THIS HAS TO PROVE, and why each case exists rather than being obvious:
--
--   A. A landlord can no longer award themselves verification. That was live
--      until 20261209000000: `authenticated` held column UPDATE on is_verified,
--      verified_at, verified_by and featured_until, and the UPDATE policy only
--      constrains WHICH ROW.
--   B. A tour_path that points at nothing is refused. The badge must never
--      promise a video that will not play.
--   C. A tour_path in someone else's folder is refused, at the table as well as
--      at the storage policy, because the column is written by a separate call
--      from the upload and nothing otherwise ties the two together.
--   D. tour_size_bytes comes from storage, not from the caller.
--   E. A duration outside 20-90s is refused.
--   F. has_tour is generated and unwritable.
--   G. With the flag OFF, publishing without a tour still works. This is the
--      incentivise phase and it must not break the 26 live listings.
--   H. With the flag ON, a new listing cannot enter a publicly readable status
--      without a tour -- and that includes the draft -> rented door that
--      markAsRented (actions.ts:268-321) leaves open by never testing status.
--   I. With the flag ON, a listing ALREADY public stays editable, which is how
--      the existing listings are grandfathered without a forgeable cutoff date.
--
-- The last case is a NEGATIVE CONTROL: it asserts a deliberately wrong
-- expectation about the seeded flag and must be the thing that fails if this
-- suite is ever wired up to a database where the flag was shipped enabled.
-- =============================================================================
DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  good_path text;
  alien_path text;
  listing_id uuid;
  flag_enabled boolean;
  measured_size bigint;
  pass integer := 0;
BEGIN
  good_path  := 'tours/' || owner_id::text || '/tour-1.mp4';
  alien_path := 'tours/' || other_id::text || '/tour-1.mp4';

  INSERT INTO auth.users (id, email) VALUES
    (owner_id, 'tour-owner@test.invalid'), (other_id, 'tour-other@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (owner_id, 'tour-owner@test.invalid'), (other_id, 'tour-other@test.invalid');

  -- The bucket the migration created, with a real object in each landlord's folder.
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'listing-tours'
    AND public IS TRUE AND file_size_limit = 52428800
    AND allowed_mime_types @> ARRAY['video/mp4', 'video/webm', 'video/quicktime']) THEN
    RAISE EXCEPTION 'The listing-tours bucket is missing or misconfigured';
  END IF;
  pass := pass + 1;

  INSERT INTO storage.objects (bucket_id, name, owner, metadata) VALUES
    ('listing-tours', good_path, owner_id,
     jsonb_build_object('size', 18874368, 'mimetype', 'video/mp4')),
    ('listing-tours', alien_path, other_id,
     jsonb_build_object('size', 18874368, 'mimetype', 'video/mp4'));

  -- ── A. self-verification is closed ────────────────────────────────────────
  IF EXISTS (
    SELECT 1 FROM information_schema.role_column_grants
    WHERE table_schema = 'public' AND table_name = 'listings'
      AND grantee IN ('anon', 'authenticated')
      AND privilege_type IN ('INSERT', 'UPDATE')
      AND column_name IN ('is_verified', 'verified_at', 'verified_by', 'featured_until')
  ) THEN
    RAISE EXCEPTION 'A client role can still write the verification or featured columns';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.role_column_grants
    WHERE table_schema = 'public' AND table_name = 'listings'
      AND grantee IN ('anon', 'authenticated')
      AND privilege_type IN ('INSERT', 'UPDATE')
      AND column_name = 'tour_size_bytes'
  ) THEN
    RAISE EXCEPTION 'A client role can still write tour_size_bytes';
  END IF;
  -- The revoke must not be too wide either. Every column that is NOT protected
  -- and NOT generated has to carry both INSERT and UPDATE for authenticated,
  -- because part 2b hands them back as a snapshot and a column added later
  -- would otherwise reach a landlord as "permission denied for column".
  IF EXISTS (
    SELECT c.column_name
      FROM information_schema.columns c
     WHERE c.table_schema = 'public' AND c.table_name = 'listings'
       AND c.is_generated = 'NEVER'
       AND c.column_name <> ALL (ARRAY['is_verified', 'verified_at', 'verified_by',
                                       'featured_until', 'tour_size_bytes'])
       AND (NOT EXISTS (
              SELECT 1 FROM information_schema.role_column_grants g
               WHERE g.table_schema = 'public' AND g.table_name = 'listings'
                 AND g.grantee = 'authenticated' AND g.privilege_type = 'UPDATE'
                 AND g.column_name = c.column_name)
         OR NOT EXISTS (
              SELECT 1 FROM information_schema.role_column_grants g
               WHERE g.table_schema = 'public' AND g.table_name = 'listings'
                 AND g.grantee = 'authenticated' AND g.privilege_type = 'INSERT'
                 AND g.column_name = c.column_name))
  ) THEN
    RAISE EXCEPTION 'A landlord-writable column on public.listings has no INSERT or UPDATE grant: %',
      (SELECT string_agg(c.column_name, ', ' ORDER BY c.column_name)
         FROM information_schema.columns c
        WHERE c.table_schema = 'public' AND c.table_name = 'listings'
          AND c.is_generated = 'NEVER'
          AND c.column_name <> ALL (ARRAY['is_verified', 'verified_at', 'verified_by',
                                          'featured_until', 'tour_size_bytes'])
          AND NOT EXISTS (
                SELECT 1 FROM information_schema.role_column_grants g
                 WHERE g.table_schema = 'public' AND g.table_name = 'listings'
                   AND g.grantee = 'authenticated' AND g.privilege_type = 'UPDATE'
                   AND g.column_name = c.column_name));
  END IF;
  pass := pass + 1;

  -- ── A2. the privilege itself, exercised as a real landlord ───────────────
  -- A catalog check proves the grant is gone; this proves the grant was the
  -- thing that mattered. Run as `authenticated` with the owner's jwt claim, so
  -- RLS admits the row and only the column privilege can refuse it.
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    INSERT INTO public.listings (landlord_id, title, description, property_type,
      address, area, rent_amount, status, is_verified)
    VALUES (owner_id, 'Two bedroom in Kilimani with a balcony',
      'A long enough description to clear the client-side rule, repeated for length. '
      || 'A long enough description to clear the client-side rule.',
      'apartment', '12 Dennis Pritt Road', 'Kilimani', 65000, 'draft', true);
    RAISE EXCEPTION 'A landlord verified their own listing';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.listings (landlord_id, title, description, property_type,
      address, area, rent_amount, status, featured_until)
    VALUES (owner_id, 'Two bedroom in Kilimani with a balcony',
      'A long enough description to clear the client-side rule, repeated for length. '
      || 'A long enough description to clear the client-side rule.',
      'apartment', '12 Dennis Pritt Road', 'Kilimani', 65000, 'draft', now() + interval '30 days');
    RAISE EXCEPTION 'A landlord gave their own listing featured placement';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  -- ...and the ordinary write a landlord must still be able to make.
  INSERT INTO public.listings (landlord_id, title, description, property_type,
    address, area, rent_amount, status)
  VALUES (owner_id, 'Two bedroom in Kilimani with a balcony',
    'A long enough description to clear the client-side rule, repeated for length. '
    || 'A long enough description to clear the client-side rule.',
    'apartment', '12 Dennis Pritt Road', 'Kilimani', 65000, 'draft')
  RETURNING id INTO listing_id;
  BEGIN
    UPDATE public.listings SET is_verified = true WHERE id = listing_id;
    RAISE EXCEPTION 'A landlord verified their own listing by update';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE public.listings SET rent_amount = 68000 WHERE id = listing_id;
  IF NOT EXISTS (SELECT 1 FROM public.listings WHERE id = listing_id AND rent_amount = 68000) THEN
    RAISE EXCEPTION 'A landlord can no longer edit their own rent';
  END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  DELETE FROM public.listings WHERE id = listing_id;
  pass := pass + 1;

  -- ── B. a tour_path pointing at nothing ────────────────────────────────────
  BEGIN
    INSERT INTO public.listings (landlord_id, title, description, property_type,
      address, area, rent_amount, status, tour_path, tour_duration_seconds)
    VALUES (owner_id, 'Two bedroom in Kilimani with a balcony',
      'A long enough description to clear the client-side rule, repeated for length. '
      || 'A long enough description to clear the client-side rule.',
      'apartment', '12 Dennis Pritt Road', 'Kilimani', 65000, 'draft',
      'tours/' || owner_id::text || '/does-not-exist.mp4', 45);
    RAISE EXCEPTION 'A tour path with no object behind it was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  pass := pass + 1;

  -- ── C. a tour_path in another landlord's folder ───────────────────────────
  BEGIN
    INSERT INTO public.listings (landlord_id, title, description, property_type,
      address, area, rent_amount, status, tour_path, tour_duration_seconds)
    VALUES (owner_id, 'Two bedroom in Kilimani with a balcony',
      'A long enough description to clear the client-side rule, repeated for length. '
      || 'A long enough description to clear the client-side rule.',
      'apartment', '12 Dennis Pritt Road', 'Kilimani', 65000, 'draft', alien_path, 45);
    RAISE EXCEPTION 'A tour stored in another landlord''s folder was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  pass := pass + 1;

  -- ── E. duration outside the band ──────────────────────────────────────────
  BEGIN
    INSERT INTO public.listings (landlord_id, title, description, property_type,
      address, area, rent_amount, status, tour_path, tour_duration_seconds)
    VALUES (owner_id, 'Two bedroom in Kilimani with a balcony',
      'A long enough description to clear the client-side rule, repeated for length. '
      || 'A long enough description to clear the client-side rule.',
      'apartment', '12 Dennis Pritt Road', 'Kilimani', 65000, 'draft', good_path, 6);
    RAISE EXCEPTION 'A six second tour was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    INSERT INTO public.listings (landlord_id, title, description, property_type,
      address, area, rent_amount, status, tour_path, tour_duration_seconds)
    VALUES (owner_id, 'Two bedroom in Kilimani with a balcony',
      'A long enough description to clear the client-side rule, repeated for length. '
      || 'A long enough description to clear the client-side rule.',
      'apartment', '12 Dennis Pritt Road', 'Kilimani', 65000, 'draft', good_path, 300);
    RAISE EXCEPTION 'A five minute tour was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  -- A path with no duration at all is the same mistake.
  BEGIN
    INSERT INTO public.listings (landlord_id, title, description, property_type,
      address, area, rent_amount, status, tour_path)
    VALUES (owner_id, 'Two bedroom in Kilimani with a balcony',
      'A long enough description to clear the client-side rule, repeated for length. '
      || 'A long enough description to clear the client-side rule.',
      'apartment', '12 Dennis Pritt Road', 'Kilimani', 65000, 'draft', good_path);
    RAISE EXCEPTION 'A tour with no declared duration was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  pass := pass + 1;

  -- ── D + F. a good tour: size from storage, has_tour generated ─────────────
  INSERT INTO public.listings (landlord_id, title, description, property_type,
    address, area, rent_amount, status, tour_path, tour_duration_seconds, tour_size_bytes)
  VALUES (owner_id, 'Two bedroom in Kilimani with a balcony',
    'A long enough description to clear the client-side rule, repeated for length. '
    || 'A long enough description to clear the client-side rule.',
    'apartment', '12 Dennis Pritt Road', 'Kilimani', 65000, 'draft', good_path, 45, 99)
  RETURNING id INTO listing_id;

  SELECT tour_size_bytes INTO measured_size FROM public.listings WHERE id = listing_id;
  IF measured_size IS DISTINCT FROM 18874368 THEN
    RAISE EXCEPTION 'tour_size_bytes came from the caller (%), not from storage', measured_size;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.listings
    WHERE id = listing_id AND has_tour IS TRUE AND tour_uploaded_at IS NOT NULL) THEN
    RAISE EXCEPTION 'has_tour or tour_uploaded_at was not set for a valid tour';
  END IF;
  BEGIN
    UPDATE public.listings SET has_tour = false WHERE id = listing_id;
    RAISE EXCEPTION 'has_tour was writable';
  EXCEPTION WHEN generated_always THEN NULL;
  END;
  pass := pass + 1;

  -- Clearing the path clears its companions rather than leaving a stale badge.
  UPDATE public.listings SET tour_path = NULL WHERE id = listing_id;
  IF NOT EXISTS (SELECT 1 FROM public.listings WHERE id = listing_id
    AND has_tour IS FALSE AND tour_duration_seconds IS NULL
    AND tour_size_bytes IS NULL AND tour_uploaded_at IS NULL) THEN
    RAISE EXCEPTION 'Removing the tour path left its companion columns behind';
  END IF;
  pass := pass + 1;

  -- ── G. flag OFF: publishing without a tour still works ───────────────────
  SELECT coalesce(is_enabled, false) INTO flag_enabled
    FROM public.feature_flags WHERE flag_key = 'listing_tour_required';
  IF flag_enabled THEN
    RAISE EXCEPTION 'listing_tour_required shipped enabled; the incentivise phase was skipped';
  END IF;
  UPDATE public.listings SET status = 'active' WHERE id = listing_id;
  IF NOT EXISTS (SELECT 1 FROM public.listings WHERE id = listing_id AND status = 'active') THEN
    RAISE EXCEPTION 'A tourless listing could not be published with the flag off';
  END IF;
  pass := pass + 1;

  -- ── H + I. flag ON ───────────────────────────────────────────────────────
  UPDATE public.feature_flags SET is_enabled = true WHERE flag_key = 'listing_tour_required';

  -- I. a listing that is already public stays editable: the grandfather clause.
  UPDATE public.listings SET rent_amount = 70000 WHERE id = listing_id;
  UPDATE public.listings SET status = 'rented' WHERE id = listing_id;
  IF NOT EXISTS (SELECT 1 FROM public.listings WHERE id = listing_id AND status = 'rented') THEN
    RAISE EXCEPTION 'An already-public listing was blocked, so the 26 live listings would break';
  END IF;
  pass := pass + 1;

  -- H. a fresh listing cannot go straight to active without a tour.
  BEGIN
    INSERT INTO public.listings (landlord_id, title, description, property_type,
      address, area, rent_amount, status)
    VALUES (owner_id, 'Studio in Westlands near the expressway',
      'A long enough description to clear the client-side rule, repeated for length. '
      || 'A long enough description to clear the client-side rule.',
      'studio', '8 Rhapta Road', 'Westlands', 42000, 'active');
    RAISE EXCEPTION 'A tourless listing was published while the requirement was on';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  -- H. and it cannot sneak in through the rented door either, which is the one
  -- markAsRented opens by never testing the status it is leaving.
  INSERT INTO public.listings (landlord_id, title, description, property_type,
    address, area, rent_amount, status)
  VALUES (owner_id, 'Studio in Westlands near the expressway',
    'A long enough description to clear the client-side rule, repeated for length. '
    || 'A long enough description to clear the client-side rule.',
    'studio', '8 Rhapta Road', 'Westlands', 42000, 'draft')
  RETURNING id INTO listing_id;
  BEGIN
    UPDATE public.listings SET status = 'rented' WHERE id = listing_id;
    RAISE EXCEPTION 'draft -> rented published a tourless listing';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    UPDATE public.listings SET status = 'paused' WHERE id = listing_id;
    RAISE EXCEPTION 'draft -> paused published a tourless listing';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  pass := pass + 1;

  -- H. with a tour, the same publish succeeds. Without this the suite would
  -- pass just as well against a trigger that refuses everything.
  UPDATE public.listings
     SET tour_path = good_path, tour_duration_seconds = 38, status = 'active'
   WHERE id = listing_id;
  IF NOT EXISTS (SELECT 1 FROM public.listings
    WHERE id = listing_id AND status = 'active' AND has_tour IS TRUE) THEN
    RAISE EXCEPTION 'A listing with a valid tour could not be published';
  END IF;
  pass := pass + 1;

  -- ── the storage policies are shaped as intended ──────────────────────────
  IF NOT EXISTS (SELECT 1 FROM pg_policy
      WHERE polrelid = 'storage.objects'::regclass
        AND polname = 'Landlords can upload own listing tours'
        AND polpermissive IS TRUE
        AND pg_get_expr(polwithcheck, polrelid) LIKE '%listing-tours%'
        AND pg_get_expr(polwithcheck, polrelid) LIKE '%auth.uid()%')
     OR NOT EXISTS (SELECT 1 FROM pg_policy
      WHERE polrelid = 'storage.objects'::regclass
        AND polname = 'Public can view listing tours' AND polcmd = 'r')
     OR EXISTS (SELECT 1 FROM pg_policy
      WHERE polrelid = 'storage.objects'::regclass
        AND polname IN ('Landlords can update own listing tours',
                        'Landlords can delete own listing tours')
        AND pg_get_expr(polqual, polrelid) NOT LIKE '%auth.uid()%') THEN
    RAISE EXCEPTION 'The listing-tours storage policies are not pinned to the owner';
  END IF;
  pass := pass + 1;

  -- ── the public view carries the tour, and still masks the address ────────
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'listings_public'
        AND column_name IN ('tour_path', 'tour_duration_seconds', 'has_tour')
      HAVING count(*) = 3) THEN
    RAISE EXCEPTION 'listings_public does not expose the tour columns';
  END IF;
  IF pg_get_viewdef('public.listings_public'::regclass, true) NOT LIKE '%round(latitude / 0.005)%'
     OR pg_get_viewdef('public.listings_public'::regclass, true) NOT LIKE '%WHEN reveal THEN address%' THEN
    RAISE EXCEPTION 'Rebuilding listings_public dropped the address masking';
  END IF;
  pass := pass + 1;

  RAISE EXCEPTION 'LISTING_VIDEO_TOUR_RESULT pass=% fail=0', pass;
END;
$$;
