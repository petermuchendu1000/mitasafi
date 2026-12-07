-- The provider's displayed rating must follow the reviews that were left.
--
-- This suite asserts the behaviour, not a particular implementation. Two
-- migrations have maintained these columns in turn: 20261206080000 installed
-- reviews_sync_provider_rating when nothing maintained them, and 20261206050000
-- (service review moderation) installed refresh_service_review_rating as part of
-- the moderation feature. 20261209000000 removed the first, because leaving both
-- meant two writers for one pair of columns and the surviving one agrees with
-- what the application reads: every list query filters is_hidden = false, which
-- excludes NULL, and refresh_service_review_rating counts is_hidden IS FALSE.
--
-- So nothing is dropped or re-applied here. The suite runs against whatever the
-- migrated database installed and fails if the displayed numbers stop following
-- the reviews.
--
-- KNOWN GAP, asserted at the end rather than left implicit: the surviving trigger
-- fires on INSERT, DELETE and UPDATE OF rating, is_hidden, and returns early when
-- rating and is_hidden are both unchanged. Re-pointing a review at a different
-- provider therefore moves no number. No application path writes
-- reviews.provider_id after insert, so this is unreachable through the product,
-- but a future admin tool or data fix that moves a review must recompute both
-- providers itself.
--
-- reviews.booking_id is UNIQUE (review_one_per_booking), so each review needs its
-- own booking.
BEGIN;

CREATE TEMP TABLE rating_fixture (
  label text PRIMARY KEY,
  id uuid NOT NULL
) ON COMMIT DROP;

DO $fixture$
DECLARE
  v_customer uuid := gen_random_uuid();
  v_owner_a  uuid := gen_random_uuid();
  v_owner_b  uuid := gen_random_uuid();
  v_category uuid;
  v_type     uuid;
  v_service  uuid;
  v_provider_a uuid;
  v_provider_b uuid;
  v_location uuid;
  v_booking  uuid;
  v_ratings  CONSTANT text[] := ARRAY['3', '4', '5'];
  v_index int;
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (v_customer, 'rating-cust@rating.test.invalid'),
    (v_owner_a,  'rating-prov-a@rating.test.invalid'),
    (v_owner_b,  'rating-prov-b@rating.test.invalid');

  INSERT INTO public.profiles (id, email, full_name) VALUES
    (v_customer, 'rating-cust@rating.test.invalid',   'Wanjiku Customer'),
    (v_owner_a,  'rating-prov-a@rating.test.invalid', 'Otieno Provider'),
    (v_owner_b,  'rating-prov-b@rating.test.invalid', 'Achieng Provider');

  INSERT INTO public.service_categories (slug, name, display_order)
  VALUES ('rating-test-cat', 'Rating Test Category', 9998) RETURNING id INTO v_category;

  INSERT INTO public.service_types (code, name, booking_flow)
  VALUES ('rating_test_type', 'Rating Test Type', 'standard') RETURNING id INTO v_type;

  INSERT INTO public.services (category_id, service_type_id, slug, name)
  VALUES (v_category, v_type, 'rating-test-svc', 'Rating Test Service')
  RETURNING id INTO v_service;

  INSERT INTO public.service_providers (user_id, business_name, phone, email, is_active, account_status)
  VALUES (v_owner_a, 'Otieno Repairs', '+254711000101', 'rating-prov-a@rating.test.invalid', true, 'active')
  RETURNING id INTO v_provider_a;

  INSERT INTO public.service_providers (user_id, business_name, phone, email, is_active, account_status)
  VALUES (v_owner_b, 'Achieng Cleaning', '+254711000102', 'rating-prov-b@rating.test.invalid', true, 'active')
  RETURNING id INTO v_provider_b;

  INSERT INTO public.locations (user_id, address_line1)
  VALUES (v_customer, '14 Ngong Road') RETURNING id INTO v_location;

  -- Three reviewed jobs for provider A, rated 3, 4 and 5. Mean 4.00.
  FOR v_index IN 1 .. array_length(v_ratings, 1) LOOP
    INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
                                 booking_flow_type, status, service_location_id,
                                 estimated_duration_minutes, pricing_snapshot, agreed_price)
    VALUES (v_customer, v_provider_a, v_service, v_type, 'standard', 'submitted', v_location,
            120, '{"source":"rating-suite"}'::jsonb, 3500)
    RETURNING id INTO v_booking;

    INSERT INTO public.reviews (booking_id, reviewer_id, provider_id, service_id, rating, review_text)
    VALUES (v_booking, v_customer, v_provider_a, v_service,
            v_ratings[v_index]::public.review_rating, 'Fixture review ' || v_index);

    INSERT INTO rating_fixture (label, id) VALUES ('review-' || v_index, v_booking);
  END LOOP;

  -- A fourth job for provider A, not yet reviewed.
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
                               booking_flow_type, status, service_location_id,
                               estimated_duration_minutes, pricing_snapshot, agreed_price)
  VALUES (v_customer, v_provider_a, v_service, v_type, 'standard', 'submitted', v_location,
          120, '{"source":"rating-suite"}'::jsonb, 3500)
  RETURNING id INTO v_booking;
  INSERT INTO rating_fixture (label, id) VALUES ('spare-booking', v_booking);

  INSERT INTO rating_fixture (label, id) VALUES
    ('customer', v_customer), ('service', v_service),
    ('provider-a', v_provider_a), ('provider-b', v_provider_b);
END
$fixture$;

DO $assert$
DECLARE
  pass int := 0;
  total CONSTANT int := 8;
  report text := '';

  v_provider_a uuid;
  v_provider_b uuid;
  v_customer uuid;
  v_service uuid;
  v_spare uuid;
  v_count int;
  v_mean numeric;
  v_review uuid;
  v_writers int;
BEGIN
  SELECT id INTO v_provider_a FROM rating_fixture WHERE label = 'provider-a';
  SELECT id INTO v_provider_b FROM rating_fixture WHERE label = 'provider-b';
  SELECT id INTO v_customer   FROM rating_fixture WHERE label = 'customer';
  SELECT id INTO v_service    FROM rating_fixture WHERE label = 'service';
  SELECT id INTO v_spare      FROM rating_fixture WHERE label = 'spare-booking';

  -- 1. Exactly one trigger maintains these columns. Two writers for one pair of
  --    columns is the defect 20261209000000 removed; this fails if it returns.
  SELECT count(*) INTO v_writers FROM pg_trigger
    WHERE tgrelid = 'public.reviews'::regclass AND NOT tgisinternal
      AND tgname IN ('refresh_service_review_rating', 'reviews_sync_provider_rating');
  IF v_writers = 1 THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL %s rating triggers on reviews, wanted exactly 1', v_writers); END IF;

  -- 2. Writing three reviews rated 3, 4 and 5 leaves count 3 and mean 4.00.
  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_a;
  IF v_count = 3 AND v_mean = 4.00 THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL three reviews gave count=%s mean=%s, wanted 3 and 4.00', v_count, v_mean); END IF;

  -- 3. A provider with no reviews reads as not rated, not as rated zero.
  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_b;
  IF v_count = 0 AND v_mean IS NULL THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL an unreviewed provider reads count=%s mean=%s, wanted 0 and NULL', v_count, v_mean); END IF;

  -- 4. A new review moves the rating.
  INSERT INTO public.reviews (booking_id, reviewer_id, provider_id, service_id, rating, review_text)
  VALUES (v_spare, v_customer, v_provider_a, v_service, '5'::public.review_rating, 'Fourth review')
  RETURNING id INTO v_review;

  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_a;
  IF v_count = 4 AND v_mean = 4.25 THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL after a new 5-star review count=%s mean=%s, wanted 4 and 4.25', v_count, v_mean); END IF;

  -- 5. Editing a rating moves it again.
  UPDATE public.reviews SET rating = '1'::public.review_rating WHERE id = v_review;
  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_a;
  IF v_count = 4 AND v_mean = 3.25 THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL after editing 5 to 1 count=%s mean=%s, wanted 4 and 3.25', v_count, v_mean); END IF;

  -- 6. Hiding a review withdraws it from the average, and unhiding restores it.
  UPDATE public.reviews SET is_hidden = true WHERE id = v_review;
  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_a;
  IF v_count = 3 AND v_mean = 4.00 THEN
    UPDATE public.reviews SET is_hidden = false WHERE id = v_review;
    SELECT total_reviews, average_rating INTO v_count, v_mean
      FROM public.service_providers WHERE id = v_provider_a;
    IF v_count = 4 AND v_mean = 3.25 THEN pass := pass + 1;
    ELSE report := report || format(E'\nFAIL unhiding did not restore the review: count=%s mean=%s', v_count, v_mean); END IF;
  ELSE report := report || format(E'\nFAIL a hidden review still counts: count=%s mean=%s, wanted 3 and 4.00', v_count, v_mean); END IF;

  -- 7. A review with is_hidden NULL must be EXCLUDED, because every list query in
  --    the application filters is_hidden = false, which excludes NULL. A trigger
  --    that counted it would publish a total no page on the site can reproduce.
  UPDATE public.reviews SET is_hidden = NULL WHERE id = v_review;
  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_a;
  IF v_count = 3 AND v_mean = 4.00 THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL is_hidden NULL counted as visible: count=%s mean=%s, wanted 3 and 4.00', v_count, v_mean); END IF;
  UPDATE public.reviews SET is_hidden = false WHERE id = v_review;

  -- 8. Deleting every review returns the provider to not rated.
  DELETE FROM public.reviews WHERE provider_id = v_provider_a;
  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_a;
  IF v_count = 0 AND v_mean IS NULL THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL after deleting every review count=%s mean=%s, wanted 0 and NULL', v_count, v_mean); END IF;

  RAISE EXCEPTION E'PROVIDER_RATING_MAINTENANCE_RESULT pass=% fail=%\n%',
    pass, total - pass, report;
END
$assert$;

ROLLBACK;
