ALTER TABLE public.booking_disputes
  ADD COLUMN IF NOT EXISTS refund_review_reason text,
  ADD COLUMN IF NOT EXISTS refund_payment_id uuid REFERENCES public.booking_payments(id) ON DELETE RESTRICT;

COMMENT ON COLUMN public.booking_disputes.refund_payment_id IS
  'Original receipt selected for review. A referral does not change or reverse the payment.';

GRANT SELECT (refund_review_reason) ON public.booking_disputes TO authenticated;

CREATE OR REPLACE FUNCTION public.require_dispute_refund_review_before_closing()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Address the refund referral before closing this dispute.' USING ERRCODE = '23514';
END
$$;

DROP TRIGGER IF EXISTS require_dispute_refund_review_before_closing ON public.booking_disputes;
CREATE TRIGGER require_dispute_refund_review_before_closing
  BEFORE UPDATE OF status ON public.booking_disputes FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('resolved', 'closed')
    AND (OLD.refund_status IN ('pending', 'approved') OR NEW.refund_status IN ('pending', 'approved')))
  EXECUTE FUNCTION public.require_dispute_refund_review_before_closing();

CREATE OR REPLACE FUNCTION public.record_dispute_refund_review(
  p_dispute_id uuid,
  p_admin_id uuid,
  p_expected_updated_at timestamptz,
  p_action text,
  p_amount numeric DEFAULT NULL,
  p_reason text DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  booking public.bookings%ROWTYPE;
  dispute public.booking_disputes%ROWTYPE;
  source_payment public.booking_payments%ROWTYPE;
  target_booking_id uuid;
  provider_user_id uuid;
  refund_reserved numeric;
  next_status text;
  result text;
  reason text := NULLIF(regexp_replace(p_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  IF p_action IS NULL OR p_action NOT IN ('refer', 'decline') THEN
    RAISE EXCEPTION 'Choose a valid refund review action.' USING ERRCODE = '22023';
  END IF;
  IF reason IS NULL OR length(reason) > 1000 THEN
    RAISE EXCEPTION 'Provide a reason between 1 and 1000 characters.' USING ERRCODE = '22023';
  END IF;
  IF p_action = 'refer' AND (p_amount IS NULL OR p_amount::text IN ('NaN', 'Infinity', '-Infinity')
    OR p_amount <= 0 OR p_amount >= 100000000 OR p_amount <> round(p_amount, 2)) THEN
    RAISE EXCEPTION 'Enter a positive refund proposal with up to two decimal places.' USING ERRCODE = '22023';
  END IF;

  SELECT booking_id INTO target_booking_id FROM public.booking_disputes WHERE id = p_dispute_id;
  IF NOT FOUND THEN RETURN 'conflict'; END IF;

  -- Filing, reviewing and referring share a booking lock. It also serialises proposals across cases.
  SELECT * INTO booking FROM public.bookings WHERE id = target_booking_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'conflict'; END IF;

  SELECT * INTO dispute FROM public.booking_disputes
  WHERE id = p_dispute_id AND booking_id = target_booking_id FOR UPDATE;
  IF NOT FOUND OR dispute.status IS DISTINCT FROM 'investigating'
    OR dispute.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RETURN 'conflict';
  END IF;

  PERFORM 1 FROM public.user_roles
  WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501'; END IF;

  IF p_action = 'refer' THEN
    IF dispute.refund_status IS NOT NULL OR dispute.refund_payment_id IS NOT NULL
      OR COALESCE(dispute.refund_amount, 0) <> 0 THEN
      RETURN 'conflict';
    END IF;

    -- Settlement starts with the payment lock. Never wait for it while holding the booking.
    BEGIN
      PERFORM 1 FROM public.booking_payments AS payment
      WHERE payment.booking_id = target_booking_id FOR SHARE NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RETURN 'payment_review_required';
    END;

    IF EXISTS (
      SELECT 1 FROM public.booking_payments AS payment
      WHERE payment.booking_id = target_booking_id
        AND (payment.status IN ('pending', 'processing', 'refunded') OR payment.needs_reconciliation IS TRUE)
    ) OR (
      SELECT count(*) FROM public.booking_payments AS payment
      WHERE payment.booking_id = target_booking_id AND payment.status = 'completed'
    ) <> 1 THEN
      RETURN 'payment_review_required';
    END IF;

    SELECT * INTO source_payment FROM public.booking_payments AS payment
    WHERE payment.booking_id = target_booking_id AND payment.status = 'completed'
      AND payment.payment_method = 'mpesa' AND payment.currency = 'KES' AND payment.amount > 0
      AND payment.amount::text NOT IN ('NaN', 'Infinity', '-Infinity')
      AND payment.payer_id = booking.customer_id AND payment.provider_id = booking.provider_id
      AND payment.confirmed_at IS NOT NULL AND payment.amount_mismatch IS NOT TRUE
      AND payment.settlement_verified_by IN ('authoritative_query', 'manual_reconciliation')
      AND NULLIF(btrim(payment.mpesa_receipt_number), '') IS NOT NULL;
    IF NOT FOUND THEN RETURN 'payment_review_required'; END IF;

    IF EXISTS (
      SELECT 1 FROM public.booking_disputes AS other
      WHERE other.booking_id = target_booking_id AND other.id <> p_dispute_id
        AND other.refund_status <> 'rejected'
        AND COALESCE(other.refund_amount, 0) <= 0
    ) THEN
      RETURN 'payment_review_required';
    END IF;

    -- Unknown historical outcomes reserve their amount. A recorded rejection releases it.
    SELECT COALESCE(sum(other.refund_amount), 0) INTO refund_reserved
    FROM public.booking_disputes AS other
    WHERE other.booking_id = target_booking_id AND other.id <> p_dispute_id
      AND other.refund_status IS DISTINCT FROM 'rejected';

    IF refund_reserved + p_amount > source_payment.amount THEN
      RETURN 'amount_exceeds_available';
    END IF;

    UPDATE public.booking_disputes
    SET refund_status = 'pending', refund_amount = p_amount,
      refund_payment_id = source_payment.id, refund_review_reason = reason
    WHERE id = p_dispute_id;

    next_status := 'pending';
    result := 'referred';
  ELSE
    -- Legacy pending rows have no reliable indication that no money has been sent.
    IF dispute.refund_status IS DISTINCT FROM 'pending' OR dispute.refund_payment_id IS NULL
      OR NULLIF(btrim(dispute.refund_review_reason), '') IS NULL THEN
      RETURN 'conflict';
    END IF;

    UPDATE public.booking_disputes
    SET refund_status = 'rejected', refund_review_reason = reason
    WHERE id = p_dispute_id;

    next_status := 'rejected';
    result := 'declined';
  END IF;

  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id, details)
  VALUES (
    p_admin_id, 'admin', 'booking_dispute_refund_' || result, 'booking_dispute', p_dispute_id,
    jsonb_build_object('previous_refund_status', dispute.refund_status, 'new_refund_status', next_status,
      'booking_id', target_booking_id, 'currency', 'KES', 'reason', reason,
      'amount', CASE WHEN p_action = 'refer' THEN p_amount ELSE dispute.refund_amount END)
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
  SELECT id, CASE WHEN is_customer THEN 'customer' ELSE 'provider' END, 'system', 'Refund review updated',
    CASE result
      WHEN 'referred' THEN 'The refund request was referred for payment review. This update did not move any money.'
      ELSE 'The refund referral was declined. This update did not move any money.'
    END, target_booking_id,
    CASE WHEN is_customer THEN '/dashboard/bookings/' || target_booking_id::text || '/dispute'
      ELSE '/dashboard/provider/jobs/' || target_booking_id::text END,
    true, false, false, jsonb_build_object('event', 'booking_dispute_status_updated', 'refund_review', result)
  FROM recipients;

  RETURN result;
END
$$;

REVOKE ALL ON FUNCTION public.record_dispute_refund_review(uuid, uuid, timestamptz, text, numeric, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_dispute_refund_review(uuid, uuid, timestamptz, text, numeric, text) TO service_role;

-- A referral declined through this workflow never reached the payment system.
-- Preserve the existing restoration checks for payment state and booking provenance.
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
      AND ((decision.refund_status IS NULL AND COALESCE(decision.refund_amount, 0) = 0)
        OR (decision.refund_status = 'rejected' AND decision.refund_payment_id IS NOT NULL
          AND NULLIF(btrim(decision.refund_review_reason), '') IS NOT NULL))
  ) OR EXISTS (
    SELECT 1 FROM public.booking_disputes AS other
    WHERE other.booking_id = p_booking_id AND (other.status IN ('open', 'investigating')
      OR other.refund_status IN ('pending', 'approved'))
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
