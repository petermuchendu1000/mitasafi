-- =============================================================================
-- A weekly working-hours row must mean every week, and a blocked row must block.
-- =============================================================================
-- WHAT WAS WRONG
--
-- save_provider_working_hours() stores a provider's weekly schedule as seven
-- rows in provider_availability_intervals, each one anchored to a concrete date
-- in the week the provider pressed Save, with the repeat expressed in
-- recurrence_rule as FREQ=WEEKLY;BYDAY=MO and so on.
--
-- check_provider_can_accept() never read recurrence_rule. It asked only
--
--     available_from <= p_busy_from AND available_to >= p_busy_to
--
-- so a schedule saved during the week of 2026-12-04 covered exactly that week.
-- From the following Monday the provider was unbookable, every day, forever,
-- with the reason "Not available 08:00-10:00" against hours they had declared
-- as open. The booking trigger calls this function, so the provider could not
-- be booked at all. recurrence_rule had one writer and no readers anywhere in
-- the database or in src/.
--
-- The second fault is in the same expression. The intervals table has carried
-- is_exception since it was introduced, documented there as
--
--     is_exception=TRUE = blocked time (vacation, holidays)
--     is_exception=FALSE = available time
--
-- and check_provider_availability_interval() honours it. But that function has
-- no callers; check_provider_can_accept() replaced it and dropped the flag, so
-- a vacation block read as availability. A provider who marked themselves away
-- stayed bookable for the whole period.
--
-- WHAT THIS CHANGES
--
-- 1. A row whose recurrence_rule is FREQ=WEEKLY;BYDAY=<day> now matches on
--    every such weekday, using the clock times of the anchor row. Times are
--    compared in Africa/Nairobi, the zone the application writes and reads
--    these rows in (src/lib/booking-time.ts), so "08:00 to 18:00" means the
--    provider's own 08:00 to 18:00.
-- 2. A row with is_exception = TRUE no longer grants availability. It withdraws
--    it: any overlap with the requested window refuses the booking.
-- 3. "Has this provider declared availability at all" now looks only at
--    is_exception = FALSE rows. Without this, a provider whose only rows are
--    vacation blocks would count as having declared a schedule, and so become
--    unbookable at every other time too. Blocked time is not a schedule.
--
-- Rows with a NULL recurrence_rule keep their current meaning exactly: one
-- concrete window, matched by containment. That is what 2496 of the 2503 live
-- rows are, and none of them change behaviour here.
--
-- DELIBERATELY NOT CHANGED
--
-- provider_availability_intervals.service_id is still ignored, so a row scoped
-- to one service grants availability for all of them.
-- check_provider_availability_interval() filters it as
-- (service_id = p_service_id OR service_id IS NULL). Every one of the 2503
-- live rows has service_id IS NULL, so adding that filter would be a provable
-- no-op today and a silent behaviour change for whoever first uses a
-- service-scoped row. It is reported rather than folded into this migration.
--
-- The legacy provider_availability branch is untouched. The table raises on
-- write and holds zero rows.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.check_provider_can_accept(
  p_provider_id uuid,
  p_service_id uuid,
  p_busy_from timestamptz,
  p_busy_to timestamptz,
  p_is_emergency boolean DEFAULT false,
  p_exclude_booking_id uuid DEFAULT NULL::uuid
)
RETURNS TABLE(can_accept boolean, reason text, availability_ok boolean, capacity_ok boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- The zone the provider's clock times are written and read in. Africa/Nairobi
  -- has no daylight saving, so a stored window never shifts under us.
  c_zone CONSTANT text := 'Africa/Nairobi';
  v_availability_ok BOOLEAN;
  v_has_declared_availability BOOLEAN;
  v_blocked BOOLEAN;
  v_local_from TIMESTAMP;
  v_local_to TIMESTAMP;
  v_capacity_result RECORD;
BEGIN
  IF p_is_emergency THEN
    v_availability_ok := TRUE; -- Emergencies bypass availability
  ELSE
    v_local_from := p_busy_from AT TIME ZONE c_zone;
    v_local_to   := p_busy_to   AT TIME ZONE c_zone;

    -- Has this provider declared any OPEN time, in either store? Blocked rows
    -- are excluded on purpose: they say when the provider is away, not when
    -- they work, and counting them as a schedule would make a provider who
    -- only ever marked a holiday unbookable for the rest of the year.
    SELECT
      EXISTS (SELECT 1 FROM provider_availability_intervals
               WHERE provider_id = p_provider_id
                 AND is_active = TRUE
                 AND is_exception IS NOT TRUE)
      OR
      EXISTS (SELECT 1 FROM provider_availability
               WHERE provider_id = p_provider_id AND is_active = TRUE)
    INTO v_has_declared_availability;

    IF NOT v_has_declared_availability THEN
      -- NOT CONFIGURED IS NOT THE SAME AS NEVER AVAILABLE. A provider who has
      -- not set working hours must not become unbookable; treating silence as
      -- "unavailable" flags every one of their bookings for reassignment.
      v_availability_ok := TRUE;
    ELSE
      -- Declared, so respect it. Check BOTH stores: the application writes
      -- provider_availability_intervals (profile/actions.ts:156,766,818,886 and
      -- providers.ts:517), while this function once read only
      -- provider_availability, which has ZERO write sites anywhere in src.
      SELECT
        EXISTS (
          -- A one-off window, matched by containment.
          SELECT 1 FROM provider_availability_intervals
          WHERE provider_id = p_provider_id
            AND is_active = TRUE
            AND is_exception IS NOT TRUE
            AND recurrence_rule IS NULL
            AND available_from <= p_busy_from
            AND available_to   >= p_busy_to
        )
        OR
        EXISTS (
          -- A weekly window. The anchor row's DATE is only a carrier for its
          -- clock times; BYDAY says which weekday it repeats on. Two candidate
          -- dates are tested so a window that runs past local midnight is still
          -- found from the day it started on.
          SELECT 1
          FROM provider_availability_intervals pai
          CROSS JOIN LATERAL (
            SELECT (pai.available_from AT TIME ZONE c_zone) AS anchor_from,
                   (pai.available_to   AT TIME ZONE c_zone) AS anchor_to
          ) anchor
          CROSS JOIN LATERAL (
            SELECT candidate::date AS occurrence_date
            FROM generate_series(v_local_from::date - 1,
                                 v_local_from::date,
                                 INTERVAL '1 day') AS candidate
          ) occurrence
          WHERE pai.provider_id = p_provider_id
            AND pai.is_active = TRUE
            AND pai.is_exception IS NOT TRUE
            AND pai.recurrence_rule ~ '^FREQ=WEEKLY;BYDAY=(SU|MO|TU|WE|TH|FR|SA)$'
            AND EXTRACT(DOW FROM occurrence.occurrence_date) =
                CASE substring(pai.recurrence_rule FROM 'BYDAY=(..)$')
                  WHEN 'SU' THEN 0 WHEN 'MO' THEN 1 WHEN 'TU' THEN 2
                  WHEN 'WE' THEN 3 WHEN 'TH' THEN 4 WHEN 'FR' THEN 5
                  WHEN 'SA' THEN 6
                END
            AND (occurrence.occurrence_date + anchor.anchor_from::time)
                  <= v_local_from
            AND (occurrence.occurrence_date + anchor.anchor_from::time)
                  + (anchor.anchor_to - anchor.anchor_from) >= v_local_to
        )
        OR
        EXISTS (
          SELECT 1 FROM provider_availability
          WHERE provider_id = p_provider_id
            AND is_active = TRUE
            AND day_of_week = EXTRACT(DOW FROM p_busy_from)
            AND start_time <= p_busy_from::TIME
            AND end_time   >= p_busy_to::TIME
        )
      INTO v_availability_ok;
    END IF;

    -- Blocked time withdraws availability, configured or not. A one-off block
    -- is matched by overlap; a weekly block by its occurrence on the day.
    SELECT
      EXISTS (
        SELECT 1 FROM provider_availability_intervals
        WHERE provider_id = p_provider_id
          AND is_active = TRUE
          AND is_exception IS TRUE
          AND recurrence_rule IS NULL
          AND tstzrange(available_from, available_to, '[)')
                && tstzrange(p_busy_from, p_busy_to, '[)')
      )
      OR
      EXISTS (
        SELECT 1
        FROM provider_availability_intervals pai
        CROSS JOIN LATERAL (
          SELECT (pai.available_from AT TIME ZONE c_zone) AS anchor_from,
                 (pai.available_to   AT TIME ZONE c_zone) AS anchor_to
        ) anchor
        CROSS JOIN LATERAL (
          SELECT candidate::date AS occurrence_date
          FROM generate_series(v_local_from::date - 1,
                               v_local_from::date,
                               INTERVAL '1 day') AS candidate
        ) occurrence
        WHERE pai.provider_id = p_provider_id
          AND pai.is_active = TRUE
          AND pai.is_exception IS TRUE
          AND pai.recurrence_rule ~ '^FREQ=WEEKLY;BYDAY=(SU|MO|TU|WE|TH|FR|SA)$'
          AND EXTRACT(DOW FROM occurrence.occurrence_date) =
              CASE substring(pai.recurrence_rule FROM 'BYDAY=(..)$')
                WHEN 'SU' THEN 0 WHEN 'MO' THEN 1 WHEN 'TU' THEN 2
                WHEN 'WE' THEN 3 WHEN 'TH' THEN 4 WHEN 'FR' THEN 5
                WHEN 'SA' THEN 6
              END
          AND tsrange(occurrence.occurrence_date + anchor.anchor_from::time,
                      occurrence.occurrence_date + anchor.anchor_from::time
                        + (anchor.anchor_to - anchor.anchor_from), '[)')
                && tsrange(v_local_from, v_local_to, '[)')
      )
    INTO v_blocked;

    IF v_blocked THEN
      v_availability_ok := FALSE;
    END IF;
  END IF;

  -- Check capacity
  SELECT * INTO v_capacity_result
  FROM check_provider_capacity_locked(
    p_provider_id, p_service_id, p_busy_from, p_busy_to, p_is_emergency,
    p_exclude_booking_id
  );

  -- Both must pass
  IF v_availability_ok AND v_capacity_result.capacity_available THEN
    RETURN QUERY SELECT TRUE, 'Available'::TEXT, TRUE, TRUE;
  ELSIF NOT v_availability_ok THEN
    RETURN QUERY SELECT FALSE,
      FORMAT('Not available %s-%s', p_busy_from::TIME, p_busy_to::TIME)::TEXT,
      FALSE, v_capacity_result.capacity_available;
  ELSE
    RETURN QUERY SELECT FALSE, v_capacity_result.reason, TRUE, FALSE;
  END IF;
END;
$function$;

-- CREATE OR REPLACE keeps existing grants, and the signature is unchanged, so
-- the revokes from 20260329000000 and 20260336000000 still hold. Re-assert
-- them anyway: a definer function reachable by anon is how that surface
-- reopened before.
REVOKE ALL ON FUNCTION public.check_provider_can_accept(
  uuid, uuid, timestamptz, timestamptz, boolean, uuid
) FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- Self-checks. Each one is capable of failing.
-- =============================================================================
DO $guard$
DECLARE
  c_signature CONSTANT text :=
    'public.check_provider_can_accept(uuid, uuid, timestamptz, timestamptz, boolean, uuid)';
  v_oid regprocedure;
  v_definition text;
BEGIN
  -- to_regprocedure returns NULL for a signature that does not exist, where a
  -- regprocedure cast would raise with a less useful message.
  v_oid := to_regprocedure(c_signature);

  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'check_provider_can_accept is missing its expected signature';
  END IF;

  v_definition := pg_get_functiondef(v_oid);

  IF v_definition NOT LIKE '%recurrence_rule%' THEN
    RAISE EXCEPTION 'the availability check still does not read recurrence_rule';
  END IF;

  IF v_definition NOT LIKE '%is_exception IS TRUE%' THEN
    RAISE EXCEPTION 'the availability check still does not treat blocked time as blocking';
  END IF;

  IF has_function_privilege('anon', v_oid, 'EXECUTE')
     OR has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'check_provider_can_accept is executable by a client role';
  END IF;

  RAISE NOTICE 'weekly availability now repeats and blocked time now blocks.';
END
$guard$;
