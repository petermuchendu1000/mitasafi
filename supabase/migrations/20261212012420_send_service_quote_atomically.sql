CREATE OR REPLACE FUNCTION public.send_service_quote(
  p_booking_id uuid,
  p_provider_user_id uuid,
  p_quoted_price numeric,
  p_breakdown jsonb,
  p_description text,
  p_validity_days integer,
  p_allow_revision boolean
) RETURNS jsonb
-- Existing status, pricing and audit triggers use the public schema.
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $send$
DECLARE
  target_booking public.bookings%ROWTYPE;
  target_quote public.booking_quotes%ROWTYPE;
  assigned_user uuid;
  account_state text;
  next_status public.booking_status;
  itemization jsonb := coalesce(p_breakdown, '[]'::jsonb);
  explanation text := nullif(btrim(p_description), '');
  sent_time timestamptz := now();
  reuse_quote boolean := false;
  revised boolean := false;
BEGIN
  SELECT * INTO target_booking FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found.';
  END IF;
  IF target_booking.provider_id IS NULL THEN
    RAISE EXCEPTION 'No provider assigned to this booking.';
  END IF;

  SELECT user_id, account_status INTO assigned_user, account_state
    FROM public.service_providers WHERE id = target_booking.provider_id FOR SHARE;
  IF NOT FOUND OR p_provider_user_id IS NULL OR assigned_user IS DISTINCT FROM p_provider_user_id THEN
    RAISE EXCEPTION 'Only the assigned provider can send a quote.';
  END IF;
  IF account_state = 'suspended' THEN
    RAISE EXCEPTION 'This provider is currently unavailable.';
  END IF;

  IF p_quoted_price IS NULL OR p_quoted_price <= 0 OR p_quoted_price > 99999999.99
    OR p_quoted_price IS DISTINCT FROM round(p_quoted_price, 2) THEN
    RAISE EXCEPTION 'Enter a valid amount in Kenyan shillings.';
  END IF;
  IF p_validity_days IS NULL OR p_validity_days NOT BETWEEN 1 AND 90 THEN
    RAISE EXCEPTION 'Validity must be between 1 and 90 days.';
  END IF;
  IF jsonb_typeof(itemization) <> 'array' THEN
    RAISE EXCEPTION 'Quote breakdown must be a list of items.';
  END IF;

  SELECT * INTO target_quote FROM public.booking_quotes
    WHERE booking_id = p_booking_id AND provider_id = target_booking.provider_id
      AND superseded_at IS NULL
    FOR UPDATE;

  -- A duplicate request or an interrupted older send may already have written
  -- an offer. Complete or replay it without replacing the terms or expiry.
  IF target_quote.status IN ('sent', 'viewed') THEN
    IF target_booking.status IS NULL OR target_booking.status NOT IN (
      'submitted', 'provider_viewed', 'quote_pending', 'quote_sent'
    ) OR target_quote.valid_until <= sent_time
      OR target_quote.quoted_price IS DISTINCT FROM p_quoted_price
      OR coalesce(target_quote.currency, 'KES') <> 'KES'
      OR coalesce(target_quote.breakdown, '[]'::jsonb) IS DISTINCT FROM itemization
      OR nullif(btrim(target_quote.description), '') IS DISTINCT FROM explanation
      OR coalesce(target_quote.validity_days, 7) IS DISTINCT FROM p_validity_days THEN
      RAISE EXCEPTION 'A quote already exists. Review its terms before sending again.';
    END IF;
    revised := target_quote.revision_count > 0;
    IF target_booking.status = 'quote_sent' THEN
      RETURN jsonb_build_object('quote', to_jsonb(target_quote), 'notify', false, 'isRevision', revised);
    END IF;
    reuse_quote := true;
  ELSIF target_booking.status IS NULL OR target_booking.status NOT IN (
    'submitted', 'provider_viewed', 'quote_pending', 'quote_rejected'
  ) THEN
    RAISE EXCEPTION 'This booking cannot send a quote in its current state.';
  ELSIF target_quote.id IS NOT NULL AND target_quote.status IS DISTINCT FROM 'rejected' THEN
    RAISE EXCEPTION 'This booking cannot send a quote in its current state.';
  ELSIF target_booking.status = 'quote_rejected' OR target_quote.status = 'rejected' THEN
    IF p_allow_revision IS NOT TRUE THEN
      RAISE EXCEPTION 'A quote already exists. Review its terms before sending again.';
    END IF;
    IF target_booking.status NOT IN ('quote_rejected', 'quote_pending') THEN
      RAISE EXCEPTION 'This booking cannot send a quote in its current state.';
    END IF;
    revised := true;
  END IF;

  PERFORM set_config('app.current_user_id', p_provider_user_id::text, true);
  PERFORM set_config('app.current_user_role', 'provider', true);

  UPDATE public.bookings SET
    status = 'quote_pending',
    quoted_price = p_quoted_price,
    pricing_snapshot = coalesce(pricing_snapshot, jsonb_build_object(
      'total', p_quoted_price,
      'quoted_price', p_quoted_price,
      'currency', 'KES',
      'breakdown', itemization,
      'description', explanation,
      'validity_days', p_validity_days,
      'captured_at', CASE WHEN reuse_quote THEN coalesce(target_quote.sent_at, sent_time) ELSE sent_time END
    ))
  WHERE id = p_booking_id RETURNING status INTO next_status;
  IF next_status IS DISTINCT FROM 'quote_pending' THEN
    RAISE EXCEPTION 'This booking cannot send a quote in its current state.';
  END IF;

  IF target_quote.id IS NULL THEN
    INSERT INTO public.booking_quotes (
      booking_id, provider_id, quoted_price, currency, breakdown, description,
      validity_days, valid_until, status, sent_at
    ) VALUES (
      p_booking_id, target_booking.provider_id, p_quoted_price, 'KES',
      nullif(itemization, '[]'::jsonb), explanation, p_validity_days,
      sent_time + make_interval(days => p_validity_days), 'sent', sent_time
    ) RETURNING * INTO target_quote;
  ELSIF NOT reuse_quote THEN
    UPDATE public.booking_quotes SET
      quoted_price = p_quoted_price,
      currency = 'KES',
      breakdown = nullif(itemization, '[]'::jsonb),
      description = explanation,
      validity_days = p_validity_days,
      valid_until = sent_time + make_interval(days => p_validity_days),
      status = 'sent',
      customer_response = NULL,
      revision_count = revision_count + 1,
      sent_at = sent_time,
      viewed_at = NULL,
      responded_at = NULL
    WHERE id = target_quote.id RETURNING * INTO target_quote;
  END IF;
  IF target_quote.id IS NULL OR target_quote.status IS NULL OR target_quote.status NOT IN ('sent', 'viewed') THEN
    RAISE EXCEPTION 'This booking cannot send a quote in its current state.';
  END IF;

  UPDATE public.bookings SET status = 'quote_sent', provider_responded_at = sent_time
    WHERE id = p_booking_id RETURNING status INTO next_status;
  IF next_status IS DISTINCT FROM 'quote_sent' THEN
    RAISE EXCEPTION 'This booking cannot send a quote in its current state.';
  END IF;

  RETURN jsonb_build_object('quote', to_jsonb(target_quote), 'notify', true, 'isRevision', revised);
END
$send$;

REVOKE ALL ON FUNCTION public.send_service_quote(uuid, uuid, numeric, jsonb, text, integer, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.send_service_quote(uuid, uuid, numeric, jsonb, text, integer, boolean)
  TO service_role;
