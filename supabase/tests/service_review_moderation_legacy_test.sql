-- Install and replay the actual migration over legacy fixtures, then roll them back.
BEGIN;

CREATE TEMP TABLE moderation_legacy_fixtures (
  visible_review uuid NOT NULL DEFAULT gen_random_uuid(),
  hidden_review uuid NOT NULL DEFAULT gen_random_uuid(),
  no_reason_review uuid NOT NULL DEFAULT gen_random_uuid()
) ON COMMIT DROP;
INSERT INTO moderation_legacy_fixtures DEFAULT VALUES;

ALTER TABLE public.reviews
  DROP CONSTRAINT reviews_flag_reason_is_private,
  DROP CONSTRAINT reviews_flag_status_is_private;

DO $$
DECLARE
  customer_user uuid := gen_random_uuid();
  provider_user uuid := gen_random_uuid();
  provider_record uuid;
  catalog_service uuid;
  catalog_type uuid;
  booking_record uuid;
  fixture record;
  legacy record;
BEGIN
  SELECT * INTO STRICT fixture FROM moderation_legacy_fixtures;
  INSERT INTO auth.users (id, email) VALUES
    (customer_user, 'legacy-reviewer@test.invalid'), (provider_user, 'legacy-provider@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (customer_user, 'legacy-reviewer@test.invalid'), (provider_user, 'legacy-provider@test.invalid');
  INSERT INTO public.service_providers (user_id, business_name)
  VALUES (provider_user, 'Legacy Review Test') RETURNING id INTO provider_record;
  SELECT id, service_type_id INTO STRICT catalog_service, catalog_type
  FROM public.services WHERE slug = 'standard-house-cleaning';

  FOR legacy IN SELECT * FROM (VALUES
    (fixture.visible_review, false, 'Private legacy reason'),
    (fixture.hidden_review, true, 'Private historical reason'),
    (fixture.no_reason_review, false, NULL)
  ) AS choices(review_id, hidden, reason)
  LOOP
    INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
    VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted')
    RETURNING id INTO booking_record;
    INSERT INTO public.reviews (id, booking_id, reviewer_id, provider_id, service_id, rating,
      is_flagged, flag_reason, is_hidden, created_at, updated_at)
    VALUES (legacy.review_id, booking_record, customer_user, provider_record, catalog_service, '4',
      true, legacy.reason, legacy.hidden, '2026-12-01 09:00:00+00', '2026-12-02 10:00:00+00');
  END LOOP;

  UPDATE public.service_providers SET total_reviews = 99, average_rating = 1.00 WHERE id = provider_record;
END
$$;

\ir ../migrations/20261206050000_service_review_moderation.sql
\ir ../migrations/20261206050000_service_review_moderation.sql

DO $$
DECLARE
  fixture record;
  pass int := 0;
BEGIN
  SELECT * INTO STRICT fixture FROM moderation_legacy_fixtures;
  IF NOT EXISTS (SELECT 1 FROM public.review_reports
      WHERE review_id = fixture.visible_review AND status = 'pending' AND reporter_id IS NULL
        AND reason = 'Private legacy reason' AND reported_at = '2026-12-02 10:00:00+00'::timestamptz) THEN
    RAISE EXCEPTION 'FAIL legacy pending report did not keep the private reason and best known timestamp';
  END IF;
  pass := pass + 1;

  IF NOT EXISTS (SELECT 1 FROM public.review_reports
      WHERE review_id = fixture.hidden_review AND status = 'hidden' AND reporter_id IS NULL
        AND reason = 'Private historical reason' AND decided_at IS NOT NULL) THEN
    RAISE EXCEPTION 'FAIL legacy hidden review lost its historical reason or was queued again';
  END IF;
  pass := pass + 1;

  IF NOT EXISTS (SELECT 1 FROM public.review_reports
      WHERE review_id = fixture.no_reason_review AND status = 'pending' AND reason = 'Reason unavailable')
    OR (SELECT count(*) FROM public.review_reports
        WHERE review_id IN (fixture.visible_review, fixture.hidden_review, fixture.no_reason_review)) <> 3 THEN
    RAISE EXCEPTION 'FAIL a legacy flag without a reason was lost or replay added duplicate records';
  END IF;
  pass := pass + 1;

  IF EXISTS (SELECT 1 FROM public.reviews
      WHERE id IN (fixture.visible_review, fixture.hidden_review, fixture.no_reason_review) AND flag_reason IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM public.reviews WHERE id = fixture.visible_review AND is_flagged IS FALSE)
    OR NOT EXISTS (SELECT 1 FROM public.reviews WHERE id = fixture.hidden_review AND is_flagged IS FALSE AND is_hidden IS TRUE) THEN
    RAISE EXCEPTION 'FAIL public reasons were not scrubbed or a review flag no longer matches its disposition';
  END IF;
  pass := pass + 1;

  IF NOT EXISTS (SELECT 1 FROM public.service_providers AS provider
      JOIN public.reviews AS review ON review.provider_id = provider.id
      WHERE review.id = fixture.visible_review AND provider.total_reviews = 2 AND provider.average_rating = 4.00) THEN
    RAISE EXCEPTION 'FAIL legacy provider rating totals were not reconciled against visible reviews';
  END IF;
  pass := pass + 1;

  RAISE EXCEPTION 'SERVICE_REVIEW_MODERATION_LEGACY_RESULT pass=% fail=0', pass;
END
$$;

ROLLBACK;
