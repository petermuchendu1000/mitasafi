-- Run the migration against legacy and live fixtures. Roll back after the verdict.
BEGIN;

CREATE TEMP TABLE approved_review_fixtures (
  fixture text PRIMARY KEY,
  user_id uuid NOT NULL DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL DEFAULT gen_random_uuid(),
  verified boolean NOT NULL
) ON COMMIT DROP;

INSERT INTO approved_review_fixtures (fixture, verified)
VALUES ('legacy-approved', true), ('live-pending', true), ('unverified', false),
       ('no-documents', true), ('pending-documents', true);

INSERT INTO auth.users (id, email)
SELECT user_id, fixture || '@backfill.test.invalid' FROM approved_review_fixtures;

INSERT INTO public.profiles (id, email)
SELECT user_id, fixture || '@backfill.test.invalid' FROM approved_review_fixtures;

INSERT INTO public.service_providers (id, user_id, business_name, is_verified, is_active, account_status, updated_at)
SELECT provider_id, user_id, fixture, verified, fixture <> 'legacy-approved',
       CASE WHEN fixture = 'legacy-approved' THEN 'suspended' ELSE 'active' END,
       '2026-11-25 11:00:00+00'::timestamptz
FROM approved_review_fixtures;

INSERT INTO public.provider_documents (provider_id, document_type, document_url, status, created_at, reviewed_at, updated_at)
SELECT fixture.provider_id, doc.document_type, fixture.user_id::text || '/' || doc.document_type || '.png',
       doc.status, doc.created_at, doc.reviewed_at, doc.updated_at
FROM approved_review_fixtures AS fixture
JOIN (VALUES
  ('legacy-approved', 'national_id', 'approved', '2026-11-24 09:00:00+00'::timestamptz, '2026-11-25 10:00:00+00'::timestamptz, '2026-11-25 10:00:00+00'::timestamptz),
  ('legacy-approved', 'selfie_with_id', 'approved', '2026-11-24 12:00:00+00', '2026-11-25 11:00:00+00', '2026-11-25 11:30:00+00'),
  ('legacy-approved', 'professional_license', 'draft', '2026-12-01 09:00:00+00', NULL, '2026-12-01 09:00:00+00'),
  ('live-pending', 'national_id', 'approved', '2026-11-24 09:00:00+00', '2026-11-25 10:00:00+00', '2026-11-25 10:00:00+00'),
  ('unverified', 'national_id', 'approved', '2026-11-24 09:00:00+00', '2026-11-25 10:00:00+00', '2026-11-25 10:00:00+00'),
  ('pending-documents', 'national_id', 'pending', '2026-12-01 09:00:00+00', NULL, '2026-12-01 09:00:00+00')
) AS doc(fixture, document_type, status, created_at, reviewed_at, updated_at) USING (fixture);

INSERT INTO public.provider_verification_reviews (provider_id, status, submitted_at, updated_at)
SELECT provider_id, 'pending', '2026-12-01 11:00:00+00', '2026-12-02 11:00:00+00'
FROM approved_review_fixtures WHERE fixture = 'live-pending';

\ir ../migrations/20261206040000_backfill_approved_provider_verification_reviews.sql
\ir ../migrations/20261206040000_backfill_approved_provider_verification_reviews.sql

DO $$
DECLARE
  pass int := 0;
  report text := '';
BEGIN
  IF EXISTS (
    SELECT 1 FROM approved_review_fixtures AS fixture
    JOIN public.provider_verification_reviews AS review USING (provider_id)
    WHERE fixture.fixture = 'legacy-approved' AND review.status = 'approved' AND review.booking_id IS NULL
      AND review.submitted_at = '2026-11-24 12:00:00+00'::timestamptz
      AND review.updated_at = '2026-11-25 11:30:00+00'::timestamptz
  ) THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL legacy approval did not use approved-document timestamps';
  END IF;

  IF EXISTS (
    SELECT 1 FROM approved_review_fixtures AS fixture
    JOIN public.provider_verification_reviews AS review USING (provider_id)
    WHERE fixture.fixture = 'live-pending' AND review.status = 'pending'
      AND review.submitted_at = '2026-12-01 11:00:00+00'::timestamptz
      AND review.updated_at = '2026-12-02 11:00:00+00'::timestamptz
  ) THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL the backfill overwrote a live review';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM approved_review_fixtures AS fixture
    JOIN public.provider_verification_reviews AS review USING (provider_id)
    WHERE fixture.fixture IN ('unverified', 'no-documents', 'pending-documents')
  ) THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL a provider without approved history received a review';
  END IF;

  IF EXISTS (
    SELECT 1 FROM approved_review_fixtures AS fixture
    JOIN public.service_providers AS provider ON provider.id = fixture.provider_id
    WHERE fixture.fixture = 'legacy-approved' AND provider.is_verified IS TRUE
      AND provider.is_active IS FALSE AND provider.account_status = 'suspended'
      AND provider.phone IS NULL AND provider.updated_at = '2026-11-25 11:00:00+00'::timestamptz
  ) THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL the backfill changed provider account fields';
  END IF;

  RAISE EXCEPTION E'PROVIDER_APPROVED_REVIEW_BACKFILL_RESULT pass=% fail=%\n%', pass, 4 - pass, report;
END
$$;

ROLLBACK;
