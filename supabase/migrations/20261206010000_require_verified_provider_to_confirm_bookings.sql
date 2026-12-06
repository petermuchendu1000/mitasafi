-- Confirming a booking commits the provider to the work. Drafts, requests,
-- quotes, declines, and later updates on the same appointment can proceed.
CREATE OR REPLACE FUNCTION public.enforce_verified_provider_on_booking_confirmation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  provider_active boolean;
  provider_status text;
  provider_verified boolean;
BEGIN
  -- Keep verification and availability stable until the booking write commits.
  SELECT is_active, account_status, is_verified
  INTO provider_active, provider_status, provider_verified
  FROM public.service_providers
  WHERE id = NEW.provider_id
  FOR SHARE;

  IF NOT FOUND OR provider_active IS NOT TRUE OR provider_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Provider account must be active to accept bookings.';
  END IF;

  IF provider_verified IS NOT TRUE THEN
    RAISE EXCEPTION 'Provider verification is required to accept bookings.';
  END IF;

  RETURN NEW;
END
$$;

REVOKE EXECUTE ON FUNCTION public.enforce_verified_provider_on_booking_confirmation()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_verified_provider_on_booking_confirmation ON public.bookings;
CREATE TRIGGER enforce_verified_provider_on_booking_confirmation
  AFTER UPDATE ON public.bookings
  FOR EACH ROW
  WHEN (
    NEW.status = 'confirmed'
    AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.provider_id IS DISTINCT FROM NEW.provider_id)
  )
  EXECUTE FUNCTION public.enforce_verified_provider_on_booking_confirmation();
