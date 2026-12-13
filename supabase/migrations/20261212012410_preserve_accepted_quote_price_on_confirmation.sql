CREATE OR REPLACE FUNCTION public.guard_confirmed_booking_quote_price()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $guard$
BEGIN
  IF OLD.agreed_price IS NULL OR OLD.agreed_price <= 0
    OR OLD.agreed_price >= 'Infinity'::numeric
    OR NEW.agreed_price IS DISTINCT FROM OLD.agreed_price THEN
    RAISE EXCEPTION 'Booking confirmation must preserve the accepted quote price.';
  END IF;
  RETURN NEW;
END
$guard$;

REVOKE ALL ON FUNCTION public.guard_confirmed_booking_quote_price()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER guard_confirmed_booking_quote_price
  BEFORE UPDATE ON public.bookings
  FOR EACH ROW WHEN (OLD.status = 'quote_accepted' AND NEW.status = 'confirmed')
  EXECUTE FUNCTION public.guard_confirmed_booking_quote_price();
