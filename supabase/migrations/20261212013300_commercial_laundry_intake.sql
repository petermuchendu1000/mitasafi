BEGIN;

CREATE SCHEMA IF NOT EXISTS commercial_laundry_private;
REVOKE ALL ON SCHEMA commercial_laundry_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS commercial_laundry_private.requests (
  booking_id uuid PRIMARY KEY REFERENCES public.bookings(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  request_key uuid NOT NULL UNIQUE,
  request_digest bytea CHECK (octet_length(request_digest) = 32),
  description text CHECK (char_length(description) BETWEEN 1 AND 500),
  cadence text NOT NULL CHECK (cadence IN ('trial', 'daily', 'multiple_weekly', 'weekly', 'fortnightly', 'other')),
  quantity numeric(10,2) NOT NULL CHECK (quantity > 0 AND quantity <= 99999999.99),
  quantity_unit text NOT NULL CHECK (quantity_unit IN ('kg', 'pieces')),
  pickup_start timestamptz NOT NULL CHECK (isfinite(pickup_start)),
  pickup_end timestamptz NOT NULL CHECK (isfinite(pickup_end)),
  return_start timestamptz NOT NULL CHECK (isfinite(return_start)),
  return_end timestamptz NOT NULL CHECK (isfinite(return_end)),
  CHECK (quantity_unit <> 'pieces' OR quantity = trunc(quantity)),
  CHECK (pickup_start < pickup_end AND pickup_end < return_start AND return_start < return_end),
  CHECK ((description IS NULL) = (request_digest IS NULL))
);
ALTER TABLE commercial_laundry_private.requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON commercial_laundry_private.requests FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS commercial_laundry_requests_erasure_idx
  ON commercial_laundry_private.requests (customer_id) WHERE description IS NOT NULL;

CREATE OR REPLACE FUNCTION public.create_commercial_laundry_request(
  p_actor uuid,
  p_provider_service_id uuid,
  p_request_key uuid,
  p_location_id uuid,
  p_new_location jsonb,
  p_description text,
  p_cadence text,
  p_quantity numeric,
  p_quantity_unit text,
  p_pickup_start timestamptz,
  p_pickup_end timestamptz,
  p_return_start timestamptz,
  p_return_end timestamptz
) RETURNS jsonb
-- Existing booking triggers resolve their tables in public.
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $create$
DECLARE
  chosen_offer record;
  location public.locations%ROWTYPE;
  location_id uuid := p_location_id;
  requirements text := btrim(replace(replace(p_description, E'\r\n', E'\n'), E'\r', E'\n'), E' \t\n\f\013');
  address_data jsonb;
  digest bytea;
  original commercial_laundry_private.requests%ROWTYPE;
  new_booking_id uuid;
  booking_status public.booking_status;
  customer_name text;
  request_time timestamptz;
BEGIN
  IF p_actor IS NULL OR p_provider_service_id IS NULL OR p_request_key IS NULL THEN
    RETURN jsonb_build_object('outcome', 'invalid');
  END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_actor::text, 0))
    OR NOT public.weekly_household_laundry_account_active(p_actor)
  THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;

  address_data := CASE WHEN jsonb_typeof(p_new_location) = 'object' THEN jsonb_build_object(
    'address_line1', nullif(btrim(p_new_location->>'address_line1'), ''),
    'address_line2', nullif(left(btrim(p_new_location->>'address_line2'), 300), ''),
    'area', nullif(left(btrim(p_new_location->>'area'), 120), ''),
    'city', coalesce(nullif(left(btrim(p_new_location->>'city'), 120), ''), 'Nairobi'),
    'access_notes', nullif(left(btrim(p_new_location->>'access_notes'), 500), ''),
    'location_type', coalesce(nullif(btrim(p_new_location->>'location_type'), ''), 'home'),
    'is_saved', coalesce(p_new_location->'is_saved', 'false'::jsonb),
    'label', nullif(left(btrim(p_new_location->>'label'), 100), '')
  ) ELSE p_new_location END;
  digest := sha256(convert_to(jsonb_build_array(
    p_request_key, p_provider_service_id, p_location_id, address_data, requirements,
    p_cadence, trim_scale(p_quantity), p_quantity_unit,
    extract(epoch FROM p_pickup_start), extract(epoch FROM p_pickup_end),
    extract(epoch FROM p_return_start), extract(epoch FROM p_return_end)
  )::text, 'UTF8'));

  PERFORM pg_advisory_xact_lock(hashtext('mitasafi:commercial-laundry-request'), hashtext(p_request_key::text));
  SELECT * INTO original FROM commercial_laundry_private.requests AS request
    WHERE request.request_key = p_request_key;
  IF FOUND THEN
    IF original.customer_id IS DISTINCT FROM p_actor THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
    IF original.request_digest IS DISTINCT FROM digest THEN RETURN jsonb_build_object('outcome', 'conflict'); END IF;
    RETURN jsonb_build_object('outcome', 'existing', 'booking_id', original.booking_id);
  END IF;

  IF requirements IS NULL OR char_length(requirements) NOT BETWEEN 1 AND 500
    OR replace(replace(requirements, E'\n', ''), E'\t', '') ~ '[[:cntrl:]]'
    OR p_cadence IS NULL OR p_cadence NOT IN ('trial', 'daily', 'multiple_weekly', 'weekly', 'fortnightly', 'other')
    OR p_quantity_unit IS NULL OR p_quantity_unit NOT IN ('kg', 'pieces')
    OR p_quantity IS NULL OR p_quantity <= 0 OR p_quantity > 99999999.99
    OR p_quantity IS DISTINCT FROM round(p_quantity, CASE WHEN p_quantity_unit = 'pieces' THEN 0 ELSE 2 END)
    OR p_pickup_start IS NULL OR NOT isfinite(p_pickup_start)
    OR p_pickup_end IS NULL OR NOT isfinite(p_pickup_end)
    OR p_return_start IS NULL OR NOT isfinite(p_return_start)
    OR p_return_end IS NULL OR NOT isfinite(p_return_end)
    OR p_pickup_start >= p_pickup_end OR p_pickup_end >= p_return_start OR p_return_start >= p_return_end
    OR (p_location_id IS NULL) = (p_new_location IS NULL)
  THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;

  IF p_new_location IS NOT NULL AND (
    jsonb_typeof(p_new_location) <> 'object'
    OR jsonb_typeof(p_new_location->'address_line1') IS DISTINCT FROM 'string'
    OR address_data->>'address_line1' IS NULL OR char_length(address_data->>'address_line1') > 300
    OR address_data->>'location_type' NOT IN ('home', 'office', 'public_place', 'in_vehicle', 'other')
    OR jsonb_typeof(address_data->'is_saved') <> 'boolean'
  ) THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;

  -- The same catalog lock order protects publication, service activation and intake.
  PERFORM pg_advisory_xact_lock_shared(84093, 1);
  SELECT ps.id, ps.provider_id, ps.service_id, provider.user_id AS provider_user_id,
    service.service_type_id, service.name AS service_name, capability.min_booking_notice_hours
  INTO chosen_offer
  FROM public.provider_services AS ps
  JOIN public.service_providers AS provider ON provider.id = ps.provider_id
  JOIN public.services AS service ON service.id = ps.service_id
  JOIN public.service_types AS service_type ON service_type.id = service.service_type_id
  JOIN public.service_capabilities AS capability ON capability.service_id = service.id
  WHERE ps.id = p_provider_service_id AND ps.is_active
    AND provider.is_active AND provider.account_status = 'active' AND provider.user_id <> p_actor
    AND service.slug IN (
      'hospitality-linen-laundry', 'restaurant-linen-laundry', 'salon-and-gym-towel-laundry', 'workwear-and-uniform-laundry'
    )
    AND service_type.code = 'recurring_service' AND service_type.booking_flow = 'standard'
    AND capability.is_recurring_capable
    AND EXISTS (SELECT 1 FROM public.service_catalog_public AS published WHERE published.id = service.id)
  -- The existing booking trigger may freeze this capability on the first
  -- request. Take its update lock up front so requests cannot race to upgrade.
  FOR SHARE OF ps, provider, service, service_type
  FOR NO KEY UPDATE OF capability;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || chosen_offer.provider_user_id::text, 0))
    OR NOT public.weekly_household_laundry_account_active(chosen_offer.provider_user_id)
  THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
  request_time := clock_timestamp();
  IF p_pickup_start <= request_time
    OR p_pickup_start < request_time + make_interval(hours => coalesce(chosen_offer.min_booking_notice_hours, 0))
  THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;

  -- Preferred times are stored as intake. The ordinary scheduling action is the
  -- entry point for checking capacity and committing a provider's actual visit.
  IF p_new_location IS NOT NULL THEN
    INSERT INTO public.locations (
      user_id, address_line1, address_line2, area, city, country, access_notes, location_type, is_saved, label
    ) VALUES (
      p_actor, address_data->>'address_line1', address_data->>'address_line2',
      address_data->>'area', address_data->>'city', 'Kenya', address_data->>'access_notes',
      (address_data->>'location_type')::public.location_type,
      (address_data->>'is_saved')::boolean, address_data->>'label'
    ) RETURNING * INTO location;
    location_id := location.id;
  ELSE
    SELECT * INTO location FROM public.locations AS owned
      WHERE owned.id = p_location_id AND owned.user_id = p_actor FOR SHARE;
    IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
  END IF;

  INSERT INTO public.bookings AS booking (
    customer_id, provider_id, service_id, service_type_id, booking_flow_type, status, service_location_id,
    requested_at, estimated_duration_minutes, metadata
  ) VALUES (
    p_actor, chosen_offer.provider_id, chosen_offer.service_id, chosen_offer.service_type_id, 'standard', 'submitted',
    -- The normal scheduler's standard fallback is two hours. This estimate
    -- satisfies the confirmation invariant without reserving time.
    location_id, request_time, 120, jsonb_build_object(
      'location_id', location_id, 'location_summary', concat_ws(', ', location.address_line1, location.area, location.city),
      'provider_service_id', chosen_offer.id, 'is_flexible', true, 'commercial_laundry_request', true
    )
  ) RETURNING booking.id, booking.status INTO new_booking_id, booking_status;
  IF booking_status IS DISTINCT FROM 'submitted' THEN
    RAISE EXCEPTION 'Commercial laundry intake did not create a submitted booking.';
  END IF;

  INSERT INTO commercial_laundry_private.requests (
    booking_id, customer_id, request_key, request_digest, description,
    cadence, quantity, quantity_unit, pickup_start, pickup_end, return_start, return_end
  ) VALUES (new_booking_id, p_actor, p_request_key, digest, requirements, p_cadence, p_quantity, p_quantity_unit,
    p_pickup_start, p_pickup_end, p_return_start, p_return_end);

  INSERT INTO public.booking_status_history (booking_id, from_status, to_status, changed_by, changed_by_role, notes)
  VALUES (new_booking_id, NULL, 'submitted', p_actor, 'customer', 'Commercial laundry first-batch request');

  SELECT profile.full_name INTO customer_name FROM public.profiles AS profile WHERE profile.id = p_actor;
  INSERT INTO public.notifications (
    user_id, user_role, type, title, message, booking_id, provider_id, action_url, in_app, email, sms
  ) VALUES (chosen_offer.provider_user_id, 'provider', 'booking_new', 'New booking request',
    format('%s requested %s. Review and respond.', coalesce(nullif(btrim(customer_name), ''), 'A customer'), chosen_offer.service_name),
    new_booking_id, chosen_offer.provider_id, '/dashboard/provider/jobs/' || new_booking_id::text, true, false, false);

  RETURN jsonb_build_object('outcome', 'created', 'booking_id', new_booking_id);
END;
$create$;

CREATE OR REPLACE FUNCTION public.read_commercial_laundry_request(p_actor uuid, p_booking_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $read$
  SELECT coalesce((
    SELECT jsonb_build_object('outcome', 'ok', 'cadence', request.cadence, 'description', request.description,
      'quantity', request.quantity, 'quantity_unit', request.quantity_unit,
      'pickup_start', request.pickup_start, 'pickup_end', request.pickup_end,
      'return_start', request.return_start, 'return_end', request.return_end)
    FROM commercial_laundry_private.requests AS request
    JOIN public.bookings AS booking ON booking.id = request.booking_id AND booking.customer_id = request.customer_id
    LEFT JOIN public.service_providers AS provider ON provider.id = booking.provider_id
    WHERE booking.id = p_booking_id AND p_actor IN (booking.customer_id, provider.user_id)
      AND public.rent_notice_actor_active(p_actor)
  ), jsonb_build_object('outcome', 'not_available'));
$read$;

CREATE OR REPLACE FUNCTION commercial_laundry_private.guard_confirmation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $guard$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM commercial_laundry_private.requests WHERE booking_id = OLD.id) THEN
    RETURN NEW;
  END IF;
  IF OLD.status IS DISTINCT FROM 'quote_accepted'
    OR (NEW.customer_id, NEW.provider_id, NEW.service_id, NEW.service_type_id, NEW.booking_flow_type)
      IS DISTINCT FROM (OLD.customer_id, OLD.provider_id, OLD.service_id, OLD.service_type_id, OLD.booking_flow_type)
  THEN
    RAISE EXCEPTION 'The customer must accept the commercial laundry quote before it can be confirmed.' USING ERRCODE = '23514';
  END IF;
  PERFORM 1 FROM public.booking_quotes AS quote
  WHERE quote.booking_id = OLD.id AND quote.provider_id = OLD.provider_id
    AND quote.status = 'accepted' AND quote.superseded_at IS NULL
    AND quote.quoted_price > 0 AND quote.quoted_price < 'Infinity'::numeric AND quote.quoted_price = NEW.agreed_price
    AND coalesce(quote.currency, 'KES') = coalesce(NEW.currency, 'KES')
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The customer must accept the commercial laundry quote before it can be confirmed.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$guard$;

CREATE OR REPLACE TRIGGER guard_commercial_laundry_confirmation
  BEFORE UPDATE OF status ON public.bookings FOR EACH ROW
  WHEN (NEW.status = 'confirmed' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION commercial_laundry_private.guard_confirmation();

CREATE OR REPLACE FUNCTION commercial_laundry_private.scrub_on_customer_erasure()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $scrub$
BEGIN
  UPDATE commercial_laundry_private.requests SET description = NULL, request_digest = NULL
  WHERE customer_id = NEW.id AND description IS NOT NULL;
  RETURN NEW;
END;
$scrub$;

CREATE OR REPLACE TRIGGER scrub_commercial_laundry_on_customer_erasure
  AFTER UPDATE OF email, metadata ON public.profiles FOR EACH ROW
  WHEN (
    (NEW.metadata->>'erased_at' IS NOT NULL OR coalesce(NEW.email LIKE '%@erased.invalid', false))
    AND OLD.metadata->>'erased_at' IS NULL AND coalesce(OLD.email NOT LIKE '%@erased.invalid', true)
  )
  EXECUTE FUNCTION commercial_laundry_private.scrub_on_customer_erasure();

REVOKE ALL ON FUNCTION
  public.create_commercial_laundry_request(uuid, uuid, uuid, uuid, jsonb, text, text, numeric, text, timestamptz, timestamptz, timestamptz, timestamptz),
  public.read_commercial_laundry_request(uuid, uuid),
  commercial_laundry_private.guard_confirmation(),
  commercial_laundry_private.scrub_on_customer_erasure()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.create_commercial_laundry_request(uuid, uuid, uuid, uuid, jsonb, text, text, numeric, text, timestamptz, timestamptz, timestamptz, timestamptz),
  public.read_commercial_laundry_request(uuid, uuid)
TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
