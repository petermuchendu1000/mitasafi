CREATE OR REPLACE FUNCTION public.enforce_price_synchronization()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $guard$
DECLARE
  accepted_quote public.booking_quotes%ROWTYPE;
  snapshot_total numeric(12,2);
BEGIN
  IF NEW.status IS DISTINCT FROM 'customer_confirmed' OR OLD.status = 'customer_confirmed' THEN
    RETURN NEW;
  END IF;

  IF NEW.agreed_price IS NULL THEN
    RAISE EXCEPTION 'agreed_price is required at customer_confirmed. Booking: %', NEW.id
      USING HINT = 'The price the customer agreed to must be recorded before confirmation.';
  END IF;
  IF NEW.pricing_snapshot IS NULL THEN
    RAISE EXCEPTION 'pricing_snapshot is required at customer_confirmed. Booking: %', NEW.id
      USING HINT = 'Capture what the customer was shown before confirming.';
  END IF;

  -- A revision can change the accepted offer without rewriting the original
  -- pricing snapshot. Compare with the accepted quote from this provider.
  SELECT quote.* INTO accepted_quote
  FROM public.booking_quotes AS quote
  WHERE quote.booking_id = NEW.id AND quote.provider_id = NEW.provider_id
    AND quote.superseded_at IS NULL AND quote.status = 'accepted'
  FOR SHARE;
  IF FOUND THEN
    IF accepted_quote.quoted_price <= 0 OR accepted_quote.quoted_price >= 'Infinity'::numeric
      OR NEW.agreed_price IS DISTINCT FROM accepted_quote.quoted_price
      OR coalesce(accepted_quote.currency, NEW.currency, 'KES') IS DISTINCT FROM coalesce(NEW.currency, 'KES') THEN
      RAISE EXCEPTION 'Completion must preserve the accepted quote amount and currency.';
    END IF;
    RETURN NEW;
  END IF;

  snapshot_total := (NEW.pricing_snapshot->>'total')::numeric(12,2);
  IF snapshot_total IS NULL THEN
    RAISE EXCEPTION 'pricing_snapshot.total is missing at customer_confirmed. Booking: %', NEW.id
      USING HINT = 'pricing_snapshot.total is the authoritative price; it must be set by whatever captured the snapshot.';
  END IF;
  IF ABS(NEW.agreed_price - snapshot_total) > 0.01 THEN
    RAISE EXCEPTION 'agreed_price (%) does not match pricing_snapshot.total (%). Booking: %',
      NEW.agreed_price, snapshot_total, NEW.id
      USING HINT = 'These must be synchronized at customer_confirmed. Set agreed_price = pricing_snapshot.total';
  END IF;
  RETURN NEW;
END;
$guard$;
