-- A weekly schedule must repeat, and a blocked window must block.
--
-- Every case reads availability_ok rather than can_accept, so capacity is not
-- part of the verdict. The fixtures carry no provider_services row and no
-- bookings, which check_provider_capacity_locked tolerates.
--
-- Clock times are written in Africa/Nairobi, the zone the application stores
-- and reads these rows in, so the fixtures say what a provider would have typed.
BEGIN;

CREATE TEMP TABLE recurrence_fixtures (
  fixture text PRIMARY KEY,
  user_id uuid NOT NULL DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL DEFAULT gen_random_uuid()
) ON COMMIT DROP;

INSERT INTO recurrence_fixtures (fixture)
VALUES ('weekly'), ('one-off'), ('weekly-plus-block'), ('block-only');

INSERT INTO auth.users (id, email)
SELECT user_id, fixture || '@recurrence.test.invalid' FROM recurrence_fixtures;

INSERT INTO public.profiles (id, email)
SELECT user_id, fixture || '@recurrence.test.invalid' FROM recurrence_fixtures;

INSERT INTO public.service_providers (id, user_id, business_name, is_verified, is_active, account_status)
SELECT provider_id, user_id, fixture, true, true, 'active' FROM recurrence_fixtures;

-- 'weekly': Monday 08:00-18:00, anchored to Monday 2026-12-07, the way
-- save_provider_working_hours() writes it.
INSERT INTO public.provider_availability_intervals
  (provider_id, available_from, available_to, recurrence_rule, is_exception, is_active)
SELECT provider_id,
       '2026-12-07 08:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
       '2026-12-07 18:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
       'FREQ=WEEKLY;BYDAY=MO', false, true
FROM recurrence_fixtures WHERE fixture IN ('weekly', 'weekly-plus-block');

-- 'one-off': a single concrete window, no recurrence. This is the shape 2496 of
-- the 2503 live rows have, and it must behave exactly as it did before.
INSERT INTO public.provider_availability_intervals
  (provider_id, available_from, available_to, recurrence_rule, is_exception, is_active)
SELECT provider_id,
       '2026-12-28 08:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
       '2026-12-28 18:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
       NULL, false, true
FROM recurrence_fixtures WHERE fixture = 'one-off';

-- A vacation block over Monday 2026-12-28, for the provider who also has open
-- Monday hours, and for the provider who has nothing else at all.
INSERT INTO public.provider_availability_intervals
  (provider_id, available_from, available_to, recurrence_rule, is_exception, is_active)
SELECT provider_id,
       '2026-12-28 09:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
       '2026-12-28 13:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
       NULL, true, true
FROM recurrence_fixtures WHERE fixture IN ('weekly-plus-block', 'block-only');

\ir ../migrations/20261206070000_availability_honours_recurrence.sql
\ir ../migrations/20261206070000_availability_honours_recurrence.sql

DO $$
DECLARE
  pass int := 0;
  total CONSTANT int := 11;
  report text := '';

  v_ok boolean;
  v_weekly uuid;
  v_oneoff uuid;
  v_weekly_block uuid;
  v_block_only uuid;
BEGIN
  SELECT provider_id INTO v_weekly       FROM recurrence_fixtures WHERE fixture = 'weekly';
  SELECT provider_id INTO v_oneoff       FROM recurrence_fixtures WHERE fixture = 'one-off';
  SELECT provider_id INTO v_weekly_block FROM recurrence_fixtures WHERE fixture = 'weekly-plus-block';
  SELECT provider_id INTO v_block_only   FROM recurrence_fixtures WHERE fixture = 'block-only';

  -- 1. The same weekday three weeks after the anchor is open. This is the
  --    defect: before the fix the schedule covered only its anchor week.
  SELECT availability_ok INTO v_ok FROM check_provider_can_accept(
    v_weekly, NULL,
    '2026-12-28 10:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
    '2026-12-28 12:00'::timestamp AT TIME ZONE 'Africa/Nairobi');
  IF v_ok THEN pass := pass + 1;
  ELSE report := report || E'\nFAIL a weekly Monday schedule did not cover a later Monday'; END IF;

  -- 2. A different weekday in that later week is not open.
  SELECT availability_ok INTO v_ok FROM check_provider_can_accept(
    v_weekly, NULL,
    '2026-12-29 10:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
    '2026-12-29 12:00'::timestamp AT TIME ZONE 'Africa/Nairobi');
  IF NOT v_ok THEN pass := pass + 1;
  ELSE report := report || E'\nFAIL a Monday-only schedule accepted a Tuesday'; END IF;

  -- 3. The recurrence carries the anchor's clock times, so after hours is shut.
  SELECT availability_ok INTO v_ok FROM check_provider_can_accept(
    v_weekly, NULL,
    '2026-12-28 19:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
    '2026-12-28 20:00'::timestamp AT TIME ZONE 'Africa/Nairobi');
  IF NOT v_ok THEN pass := pass + 1;
  ELSE report := report || E'\nFAIL a 08:00-18:00 schedule accepted 19:00'; END IF;

  -- 4. A window that runs past closing is refused even though it starts inside.
  SELECT availability_ok INTO v_ok FROM check_provider_can_accept(
    v_weekly, NULL,
    '2026-12-28 17:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
    '2026-12-28 19:30'::timestamp AT TIME ZONE 'Africa/Nairobi');
  IF NOT v_ok THEN pass := pass + 1;
  ELSE report := report || E'\nFAIL a job overrunning closing time was accepted'; END IF;

  -- 5. The anchor week itself still works. No regression on the old behaviour.
  SELECT availability_ok INTO v_ok FROM check_provider_can_accept(
    v_weekly, NULL,
    '2026-12-07 10:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
    '2026-12-07 12:00'::timestamp AT TIME ZONE 'Africa/Nairobi');
  IF v_ok THEN pass := pass + 1;
  ELSE report := report || E'\nFAIL the anchor week stopped working'; END IF;

  -- 6. A one-off row still matches by containment, as every live row does.
  SELECT availability_ok INTO v_ok FROM check_provider_can_accept(
    v_oneoff, NULL,
    '2026-12-28 10:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
    '2026-12-28 12:00'::timestamp AT TIME ZONE 'Africa/Nairobi');
  IF v_ok THEN pass := pass + 1;
  ELSE report := report || E'\nFAIL a one-off window no longer covers its own interval'; END IF;

  -- 7. A one-off row does NOT leak into another week.
  SELECT availability_ok INTO v_ok FROM check_provider_can_accept(
    v_oneoff, NULL,
    '2027-01-04 10:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
    '2027-01-04 12:00'::timestamp AT TIME ZONE 'Africa/Nairobi');
  IF NOT v_ok THEN pass := pass + 1;
  ELSE report := report || E'\nFAIL a one-off window started repeating'; END IF;

  -- 8. Blocked time withdraws availability the provider otherwise declared.
  SELECT availability_ok INTO v_ok FROM check_provider_can_accept(
    v_weekly_block, NULL,
    '2026-12-28 10:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
    '2026-12-28 12:00'::timestamp AT TIME ZONE 'Africa/Nairobi');
  IF NOT v_ok THEN pass := pass + 1;
  ELSE report := report || E'\nFAIL a vacation block did not block a booking'; END IF;

  -- 9. The same provider is still open on that Monday outside the block.
  SELECT availability_ok INTO v_ok FROM check_provider_can_accept(
    v_weekly_block, NULL,
    '2026-12-28 14:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
    '2026-12-28 16:00'::timestamp AT TIME ZONE 'Africa/Nairobi');
  IF v_ok THEN pass := pass + 1;
  ELSE report := report || E'\nFAIL the block swallowed the rest of the working day'; END IF;

  -- 10. A provider whose only row is a block has declared no schedule, so they
  --     stay bookable outside it rather than becoming unbookable all year.
  SELECT availability_ok INTO v_ok FROM check_provider_can_accept(
    v_block_only, NULL,
    '2026-12-28 15:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
    '2026-12-28 16:00'::timestamp AT TIME ZONE 'Africa/Nairobi');
  IF v_ok THEN pass := pass + 1;
  ELSE report := report || E'\nFAIL a holiday block was mistaken for a whole schedule'; END IF;

  -- 11. An emergency still bypasses availability, blocked time included. The
  --     restructure moved the block check inside that branch, so prove it.
  SELECT availability_ok INTO v_ok FROM check_provider_can_accept(
    v_weekly_block, NULL,
    '2026-12-28 10:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
    '2026-12-28 12:00'::timestamp AT TIME ZONE 'Africa/Nairobi',
    true);
  IF v_ok THEN pass := pass + 1;
  ELSE report := report || E'\nFAIL an emergency no longer bypasses availability'; END IF;

  RAISE EXCEPTION E'PROVIDER_AVAILABILITY_RECURRENCE_RESULT pass=% fail=%\n%',
    pass, total - pass, report;
END
$$;

ROLLBACK;
