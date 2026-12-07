-- Issue opted-in rent bills even when no tenant or landlord opens the app.
-- Vanilla PostgreSQL used by CI has no pg_cron. The protected application
-- recovery endpoint can also process the same idempotent sweep.
DO $schedule$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron')
      AND 'pg_cron' = ANY (regexp_split_to_array(current_setting('shared_preload_libraries'), '\s*,\s*')) THEN
      EXECUTE 'CREATE EXTENSION IF NOT EXISTS pg_cron';
    ELSE
      RAISE NOTICE 'pg_cron unavailable; use the protected rent billing recovery endpoint';
      RETURN;
    END IF;
  END IF;

  EXECUTE 'SELECT cron.schedule($1, $2, $3)'
    USING 'mitasafi-rent-billing', '2-59/5 * * * *',
      'SELECT public.issue_due_rent_bills(100)';
END;
$schedule$;
