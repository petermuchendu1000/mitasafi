CREATE OR REPLACE FUNCTION public.decline_service_booking_quote(
  p_booking_id uuid,
  p_quote_id uuid,
  p_customer_id uuid,
  p_revision_count integer,
  p_reason text
) RETURNS jsonb
-- Match quote acceptance and keep existing booking status/audit triggers in scope.
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $decline$
DECLARE
  target_booking public.bookings%ROWTYPE;
  target_quote public.booking_quotes%ROWTYPE;
  decline_reason text;
  quote_status text;
  booking_status public.booking_status;
BEGIN
  SELECT * INTO target_booking FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found.';
  END IF;
  IF p_customer_id IS NULL OR target_booking.customer_id IS DISTINCT FROM p_customer_id THEN
    RAISE EXCEPTION 'This booking does not belong to your account.';
  END IF;
  IF target_booking.status IS NULL OR target_booking.status NOT IN ('quote_sent', 'quote_rejected') THEN
    RAISE EXCEPTION 'This booking cannot decline a quote in its current state.';
  END IF;

  SELECT * INTO target_quote FROM public.booking_quotes
  WHERE id = p_quote_id AND booking_id = p_booking_id AND provider_id = target_booking.provider_id
    AND superseded_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quote not found.';
  END IF;
  IF coalesce(target_quote.revision_count, 0) IS DISTINCT FROM p_revision_count THEN
    RAISE EXCEPTION 'This quote has changed. Reload to review the latest quote.';
  END IF;
  IF target_quote.status IS NULL OR target_quote.status NOT IN ('sent', 'viewed', 'rejected') THEN
    RAISE EXCEPTION 'This quote can no longer be declined.';
  END IF;

  IF target_booking.status = 'quote_rejected' THEN
    IF target_quote.status <> 'rejected' THEN
      RAISE EXCEPTION 'This quote can no longer be declined.';
    END IF;
    RETURN jsonb_build_object('changed', false, 'reason', target_quote.customer_response);
  END IF;

  PERFORM set_config('app.current_user_id', p_customer_id::text, true);
  PERFORM set_config('app.current_user_role', 'customer', true);

  -- A legacy split write already saved the decision. Keep its feedback and time.
  IF target_quote.status = 'rejected' THEN
    decline_reason := target_quote.customer_response;
  ELSE
    decline_reason := nullif(btrim(p_reason), '');
    UPDATE public.booking_quotes
    SET status = 'rejected', customer_response = decline_reason, responded_at = now()
    WHERE id = p_quote_id
    RETURNING status INTO quote_status;
    IF quote_status IS DISTINCT FROM 'rejected' THEN
      RAISE EXCEPTION 'This quote can no longer be declined.';
    END IF;
  END IF;

  UPDATE public.bookings SET status = 'quote_rejected'
  WHERE id = p_booking_id RETURNING status INTO booking_status;
  IF booking_status IS DISTINCT FROM 'quote_rejected' THEN
    RAISE EXCEPTION 'This booking cannot decline a quote in its current state.';
  END IF;

  RETURN jsonb_build_object('changed', true, 'reason', decline_reason);
END
$decline$;

REVOKE ALL ON FUNCTION public.decline_service_booking_quote(uuid, uuid, uuid, integer, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.decline_service_booking_quote(uuid, uuid, uuid, integer, text)
  TO service_role;
