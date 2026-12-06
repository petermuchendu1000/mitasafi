-- Run on a local or CI database after applying the migrations.
-- The test changes catalog rows, replays the seed, and rolls all changes back.
BEGIN;

CREATE TEMP TABLE kenya_catalog_seed_expected_search (
  query text PRIMARY KEY,
  slug text NOT NULL
) ON COMMIT DROP;

INSERT INTO kenya_catalog_seed_expected_search (query, slug) VALUES
  ('mama fua', 'at-home-hand-laundry'),
  ('exhauster', 'septic-exhauster-service'),
  ('fundi wa tiles', 'tile-floor-installation'),
  ('fundi wa stima', 'house-wiring'),
  ('fundi wa mbao', 'custom-furniture-build'),
  ('instant shower installation', 'water-heater-installation'),
  ('dstv installation', 'tv-aerial-and-decoder-installation'),
  ('apartment water submeter', 'private-water-submeter-installation'),
  ('biodigester maintenance', 'biodigester-wastewater-servicing');

UPDATE public.service_categories
SET name = 'Cleaning and Turnovers',
    meta_title = 'Locally curated cleaning title',
    meta_description = 'Locally curated cleaning description.'
WHERE slug = 'cleaning';

UPDATE public.service_subcategories
SET name = 'Property Hard-Surface Care'
WHERE slug = 'cleaning-hard-surfaces';

UPDATE public.services
SET name = 'Curated AC Service', keywords = ARRAY['custom AC contract'],
    description = 'A description edited after catalog publication.'
WHERE slug = 'ac-maintenance-service';

UPDATE public.services
SET name = 'Catalog QA Unpublished Marker', is_active = false,
    keywords = ARRAY['catalog qa unpublished marker']
WHERE slug = 'commercial-floor-stripping-and-sealing';

CREATE TEMP VIEW kenya_catalog_seed_curated_rows AS
SELECT jsonb_build_object(
  'category', (SELECT to_jsonb(category) FROM public.service_categories AS category WHERE slug = 'cleaning'),
  'subcategory', (SELECT to_jsonb(subcategory) FROM public.service_subcategories AS subcategory WHERE slug = 'cleaning-hard-surfaces'),
  'preexisting service', (SELECT to_jsonb(service) FROM public.services AS service WHERE slug = 'ac-maintenance-service'),
  'unpublished service', (SELECT to_jsonb(service) FROM public.services AS service WHERE slug = 'commercial-floor-stripping-and-sealing')
) AS rows;

CREATE TEMP TABLE kenya_catalog_seed_curated_before ON COMMIT DROP AS
SELECT rows FROM kenya_catalog_seed_curated_rows;

CREATE TEMP VIEW kenya_catalog_seed_non_catalog_state AS
SELECT jsonb_build_object(
  'auth users', (SELECT count(*) FROM auth.users),
  'provider profiles', (SELECT count(*) FROM public.service_providers),
  'provider offers', (SELECT count(*) FROM public.provider_services),
  'booking payments', (SELECT count(*) FROM public.booking_payments),
  'rent payments', (SELECT count(*) FROM public.payments),
  'provider payouts', (SELECT count(*) FROM public.provider_payouts),
  'payment-related policies', (
    SELECT jsonb_agg(to_jsonb(policy) ORDER BY policy.schemaname, policy.tablename, policy.policyname)
    FROM pg_policies AS policy
    WHERE policy.tablename ~ '(payment|payout|wallet|mpesa)'
  )
) AS state;

CREATE TEMP TABLE kenya_catalog_seed_non_catalog_before ON COMMIT DROP AS
SELECT state FROM kenya_catalog_seed_non_catalog_state;

-- Recreate an absent seed row so this replay exercises catalog inserts as well
-- as conflicts. Do not touch a row already used by a booking or provider offer.
CREATE TEMP TABLE kenya_catalog_seed_removed ON COMMIT DROP AS
WITH removed AS (
  DELETE FROM public.services AS service
  WHERE service.slug = 'new-lawn-and-turf-laying'
    AND NOT EXISTS (SELECT 1 FROM public.bookings WHERE service_id = service.id)
    AND NOT EXISTS (SELECT 1 FROM public.provider_services WHERE service_id = service.id)
  RETURNING service.slug
)
SELECT slug FROM removed;

\ir ../migrations/20261207020000_seed_kenya_service_catalog.sql

DO $$
DECLARE
  passed int := 0;
  failed int := 0;
  report text := '';
  client_role text;
  unmatched text;
BEGIN
  IF (SELECT count(*) FROM public.service_catalog_public) >= 540
    AND (SELECT count(*) FROM public.service_categories WHERE is_active IS TRUE) >= 28
    AND (SELECT count(*) FROM public.service_subcategories WHERE is_active IS TRUE) >= 175
    AND NOT EXISTS (
      SELECT 1 FROM public.service_subcategories AS subcategory
      WHERE subcategory.is_active IS TRUE AND NOT EXISTS (
        SELECT 1 FROM public.service_catalog_public AS service WHERE service.subcategory_id = subcategory.id
      )
    )
  THEN
    passed := passed + 1;
  ELSE
    failed := failed + 1;
    report := report || E'\nFAIL catalog must cover at least 540 services, 28 categories and 175 populated subcategories';
  END IF;

  IF (SELECT count(*) FROM public.service_catalog_public WHERE cardinality(keywords) >= 2) >= 430 THEN
    passed := passed + 1;
  ELSE
    failed := failed + 1;
    report := report || E'\nFAIL fewer than 430 published services have at least two search aliases';
  END IF;

  IF EXISTS (SELECT 1 FROM kenya_catalog_seed_removed)
    AND EXISTS (
      SELECT 1 FROM kenya_catalog_seed_removed AS removed
      JOIN public.service_catalog_public AS actual USING (slug)
      WHERE actual.category_slug = 'landscaping' AND actual.subcategory_slug = 'lawn-care'
    )
  THEN
    passed := passed + 1;
  ELSE
    failed := failed + 1;
    report := report || E'\nFAIL replay did not repopulate an absent landscaping service';
  END IF;

  IF (SELECT rows FROM kenya_catalog_seed_curated_before) = (SELECT rows FROM kenya_catalog_seed_curated_rows)
    AND (SELECT bool_and(value <> 'null'::jsonb)
      FROM kenya_catalog_seed_curated_rows AS snapshot CROSS JOIN LATERAL jsonb_each(snapshot.rows))
  THEN
    passed := passed + 1;
  ELSE
    failed := failed + 1;
    report := report || E'\nFAIL replay changed a curated category, subcategory, preexisting service, or unpublished service';
  END IF;

  IF (SELECT state FROM kenya_catalog_seed_non_catalog_before) = (SELECT state FROM kenya_catalog_seed_non_catalog_state) THEN
    passed := passed + 1;
  ELSE
    failed := failed + 1;
    report := report || E'\nFAIL replay created account, provider, offer, payment, or payout records, or changed a payment policy';
  END IF;

  SELECT string_agg(expected.query, ', ' ORDER BY expected.query) INTO unmatched
  FROM kenya_catalog_seed_expected_search AS expected
  WHERE NOT EXISTS (
    SELECT 1 FROM public.service_catalog_public AS service
    WHERE service.slug = expected.slug AND EXISTS (
      SELECT 1 FROM unnest(service.keywords) AS keyword WHERE lower(keyword) = expected.query
    )
  );
  IF unmatched IS NULL THEN
    passed := passed + 1;
  ELSE
    failed := failed + 1;
    report := report || E'\nFAIL missing exact local aliases for ' || unmatched;
  END IF;

  IF NOT has_function_privilege('anon', 'public.save_service_catalog_entry(text,uuid,jsonb,uuid,timestamptz)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.save_service_catalog_entry(text,uuid,jsonb,uuid,timestamptz)', 'EXECUTE')
    AND has_function_privilege('service_role', 'public.save_service_catalog_entry(text,uuid,jsonb,uuid,timestamptz)', 'EXECUTE')
  THEN
    passed := passed + 1;
  ELSE
    failed := failed + 1;
    report := report || E'\nFAIL the write RPC no longer respects the catalog admin boundary';
  END IF;

  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    EXECUTE format('SET LOCAL ROLE %I', client_role);
    IF (SELECT count(*) FROM public.service_catalog_public) >= 540
      AND EXISTS (
        SELECT 1 FROM public.search_published_service_catalog('  MaMa   Fua  ', 1) AS hit
        JOIN public.service_catalog_public AS service USING (id)
        WHERE service.slug = 'at-home-hand-laundry' AND hit.category_slug = 'laundry'
      )
      AND EXISTS (
        SELECT 1 FROM public.search_published_service_catalog('exhauster', 1) AS hit
        JOIN public.service_catalog_public AS service USING (id)
        WHERE service.slug = 'septic-exhauster-service' AND hit.category_slug = 'waste-management'
      )
      AND EXISTS (
        SELECT 1 FROM public.search_published_service_catalog('fundi wa tiles', 1) AS hit
        JOIN public.service_catalog_public AS service USING (id)
        WHERE service.slug = 'tile-floor-installation' AND hit.category_slug = 'flooring'
      )
    THEN
      passed := passed + 1;
    ELSE
      failed := failed + 1;
      report := report || format(E'\nFAIL %s cannot browse or discover all three expected local services', client_role);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.service_catalog_public WHERE slug = 'commercial-floor-stripping-and-sealing'
    ) AND NOT EXISTS (
      SELECT 1 FROM public.search_published_service_catalog('catalog qa unpublished marker', 5)
    )
    THEN
      passed := passed + 1;
    ELSE
      failed := failed + 1;
      report := report || format(E'\nFAIL %s can discover a service unpublished after the first seed', client_role);
    END IF;
    RESET ROLE;
  END LOOP;

  RAISE EXCEPTION E'KENYA_SERVICE_CATALOG_SEED_RESULT pass=% fail=%\n%', passed, failed, report;
END
$$;

ROLLBACK;
