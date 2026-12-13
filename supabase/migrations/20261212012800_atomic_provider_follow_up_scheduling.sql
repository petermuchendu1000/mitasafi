
-- A booking can keep any number of immutable past visits and one live reservation.
CREATE UNIQUE INDEX IF NOT EXISTS booking_commitments_one_active_per_booking
  ON public.booking_commitments (booking_id) WHERE status = 'active';

-- Retain the full lookup index previously supplied by the old constraint.
CREATE INDEX IF NOT EXISTS booking_commitments_booking_id_idx
  ON public.booking_commitments (booking_id);

ALTER TABLE public.booking_commitments
  DROP CONSTRAINT IF EXISTS one_commitment_per_booking;

-- A later visit may change the busy window through a matching, active, immutable
-- reservation. Other changes after commitment remain subject to the original guard.
CREATE OR REPLACE FUNCTION public.prevent_capacity_failure_after_commitment()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $commitment_guard$
BEGIN
  IF OLD.commitment_level IN ('hard', 'locked', 'irreversible') THEN
    IF NEW.status = 'needs_reassignment' THEN
      RAISE EXCEPTION 'Cannot reassign committed booking (commitment_level: %)', OLD.commitment_level
        USING HINT = 'Committed bookings have locked capacity. Use cancellation instead.',
              ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW.provider_id IS DISTINCT FROM OLD.provider_id THEN
      RAISE EXCEPTION 'Cannot change provider after commitment (commitment_level: %)', OLD.commitment_level
        USING HINT = 'Provider assignment is locked at confirmation.',
              ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF OLD.commitment_level IN ('locked', 'irreversible')
      AND (NEW.estimated_busy_from IS DISTINCT FROM OLD.estimated_busy_from
        OR NEW.estimated_busy_to IS DISTINCT FROM OLD.estimated_busy_to)
      AND (
        OLD.status IN ('confirmed', 'requires_followup', 'rework_required', 'customer_no_show')
        AND NEW.status = 'scheduled'
        AND NEW.service_id = OLD.service_id
        AND NEW.scheduled_start = NEW.estimated_busy_from
        AND (NEW.scheduled_end IS NULL OR NEW.scheduled_end <= NEW.estimated_busy_to)
        AND EXISTS (
          SELECT 1 FROM public.booking_commitments c
          WHERE c.booking_id = OLD.id AND c.status = 'active'
            AND c.provider_id = NEW.provider_id AND c.service_id = NEW.service_id
            AND c.committed_from = NEW.estimated_busy_from
            AND c.committed_to = NEW.estimated_busy_to
        )
      ) IS NOT TRUE
    THEN
      RAISE EXCEPTION 'Cannot change timing after scheduling (commitment_level: %)', OLD.commitment_level
        USING HINT = 'Time is locked once scheduled.', ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$commitment_guard$;

-- Both lifecycle operations serialize with scheduling on the booking row. A
-- delayed request from an earlier visit must not finalize a new active visit.
CREATE OR REPLACE FUNCTION public.release_commitment(p_booking_id uuid, p_reason text)
RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $release$
DECLARE
  current_status public.booking_status;
BEGIN
  SELECT status INTO current_status
    FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF current_status IN ('cancelled_customer', 'cancelled_provider', 'abandoned') THEN
    UPDATE public.booking_commitments
      SET status = 'released', released_at = now(), released_reason = p_reason
      WHERE booking_id = p_booking_id AND status = 'active';
    IF FOUND THEN RETURN true; END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.booking_commitments
    WHERE booking_id = p_booking_id AND status = 'active') THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.booking_commitments
    WHERE booking_id = p_booking_id AND status = 'released') THEN
    RETURN true;
  END IF;
  IF EXISTS (SELECT 1 FROM public.booking_commitments
    WHERE booking_id = p_booking_id AND status = 'completed') THEN
    RAISE EXCEPTION 'Cannot release completed commitment (booking %)', p_booking_id;
  END IF;
  RAISE EXCEPTION 'No commitment found for booking %', p_booking_id;
END;
$release$;

CREATE OR REPLACE FUNCTION public.complete_commitment(p_booking_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $complete$
DECLARE
  current_status public.booking_status;
BEGIN
  SELECT status INTO current_status
    FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF current_status IN ('completed', 'customer_confirmed', 'payment_pending',
    'payment_failed', 'resolved', 'disputed') THEN
    UPDATE public.booking_commitments SET status = 'completed', completed_at = now()
      WHERE booking_id = p_booking_id AND status = 'active';
    IF FOUND THEN RETURN true; END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.booking_commitments
    WHERE booking_id = p_booking_id AND status = 'active') THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.booking_commitments
    WHERE booking_id = p_booking_id AND status = 'completed') THEN
    RETURN true;
  END IF;
  IF EXISTS (SELECT 1 FROM public.booking_commitments
    WHERE booking_id = p_booking_id AND status = 'released') THEN
    RAISE EXCEPTION 'Cannot complete released commitment (booking %)', p_booking_id;
  END IF;
  RAISE EXCEPTION 'No commitment found for booking %', p_booking_id;
END;
$complete$;

CREATE OR REPLACE FUNCTION public.schedule_provider_booking_visit(
  p_actor_id uuid,
  p_booking_id uuid,
  p_scheduled_start timestamptz,
  p_expected_updated_at timestamptz,
  p_scheduled_end timestamptz DEFAULT NULL
)
RETURNS TABLE (
  outcome text,
  customer_id uuid,
  service_id uuid,
  provider_name text,
  scheduled_start timestamptz,
  notification_id uuid,
  email_enabled boolean
)
-- The existing booking status and capacity triggers resolve public names.
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $schedule$
DECLARE
  target_booking public.bookings%ROWTYPE;
  assigned_provider public.service_providers%ROWTYPE;
  provider_scope public.capacity_scope_type;
  busy_until timestamptz;
  emergency_sla integer;
  actual_status public.booking_status;
  booking_available boolean;
  commitment_available boolean;
  service_name text;
BEGIN
  email_enabled := false;
  SELECT * INTO target_booking FROM public.bookings b
    WHERE b.id = p_booking_id FOR UPDATE;
  IF FOUND AND target_booking.provider_id IS NOT NULL AND p_actor_id IS NOT NULL THEN
    SELECT * INTO assigned_provider FROM public.service_providers p
      WHERE p.id = target_booking.provider_id AND p.user_id = p_actor_id FOR SHARE;
  END IF;

  IF assigned_provider.id IS NULL THEN
    outcome := 'not_found';
    RETURN NEXT;
    RETURN;
  END IF;

  IF target_booking.status = 'scheduled'
    AND target_booking.scheduled_start IS NOT NULL
    AND target_booking.scheduled_start = p_scheduled_start
    AND target_booking.scheduled_end IS NOT DISTINCT FROM p_scheduled_end
    AND EXISTS (
      SELECT 1 FROM public.booking_commitments c
      WHERE c.booking_id = p_booking_id AND c.status = 'active'
        AND c.provider_id = assigned_provider.id AND c.service_id = target_booking.service_id
        AND c.committed_from = target_booking.estimated_busy_from
        AND c.committed_to = target_booking.estimated_busy_to
    )
  THEN
    outcome := 'already_scheduled';
    RETURN NEXT;
    RETURN;
  END IF;

  IF target_booking.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    outcome := 'stale';
  ELSIF target_booking.status IS NULL OR target_booking.status NOT IN (
    'confirmed', 'requires_followup', 'rework_required', 'customer_no_show'
  ) THEN
    outcome := 'invalid_state';
  ELSIF p_scheduled_start IS NULL OR NOT isfinite(p_scheduled_start)
    OR p_scheduled_start <= clock_timestamp()
    OR (p_scheduled_end IS NOT NULL AND
      (NOT isfinite(p_scheduled_end) OR p_scheduled_end <= p_scheduled_start))
  THEN
    outcome := 'invalid_window';
  END IF;

  IF outcome IS NOT NULL THEN
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT ps.capacity_scope INTO provider_scope FROM public.provider_services ps
    WHERE ps.provider_id = assigned_provider.id
      AND ps.service_id = target_booking.service_id AND ps.is_active
    FOR SHARE;
  IF NOT FOUND THEN
    outcome := 'unavailable';
    RETURN NEXT;
    RETURN;
  END IF;

  busy_until := coalesce(p_scheduled_end, p_scheduled_start + CASE target_booking.booking_flow_type
    WHEN 'delivery' THEN interval '4 hours' ELSE interval '2 hours' END);
  IF target_booking.booking_flow_type = 'emergency' THEN
    SELECT sc.emergency_response_sla_minutes INTO emergency_sla
      FROM public.service_capabilities sc WHERE sc.service_id = target_booking.service_id;
    busy_until := greatest(
      p_scheduled_end,
      p_scheduled_start + make_interval(mins => coalesce(emergency_sla, 120))
    );
  END IF;

  BEGIN
    PERFORM set_config('app.current_user_id', p_actor_id::text, true);
    PERFORM set_config('app.current_user_role', 'provider', true);

    -- Obtain the same transaction-scoped capacity lock used by the booking
    -- trigger before touching either the old or the new reservation.
    SELECT availability.can_accept INTO booking_available
      FROM public.check_provider_can_accept(
        assigned_provider.id, target_booking.service_id, p_scheduled_start, busy_until,
        target_booking.booking_flow_type = 'emergency', p_booking_id
      ) AS availability;
    IF booking_available IS DISTINCT FROM true THEN
      RAISE SQLSTATE 'PZ001' USING MESSAGE = 'The requested visit window is unavailable';
    END IF;
    IF p_scheduled_start <= clock_timestamp() THEN
      RAISE SQLSTATE 'PZ002' USING MESSAGE = 'The requested visit time has passed';
    END IF;

    UPDATE public.booking_commitments c
      SET status = 'released', released_at = now(), released_reason = 'rescheduled'
      WHERE c.booking_id = p_booking_id AND c.status = 'active';

    SELECT availability.available INTO commitment_available
      FROM public.check_capacity_availability(
        assigned_provider.id, target_booking.service_id, p_scheduled_start, busy_until, 1
      ) AS availability;
    IF commitment_available IS DISTINCT FROM true THEN
      RAISE SQLSTATE 'PZ001' USING MESSAGE = 'The requested visit window is unavailable';
    END IF;

    INSERT INTO public.booking_commitments (
      booking_id, provider_id, service_id, committed_from, committed_to,
      capacity_scope, concurrent_units_reserved, created_by
    ) VALUES (
      p_booking_id, assigned_provider.id, target_booking.service_id, p_scheduled_start,
      busy_until, provider_scope, 1, p_actor_id
    );

    UPDATE public.bookings b SET
      status = 'scheduled',
      scheduled_start = p_scheduled_start,
      scheduled_end = p_scheduled_end,
      estimated_busy_from = p_scheduled_start,
      estimated_busy_to = busy_until
    WHERE b.id = p_booking_id RETURNING b.status INTO actual_status;

    -- Capacity can divert a normal booking write to reassignment. Roll back the
    -- reservations, booking write and any trigger-generated receipt if it does.
    IF actual_status IS DISTINCT FROM 'scheduled' THEN
      RAISE SQLSTATE 'PZ001' USING MESSAGE = 'The requested visit window is unavailable';
    END IF;

    SELECT s.name INTO service_name FROM public.services s WHERE s.id = target_booking.service_id;
    email_enabled := coalesce((
      SELECT p.email_notifications FROM public.user_preferences p
      WHERE p.user_id = target_booking.customer_id
    ), true);

    INSERT INTO public.notifications (
      user_id, user_role, type, title, message, booking_id, action_url, in_app, email, sms
    ) VALUES (
      target_booking.customer_id, 'customer', 'job_scheduled', 'Job scheduled',
      format('%s scheduled your %s for %s EAT.',
        coalesce(assigned_provider.business_name, 'Your provider'),
        coalesce(service_name, 'home service'),
        to_char(p_scheduled_start AT TIME ZONE 'Africa/Nairobi', 'Dy DD Mon YYYY, HH24:MI')),
      p_booking_id, '/dashboard/bookings/' || p_booking_id::text, true, email_enabled, false
    ) RETURNING id INTO notification_id;

    outcome := 'scheduled';
    customer_id := target_booking.customer_id;
    service_id := target_booking.service_id;
    provider_name := assigned_provider.business_name;
    scheduled_start := p_scheduled_start;
  EXCEPTION
    WHEN SQLSTATE 'PZ001' THEN outcome := 'capacity_unavailable';
    WHEN SQLSTATE 'PZ002' THEN outcome := 'invalid_window';
  END;

  RETURN NEXT;
END;
$schedule$;

REVOKE ALL ON FUNCTION public.schedule_provider_booking_visit(uuid, uuid, timestamptz, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_provider_booking_visit(uuid, uuid, timestamptz, timestamptz, timestamptz)
  TO service_role;
REVOKE ALL ON FUNCTION public.release_commitment(uuid, text), public.complete_commitment(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_commitment(uuid, text), public.complete_commitment(uuid)
  TO service_role;
