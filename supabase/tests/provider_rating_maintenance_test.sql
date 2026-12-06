-- A review must move the provider's rating, and withdrawing one must move it back.
--
-- The fixture writes its reviews BEFORE the migration is applied, which is the
-- state the live database was in: rows in reviews, nothing maintaining the
-- columns that are displayed. The first two assertions are therefore about the
-- backfill, and the rest are about the trigger.
--
-- reviews.booking_id is UNIQUE (review_one_per_booking), so each review needs
-- its own booking.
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
  -- Suites run against a fully migrated database, so the trigger this migration
  -- installs is already there. Drop it for the length of this transaction to
  -- recreate the state the live database was actually in: reviews accumulating
  -- with nothing maintaining the displayed columns. The \ir below puts it back,
  -- and the ROLLBACK restores it either way, DDL being transactional here.
  DROP TRIGGER IF EXISTS reviews_sync_provider_rating ON public.reviews;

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

  -- A fourth job for provider A, not yet reviewed. The trigger cases use it.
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

  -- Prove the starting state is the broken one: nothing has written these.
  IF EXISTS (SELECT 1 FROM public.service_providers
              WHERE id = v_provider_a AND average_rating IS NOT NULL) THEN
    RAISE EXCEPTION 'fixture invalid: average_rating was already set before the migration';
  END IF;
END
$fixture$;

\ir ../migrations/20261207010000_maintain_provider_rating_from_reviews.sql
\ir ../migrations/20261207010000_maintain_provider_rating_from_reviews.sql

DO $assert$
DECLARE
  pass int := 0;
  total CONSTANT int := 9;
  report text := '';

  v_provider_a uuid;
  v_provider_b uuid;
  v_customer uuid;
  v_service uuid;
  v_spare uuid;
  v_count int;
  v_mean numeric;
  v_review uuid;
BEGIN
  SELECT id INTO v_provider_a FROM rating_fixture WHERE label = 'provider-a';
  SELECT id INTO v_provider_b FROM rating_fixture WHERE label = 'provider-b';
  SELECT id INTO v_customer   FROM rating_fixture WHERE label = 'customer';
  SELECT id INTO v_service    FROM rating_fixture WHERE label = 'service';
  SELECT id INTO v_spare      FROM rating_fixture WHERE label = 'spare-booking';

  -- 1. The backfill reached reviews written before the trigger existed.
  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_a;
  IF v_count = 3 AND v_mean = 4.00 THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL backfill gave count=%s mean=%s, wanted 3 and 4.00', v_count, v_mean); END IF;

  -- 2. A provider with no reviews reads as not rated, not as rated zero.
  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_b;
  IF v_count = 0 AND v_mean IS NULL THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL an unreviewed provider reads count=%s mean=%s, wanted 0 and NULL', v_count, v_mean); END IF;

  -- 3. A new review moves the rating.
  INSERT INTO public.reviews (booking_id, reviewer_id, provider_id, service_id, rating, review_text)
  VALUES (v_spare, v_customer, v_provider_a, v_service, '5'::public.review_rating, 'Fourth review')
  RETURNING id INTO v_review;

  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_a;
  IF v_count = 4 AND v_mean = 4.25 THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL after a new 5-star review count=%s mean=%s, wanted 4 and 4.25', v_count, v_mean); END IF;

  -- 4. Editing a rating moves it again.
  UPDATE public.reviews SET rating = '1'::public.review_rating WHERE id = v_review;
  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_a;
  IF v_count = 4 AND v_mean = 3.25 THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL after editing 5 to 1 count=%s mean=%s, wanted 4 and 3.25', v_count, v_mean); END IF;

  -- 5. Hiding a review withdraws it from the average.
  UPDATE public.reviews SET is_hidden = true WHERE id = v_review;
  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_a;
  IF v_count = 3 AND v_mean = 4.00 THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL a hidden review still counts: count=%s mean=%s, wanted 3 and 4.00', v_count, v_mean); END IF;

  -- 6. Unhiding brings it back.
  UPDATE public.reviews SET is_hidden = false WHERE id = v_review;
  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_a;
  IF v_count = 4 AND v_mean = 3.25 THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL unhiding did not restore the review: count=%s mean=%s', v_count, v_mean); END IF;

  -- 7. Moving a review to another provider corrects both sides.
  UPDATE public.reviews SET provider_id = v_provider_b WHERE id = v_review;
  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_a;
  IF v_count = 3 AND v_mean = 4.00 THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL the old provider kept a moved review: count=%s mean=%s', v_count, v_mean); END IF;

  SELECT total_reviews, average_rating INTO v_count, v_mean
    FROM public.service_providers WHERE id = v_provider_b;
  IF v_count = 1 AND v_mean = 1.00 THEN pass := pass + 1;
  ELSE report := report || format(E'\nFAIL the new provider did not gain the moved review: count=%s mean=%s', v_count, v_mean); END IF;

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
