ALTER TABLE public.booking_disputes
  ADD COLUMN IF NOT EXISTS booking_status_before_dispute public.booking_status;

COMMENT ON COLUMN public.booking_disputes.booking_status_before_dispute IS
  'Booking state captured by the trusted filing operation. Legacy reports can have no recorded state.';

-- Participant row policies stay in force. Decision authors and operational provenance are private.
REVOKE SELECT ON public.booking_disputes FROM PUBLIC, anon, authenticated;
REVOKE SELECT (resolved_by, booking_status_before_dispute) ON public.booking_disputes FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, booking_id, reported_by, reported_by_role, dispute_type, severity, description,
  evidence_urls, desired_resolution, status, resolution, resolved_at, refund_amount, refund_status,
  created_at, updated_at) ON public.booking_disputes TO authenticated;

CREATE OR REPLACE FUNCTION public.stamp_booking_dispute_update()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := GREATEST(clock_timestamp(), OLD.updated_at + interval '1 microsecond');
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS update_booking_disputes_updated_at ON public.booking_disputes;
CREATE TRIGGER update_booking_disputes_updated_at
  BEFORE UPDATE ON public.booking_disputes
  FOR EACH ROW EXECUTE FUNCTION public.stamp_booking_dispute_update();

-- Only the transaction finishing the recorded dispute can restore a booking.
-- Normal writes still run both state transition checks and every field check.
CREATE OR REPLACE FUNCTION public.can_restore_booking_after_dispute(
  p_booking_id uuid, p_from public.booking_status, p_to public.booking_status
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  decision_id text := current_setting('app.booking_dispute_decision_id', true);
  has_settled_payment boolean;
BEGIN
  IF current_user <> 'service_role' OR p_from IS DISTINCT FROM 'disputed' OR decision_id IS NULL OR decision_id = ''
    OR p_to IS NULL OR p_to NOT IN ('completed', 'customer_confirmed', 'payment_pending', 'payment_failed', 'resolved') THEN
    RETURN false;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.booking_disputes AS decision
    WHERE decision.id::text = decision_id AND decision.booking_id = p_booking_id
      AND decision.status IN ('resolved', 'closed') AND decision.resolved_by IS NOT NULL
      AND decision.booking_status_before_dispute = p_to
      AND COALESCE(decision.refund_amount, 0) = 0 AND decision.refund_status IS NULL
  ) OR EXISTS (
    SELECT 1 FROM public.booking_disputes AS other
    WHERE other.booking_id = p_booking_id AND other.status IN ('open', 'investigating')
  ) OR EXISTS (
    SELECT 1 FROM public.booking_payments AS payment
    WHERE payment.booking_id = p_booking_id AND (
      payment.status IN ('pending', 'processing', 'refunded') OR payment.needs_reconciliation IS TRUE
    )
  ) THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.booking_payments AS payment
    WHERE payment.booking_id = p_booking_id AND payment.status = 'completed' AND payment.amount > 0
  ) INTO has_settled_payment;

  IF p_to = 'resolved' THEN
    RETURN has_settled_payment AND EXISTS (
      SELECT 1 FROM public.bookings AS booking
      WHERE booking.id = p_booking_id AND booking.payment_status = 'paid'
        AND booking.agreed_price IS NOT NULL AND booking.actual_end IS NOT NULL
    );
  END IF;
  IF has_settled_payment OR EXISTS (
    SELECT 1 FROM public.bookings AS booking WHERE booking.id = p_booking_id AND booking.payment_status = 'paid'
  ) THEN
    RETURN false;
  END IF;
  IF p_to = 'payment_pending' AND EXISTS (
    SELECT 1 FROM public.booking_payments AS payment
    WHERE payment.booking_id = p_booking_id AND payment.status = 'failed'
  ) THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.bookings AS booking
    WHERE booking.id = p_booking_id AND booking.provider_id IS NOT NULL AND booking.actual_start IS NOT NULL
      AND booking.actual_end IS NOT NULL AND booking.agreed_price IS NOT NULL
  );
END
$$;

-- Preserve the insert check separately because the restoration guard applies to updates.
DROP TRIGGER IF EXISTS enforce_booking_state_machine ON public.bookings;
DROP TRIGGER IF EXISTS enforce_booking_state_machine_on_insert ON public.bookings;
-- The older update-only trigger calls the same validator on a subset of updates.
DROP TRIGGER IF EXISTS enforce_state_machine_trigger ON public.bookings;
CREATE TRIGGER enforce_booking_state_machine_on_insert
  BEFORE INSERT ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.enforce_booking_state_machine();
CREATE TRIGGER enforce_booking_state_machine
  BEFORE UPDATE OF status, provider_id ON public.bookings FOR EACH ROW
  WHEN (NOT public.can_restore_booking_after_dispute(OLD.id, OLD.status, NEW.status))
  EXECUTE FUNCTION public.enforce_booking_state_machine();

DROP TRIGGER IF EXISTS enforce_booking_status_transitions ON public.bookings;
CREATE TRIGGER enforce_booking_status_transitions
  BEFORE UPDATE ON public.bookings FOR EACH ROW
  WHEN (NEW.status IS DISTINCT FROM OLD.status AND NOT public.can_restore_booking_after_dispute(OLD.id, OLD.status, NEW.status))
  EXECUTE FUNCTION public.validate_booking_status_transition();

CREATE OR REPLACE FUNCTION public.review_booking_dispute(
  p_dispute_id uuid,
  p_admin_id uuid,
  p_expected_updated_at timestamptz,
  p_action text,
  p_resolution text DEFAULT NULL
) RETURNS boolean
-- Active booking triggers resolve their tables in public.
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $$
DECLARE
  dispute public.booking_disputes%ROWTYPE;
  target_booking_id uuid;
  booking public.bookings%ROWTYPE;
  provider_user_id uuid;
  target_status text;
  outcome text := NULLIF(regexp_replace(p_resolution, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  saved_decision_id text := current_setting('app.booking_dispute_decision_id', true);
  saved_user_id text := current_setting('app.current_user_id', true);
  saved_user_role text := current_setting('app.current_user_role', true);
  booking_restored boolean := false;
  payment_rows_available boolean := true;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  CASE p_action
    WHEN 'investigate' THEN target_status := 'investigating';
    WHEN 'resolve' THEN target_status := 'resolved';
    WHEN 'close' THEN target_status := 'closed';
    ELSE RAISE EXCEPTION 'Choose a valid dispute action.';
  END CASE;

  IF target_status <> 'investigating' AND (outcome IS NULL OR length(outcome) > 1000) THEN
    RAISE EXCEPTION 'Provide a resolution between 1 and 1000 characters.';
  END IF;

  SELECT booking_id INTO target_booking_id FROM public.booking_disputes WHERE id = p_dispute_id;
  IF NOT FOUND THEN RETURN false; END IF;

  -- Filing and review both serialise on the booking before reading disputes.
  SELECT * INTO booking FROM public.bookings WHERE id = target_booking_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  SELECT * INTO dispute
  FROM public.booking_disputes
  WHERE id = p_dispute_id AND booking_id = target_booking_id FOR UPDATE;
  IF NOT FOUND OR dispute.updated_at IS DISTINCT FROM p_expected_updated_at
    OR dispute.status IS DISTINCT FROM (CASE WHEN target_status = 'investigating' THEN 'open' ELSE 'investigating' END) THEN
    RETURN false;
  END IF;

  PERFORM 1 FROM public.user_roles
  WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  IF target_status = 'investigating' THEN
    UPDATE public.booking_disputes SET status = target_status WHERE id = p_dispute_id;
  ELSE
    UPDATE public.booking_disputes
    SET status = target_status, resolution = outcome, resolved_by = p_admin_id, resolved_at = clock_timestamp()
    WHERE id = p_dispute_id;

    PERFORM set_config('app.booking_dispute_decision_id', p_dispute_id::text, true);
    IF public.can_restore_booking_after_dispute(target_booking_id, booking.status, dispute.booking_status_before_dispute) THEN
      -- Settlement locks payment before booking. Give any concurrent settlement priority.
      BEGIN
        PERFORM 1 FROM public.booking_payments AS payment
        WHERE payment.booking_id = target_booking_id FOR SHARE NOWAIT;
      EXCEPTION WHEN lock_not_available THEN
        payment_rows_available := false;
      END;
      IF payment_rows_available
        AND public.can_restore_booking_after_dispute(target_booking_id, booking.status, dispute.booking_status_before_dispute) THEN
        PERFORM set_config('app.current_user_id', p_admin_id::text, true);
        PERFORM set_config('app.current_user_role', 'admin', true);
        UPDATE public.bookings SET status = dispute.booking_status_before_dispute WHERE id = target_booking_id;
        PERFORM set_config('app.current_user_id', COALESCE(saved_user_id, ''), true);
        PERFORM set_config('app.current_user_role', COALESCE(saved_user_role, ''), true);
        booking_restored := true;
      END IF;
    END IF;
    PERFORM set_config('app.booking_dispute_decision_id', COALESCE(saved_decision_id, ''), true);
  END IF;

  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id, details)
  VALUES (
    p_admin_id, 'admin', 'booking_dispute_' || target_status, 'booking_dispute', p_dispute_id,
    jsonb_build_object('previous_status', dispute.status, 'new_status', target_status,
      'booking_id', target_booking_id, 'booking_status_restored', booking_restored,
      'booking_follow_up_required', target_status <> 'investigating' AND booking.status = 'disputed' AND NOT booking_restored)
  );

  SELECT user_id INTO provider_user_id FROM public.service_providers WHERE id = booking.provider_id;
  WITH recipients AS (
    SELECT profile.id, profile.id = booking.customer_id AS is_customer
    FROM public.profiles AS profile
    WHERE profile.id IN (booking.customer_id, provider_user_id) AND profile.metadata->>'erased_at' IS NULL
    ORDER BY profile.id FOR SHARE
  )
  INSERT INTO public.notifications
    (user_id, user_role, type, title, message, booking_id, action_url, in_app, email, sms, metadata)
  SELECT id, CASE WHEN is_customer THEN 'customer' ELSE 'provider' END, 'system', 'Dispute status updated',
    CASE target_status
      WHEN 'investigating' THEN 'The booking dispute is being reviewed.'
      WHEN 'resolved' THEN 'The booking dispute has been resolved.'
      ELSE 'The booking dispute has been closed.'
    END, target_booking_id,
    CASE WHEN is_customer THEN '/dashboard/bookings/' || target_booking_id::text || '/dispute'
      ELSE '/dashboard/provider/jobs/' || target_booking_id::text END,
    true, false, false, jsonb_build_object('event', 'booking_dispute_status_updated')
  FROM recipients;

  RETURN true;
END
$$;

REVOKE ALL ON FUNCTION public.review_booking_dispute(uuid, uuid, timestamptz, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_booking_dispute(uuid, uuid, timestamptz, text, text) TO service_role;

-- Erasure can remove prior notifications before an in-flight review inserts a new one.
CREATE OR REPLACE FUNCTION public.remove_erased_booking_dispute_notices()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.notifications
  WHERE user_id = NEW.id AND user_role IN ('customer', 'provider') AND type = 'system'
    AND metadata->>'event' = 'booking_dispute_status_updated';
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS remove_erased_booking_dispute_notices ON public.profiles;
CREATE TRIGGER remove_erased_booking_dispute_notices
  AFTER UPDATE OF email, metadata ON public.profiles FOR EACH ROW WHEN (
    NEW.metadata->>'erased_at' IS NOT NULL
    AND NEW.email = ('erased-' || replace(NEW.id::text, '-', '') || '@erased.invalid')
    AND (OLD.metadata->>'erased_at' IS NULL OR OLD.email IS DISTINCT FROM NEW.email)
  ) EXECUTE FUNCTION public.remove_erased_booking_dispute_notices();
