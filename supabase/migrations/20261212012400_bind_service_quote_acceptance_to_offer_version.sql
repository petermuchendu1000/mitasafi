-- Older and newly created quotes can use their row ID until the offer changes.
ALTER TABLE public.booking_quotes ADD COLUMN IF NOT EXISTS offer_version uuid;

CREATE OR REPLACE FUNCTION public.maintain_booking_quote_offer_version()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $offer_version$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.offer_version := NULL;
  ELSIF ROW(NEW.quoted_price, NEW.currency, NEW.breakdown, NEW.description,
      NEW.validity_days, NEW.valid_until, NEW.revision_count, NEW.sent_at)
    IS DISTINCT FROM ROW(OLD.quoted_price, OLD.currency, OLD.breakdown, OLD.description,
      OLD.validity_days, OLD.valid_until, OLD.revision_count, OLD.sent_at) THEN
    NEW.offer_version := gen_random_uuid();
  ELSE
    NEW.offer_version := OLD.offer_version;
  END IF;
  RETURN NEW;
END
$offer_version$;

REVOKE ALL ON FUNCTION public.maintain_booking_quote_offer_version()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER maintain_booking_quote_offer_version
  BEFORE INSERT OR UPDATE ON public.booking_quotes
  FOR EACH ROW EXECUTE FUNCTION public.maintain_booking_quote_offer_version();

CREATE OR REPLACE FUNCTION public.accept_service_booking_quote(
  p_booking_id uuid,
  p_quote_id uuid,
  p_customer_id uuid,
  p_offer_version uuid
) RETURNS numeric
-- Existing booking status/audit triggers resolve their tables in public.
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $accept$
DECLARE
  target_booking public.bookings%ROWTYPE;
  target_quote public.booking_quotes%ROWTYPE;
  account_state text;
  accepted_status public.booking_status;
BEGIN
  SELECT * INTO target_booking FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found.';
  END IF;
  IF target_booking.customer_id IS DISTINCT FROM p_customer_id THEN
    RAISE EXCEPTION 'This booking does not belong to your account.';
  END IF;
  IF target_booking.status IS DISTINCT FROM 'quote_sent' THEN
    RAISE EXCEPTION 'This booking cannot accept a quote in its current state.';
  END IF;

  SELECT account_status INTO account_state
  FROM public.service_providers WHERE id = target_booking.provider_id FOR SHARE;
  IF NOT FOUND OR account_state = 'suspended' THEN
    RAISE EXCEPTION 'This provider is currently unavailable.';
  END IF;

  SELECT * INTO target_quote FROM public.booking_quotes
  WHERE id = p_quote_id AND booking_id = p_booking_id AND provider_id = target_booking.provider_id
    AND superseded_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quote not found.';
  END IF;
  IF coalesce(target_quote.offer_version, target_quote.id) IS DISTINCT FROM p_offer_version THEN
    RAISE EXCEPTION 'This quote has changed. Reload to review the latest quote.';
  END IF;
  -- An older split write may already have recorded the customer's reply.
  IF target_quote.status IS NULL OR target_quote.status NOT IN ('sent', 'viewed', 'accepted')
    OR (target_quote.status <> 'accepted' AND target_quote.valid_until <= clock_timestamp()) THEN
    RAISE EXCEPTION 'This quote is no longer available to accept.';
  END IF;

  PERFORM set_config('app.current_user_id', p_customer_id::text, true);
  PERFORM set_config('app.current_user_role', 'customer', true);

  UPDATE public.booking_quotes SET
    status = 'accepted',
    responded_at = CASE WHEN status = 'accepted' THEN coalesce(responded_at, now()) ELSE now() END
  WHERE id = p_quote_id;
  UPDATE public.bookings SET status = 'quote_accepted', agreed_price = target_quote.quoted_price
  WHERE id = p_booking_id RETURNING status INTO accepted_status;
  IF accepted_status IS DISTINCT FROM 'quote_accepted' THEN
    RAISE EXCEPTION 'This booking cannot accept a quote in its current state.';
  END IF;

  RETURN target_quote.quoted_price;
END
$accept$;

REVOKE ALL ON FUNCTION public.accept_service_booking_quote(uuid, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.accept_service_booking_quote(uuid, uuid, uuid, uuid)
  TO service_role;

DROP FUNCTION IF EXISTS public.accept_service_booking_quote(uuid, uuid, uuid);
