-- The existing Recurring Service type stays standard. These rows add a bounded
-- weekly plan to the household collection offer, and keep all quotes and charges
-- on individual bookings.
ALTER TABLE public.booking_recurring_rules
  ADD COLUMN IF NOT EXISTS weekly_laundry_request_key uuid,
  ADD COLUMN IF NOT EXISTS weekly_laundry_request_digest bytea,
  ADD COLUMN IF NOT EXISTS weekly_laundry_offer_id uuid REFERENCES public.provider_services(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS weekly_laundry_count integer,
  ADD COLUMN IF NOT EXISTS weekly_laundry_next_sequence integer,
  ADD COLUMN IF NOT EXISTS weekly_laundry_notice_hours integer,
  ADD COLUMN IF NOT EXISTS weekly_laundry_last_skip_reason text;

CREATE UNIQUE INDEX IF NOT EXISTS booking_recurring_rules_weekly_laundry_request
  ON public.booking_recurring_rules (weekly_laundry_request_key)
  WHERE weekly_laundry_request_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS booking_recurring_rules_weekly_laundry_parent
  ON public.booking_recurring_rules (parent_booking_id)
  WHERE weekly_laundry_request_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS bookings_weekly_laundry_child_slot
  ON public.bookings (parent_booking_id, recurrence_sequence)
  WHERE is_recurring_instance IS TRUE AND metadata->>'weekly_household_laundry' = 'true';

ALTER TABLE public.booking_delivery_details DROP CONSTRAINT IF EXISTS different_locations;
ALTER TABLE public.booking_delivery_details
  ADD CONSTRAINT different_locations CHECK (
    pickup_location_id <> dropoff_location_id OR delivery_type IS NOT DISTINCT FROM 'pickup_and_return'
  );

CREATE OR REPLACE FUNCTION public.weekly_household_laundry_slot(
  p_initial_at timestamptz, p_sequence integer
) RETURNS timestamptz
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path = ''
AS $slot$
  SELECT ((p_initial_at AT TIME ZONE 'Africa/Nairobi') +
    make_interval(days => (p_sequence - 1) * 7)) AT TIME ZONE 'Africa/Nairobi'
$slot$;

-- Lock the GoTrue row while reusing the existing active-account check. This
-- serializes booking creation with a ban or soft delete without granting the
-- application any new direct access to account records.
CREATE OR REPLACE FUNCTION public.weekly_household_laundry_account_active(p_actor_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $account$
BEGIN
  PERFORM 1 FROM public.profiles p WHERE p.id = p_actor_id
    AND p.metadata->>'deletion_requested_at' IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;

  PERFORM 1 FROM auth.users account WHERE account.id = p_actor_id FOR SHARE;
  RETURN FOUND AND public.rent_notice_actor_active(p_actor_id);
END;
$account$;

-- Both entry points use the same published offer, owner and capacity checks.
-- Raising a classified exception lets the caller roll back the booking, details,
-- status history, booking-trigger notifications and any just-created address.
CREATE OR REPLACE FUNCTION public.write_weekly_household_laundry_visit(
  p_customer_id uuid,
  p_offer_id uuid,
  p_location_id uuid,
  p_item_description text,
  p_quantity numeric,
  p_pickup_start timestamptz,
  p_pickup_end timestamptz,
  p_return_start timestamptz,
  p_return_end timestamptz,
  p_parent_booking_id uuid,
  p_sequence integer
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $visit$
DECLARE
  offer record;
  parent_booking public.bookings%ROWTYPE;
  loc public.locations%ROWTYPE;
  customer_name text;
  booking_id uuid;
  booking_status public.booking_status;
  can_book boolean;
BEGIN
  SELECT p.full_name INTO customer_name
    FROM public.profiles p WHERE p.id = p_customer_id FOR SHARE;
  IF NOT FOUND OR NOT public.weekly_household_laundry_account_active(p_customer_id) THEN
    RAISE SQLSTATE 'PWL01' USING MESSAGE = 'Customer unavailable';
  END IF;

  -- Match booking admission's catalog lock order before locking offer rows.
  PERFORM pg_advisory_xact_lock_shared(84093, 1);
  SELECT ps.id, ps.provider_id, ps.service_id, p.user_id AS provider_user_id,
    s.service_type_id, s.name AS service_name
  INTO offer
  FROM public.provider_services ps
  JOIN public.service_providers p ON p.id = ps.provider_id
  JOIN public.services s ON s.id = ps.service_id
  JOIN public.service_types st ON st.id = s.service_type_id
  JOIN public.service_capabilities sc ON sc.service_id = s.id
  WHERE ps.id = p_offer_id AND ps.is_active AND p.is_active AND p.account_status = 'active'
    AND p.user_id <> p_customer_id AND s.slug = 'recurring-household-laundry-collection'
    AND st.code = 'recurring_service' AND st.booking_flow = 'standard'
    AND sc.is_recurring_capable
    AND EXISTS (SELECT 1 FROM public.service_catalog_public published WHERE published.id = s.id)
  FOR SHARE OF ps, p, s;
  IF NOT FOUND OR NOT public.weekly_household_laundry_account_active(offer.provider_user_id) THEN
    RAISE SQLSTATE 'PWL01' USING MESSAGE = 'Weekly household laundry offer unavailable';
  END IF;

  IF p_parent_booking_id IS NOT NULL THEN
    SELECT * INTO parent_booking FROM public.bookings b WHERE b.id = p_parent_booking_id;
    IF NOT FOUND OR parent_booking.customer_id IS DISTINCT FROM p_customer_id
      OR parent_booking.provider_id IS DISTINCT FROM offer.provider_id
      OR parent_booking.service_id IS DISTINCT FROM offer.service_id
      OR parent_booking.service_type_id IS DISTINCT FROM offer.service_type_id
    THEN
      RAISE SQLSTATE 'PWL01' USING MESSAGE = 'Weekly household laundry offer unavailable';
    END IF;
  END IF;

  SELECT * INTO loc FROM public.locations l
    WHERE l.id = p_location_id AND l.user_id = p_customer_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE SQLSTATE 'PWL03' USING MESSAGE = 'Address unavailable';
  END IF;

  SELECT capacity.can_accept INTO can_book FROM public.check_provider_can_accept(
    offer.provider_id, offer.service_id, p_pickup_start, p_pickup_end, false
  ) AS capacity;
  IF can_book IS DISTINCT FROM true THEN
    RAISE SQLSTATE 'PWL02' USING MESSAGE = 'Pickup window unavailable';
  END IF;

  INSERT INTO public.bookings AS b (
    customer_id, provider_id, service_id, service_type_id, booking_flow_type, status,
    service_location_id, requested_at, scheduled_start, scheduled_end, estimated_busy_from,
    estimated_busy_to, parent_booking_id, is_recurring_instance, recurrence_sequence, metadata
  ) VALUES (
    p_customer_id, offer.provider_id, offer.service_id, offer.service_type_id, 'standard',
    'submitted', p_location_id, now(), p_pickup_start, p_pickup_end, p_pickup_start,
    p_pickup_end, p_parent_booking_id, p_parent_booking_id IS NOT NULL, p_sequence,
    jsonb_build_object(
      'location_id', p_location_id,
      'location_summary', concat_ws(', ', loc.address_line1, loc.area, loc.city),
      'provider_service_id', offer.id, 'is_flexible', false, 'weekly_household_laundry', true
    )
  ) RETURNING b.id, b.status INTO booking_id, booking_status;

  IF booking_status IS DISTINCT FROM 'submitted' THEN
    RAISE SQLSTATE 'PWL02' USING MESSAGE = 'Pickup window unavailable';
  END IF;

  INSERT INTO public.booking_delivery_details (
    booking_id, item_description, quantity, unit, pickup_location_id, dropoff_location_id,
    pickup_time_window_start, pickup_time_window_end, dropoff_time_window_start,
    dropoff_time_window_end, delivery_type
  ) VALUES (
    booking_id, p_item_description, p_quantity, 'kg', p_location_id, p_location_id,
    p_pickup_start, p_pickup_end, p_return_start, p_return_end, 'pickup_and_return'
  );

  INSERT INTO public.booking_status_history (
    booking_id, from_status, to_status, changed_by, changed_by_role, notes
  ) VALUES (
    booking_id, NULL, 'submitted',
    CASE WHEN p_parent_booking_id IS NULL THEN p_customer_id ELSE '00000000-0000-0000-0000-000000000000'::uuid END,
    CASE WHEN p_parent_booking_id IS NULL THEN 'customer' ELSE 'system' END,
    'Weekly household laundry request'
  );

  INSERT INTO public.notifications (
    user_id, user_role, type, title, message, booking_id, provider_id, action_url, in_app, email, sms
  ) VALUES (
    offer.provider_user_id, 'provider', 'booking_new', 'New booking request',
    format('%s requested %s. Review and respond.', coalesce(customer_name, 'A customer'), offer.service_name),
    booking_id, offer.provider_id, '/dashboard/provider/jobs/' || booking_id::text, true, false, false
  );
  RETURN booking_id;
END;
$visit$;

CREATE OR REPLACE FUNCTION public.create_weekly_household_laundry(
  p_customer_id uuid,
  p_offer_id uuid,
  p_request_key uuid,
  p_location_id uuid,
  p_item_description text,
  p_quantity numeric,
  p_occurrences integer,
  p_pickup_start timestamptz,
  p_pickup_end timestamptz,
  p_return_start timestamptz,
  p_return_end timestamptz,
  p_acknowledged_risk boolean,
  p_new_location jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $create_series$
DECLARE
  booking_id uuid;
  series_id uuid;
  series_owner uuid;
  location_id uuid := p_location_id;
  description text := nullif(btrim(p_item_description), '');
  first_date date;
  notice_hours integer;
  address_data jsonb;
  request_digest bytea;
  existing_digest bytea;
BEGIN
  IF p_customer_id IS NULL OR p_request_key IS NULL OR p_offer_id IS NULL THEN
    RETURN jsonb_build_object('outcome', 'invalid_request');
  END IF;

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

  -- Hash the normalized terms, not the displayed timezone or client JSON
  -- order. Retries accept even when the original pickup is now too close.
  request_digest := sha256(convert_to(jsonb_build_array(
    p_offer_id, p_location_id, address_data, description, trim_scale(p_quantity),
    p_occurrences, extract(epoch FROM p_pickup_start), extract(epoch FROM p_pickup_end),
    extract(epoch FROM p_return_start), extract(epoch FROM p_return_end), p_acknowledged_risk
  )::text, 'UTF8'));

  PERFORM pg_advisory_xact_lock(84097, hashtext(p_request_key::text));
  SELECT r.id, b.id, b.customer_id, r.weekly_laundry_request_digest
    INTO series_id, booking_id, series_owner, existing_digest
    FROM public.booking_recurring_rules r JOIN public.bookings b ON b.id = r.parent_booking_id
    WHERE r.weekly_laundry_request_key = p_request_key;
  IF FOUND THEN
    IF series_owner IS DISTINCT FROM p_customer_id THEN
      RETURN jsonb_build_object('outcome', 'not_available');
    END IF;
    IF existing_digest IS DISTINCT FROM request_digest THEN
      RETURN jsonb_build_object('outcome', 'conflict');
    END IF;
    RETURN jsonb_build_object('outcome', 'existing', 'booking_id', booking_id, 'series_id', series_id);
  END IF;

  IF p_acknowledged_risk IS DISTINCT FROM true OR p_occurrences IS NULL OR p_occurrences NOT BETWEEN 2 AND 12
    OR description IS NULL OR char_length(description) > 500
    OR p_quantity IS NULL OR p_quantity <= 0 OR p_quantity > 99999999.99
    OR p_quantity::text IN ('NaN', 'Infinity', '-Infinity')
    OR p_quantity IS DISTINCT FROM round(p_quantity, 2)
    OR p_pickup_start IS NULL OR NOT isfinite(p_pickup_start)
    OR p_pickup_end IS NULL OR NOT isfinite(p_pickup_end)
    OR p_return_start IS NULL OR NOT isfinite(p_return_start)
    OR p_return_end IS NULL OR NOT isfinite(p_return_end)
    OR p_pickup_start >= p_pickup_end OR p_pickup_end >= p_return_start OR p_return_start >= p_return_end
    OR (p_location_id IS NULL) = (p_new_location IS NULL)
  THEN
    RETURN jsonb_build_object('outcome', 'invalid_request');
  END IF;

  IF p_return_end - p_pickup_start >= interval '7 days' THEN
    RETURN jsonb_build_object('outcome', 'invalid_request');
  END IF;

  PERFORM pg_advisory_xact_lock_shared(84093, 1);
  SELECT greatest(coalesce(sc.min_booking_notice_hours, 24), 24) INTO notice_hours
    FROM public.provider_services ps JOIN public.services s ON s.id = ps.service_id
      JOIN public.service_capabilities sc ON sc.service_id = s.id
    WHERE ps.id = p_offer_id AND s.slug = 'recurring-household-laundry-collection'
      AND sc.is_recurring_capable;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
  IF p_pickup_start < now() + make_interval(hours => notice_hours) THEN
    RETURN jsonb_build_object('outcome', 'invalid_request');
  END IF;

  IF p_new_location IS NOT NULL THEN
    IF jsonb_typeof(p_new_location) <> 'object'
      OR jsonb_typeof(p_new_location->'address_line1') IS DISTINCT FROM 'string'
      OR address_data->>'address_line1' IS NULL OR char_length(address_data->>'address_line1') > 300
      OR address_data->>'location_type' NOT IN ('home', 'office', 'public_place', 'in_vehicle', 'other')
      OR jsonb_typeof(address_data->'is_saved') <> 'boolean'
    THEN RETURN jsonb_build_object('outcome', 'invalid_request');
    END IF;
  END IF;

  BEGIN
    IF p_new_location IS NOT NULL THEN
      INSERT INTO public.locations (
        user_id, address_line1, address_line2, area, city, country, access_notes, location_type, is_saved, label
      ) VALUES (
        p_customer_id, address_data->>'address_line1', address_data->>'address_line2',
        address_data->>'area', address_data->>'city', 'Kenya', address_data->>'access_notes',
        (address_data->>'location_type')::public.location_type,
        (address_data->>'is_saved')::boolean, address_data->>'label'
      ) RETURNING id INTO location_id;
    END IF;

    booking_id := public.write_weekly_household_laundry_visit(
      p_customer_id, p_offer_id, location_id, description, p_quantity, p_pickup_start,
      p_pickup_end, p_return_start, p_return_end, NULL, 1
    );
    first_date := (p_pickup_start AT TIME ZONE 'Africa/Nairobi')::date;

    INSERT INTO public.booking_recurring_rules (
      parent_booking_id, frequency, interval, day_of_week, preferred_time, starts_at, ends_at,
      next_run_at, last_generated_at, is_active, is_paused, total_generated, capacity_policy,
      enforce_capacity_at_generation, customer_acknowledged_risk, weekly_laundry_request_key,
      weekly_laundry_request_digest, weekly_laundry_offer_id, weekly_laundry_count,
      weekly_laundry_next_sequence, weekly_laundry_notice_hours
    ) VALUES (
      booking_id, 'weekly', 1, extract(dow FROM first_date)::integer,
      (p_pickup_start AT TIME ZONE 'Africa/Nairobi')::time, first_date,
      first_date + (p_occurrences - 1) * 7,
      public.weekly_household_laundry_slot(p_pickup_start, 2) - make_interval(hours => notice_hours + 48),
      now(), true, false, 1, 'soft_guarantee', true, true, p_request_key,
      request_digest, p_offer_id, p_occurrences, 2, notice_hours
    ) RETURNING id INTO series_id;
  EXCEPTION
    WHEN SQLSTATE 'PWL01' THEN RETURN jsonb_build_object('outcome', 'not_available');
    WHEN SQLSTATE 'PWL02' THEN RETURN jsonb_build_object('outcome', 'capacity_unavailable');
    WHEN SQLSTATE 'PWL03' THEN RETURN jsonb_build_object('outcome', 'invalid_request');
  END;

  RETURN jsonb_build_object('outcome', 'created', 'booking_id', booking_id, 'series_id', series_id);
END;
$create_series$;

CREATE OR REPLACE FUNCTION public.weekly_household_laundry_confirmed(p_booking_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $confirmed$
  SELECT EXISTS (
    SELECT 1 FROM public.bookings b WHERE b.id = p_booking_id AND b.status = 'confirmed'
  ) OR EXISTS (
    SELECT 1 FROM public.booking_status_history h WHERE h.booking_id = p_booking_id
      AND h.to_status = 'confirmed'
  )
$confirmed$;

-- A quote is an occurrence's authorization, never a reusable series price.
CREATE OR REPLACE FUNCTION public.guard_weekly_household_laundry_confirmation()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $quote_guard$
BEGIN
  IF OLD.status IS DISTINCT FROM 'quote_accepted' OR NOT EXISTS (
    SELECT 1 FROM public.booking_quotes q
    WHERE q.booking_id = OLD.id AND q.provider_id = OLD.provider_id
      AND q.status = 'accepted' AND q.superseded_at IS NULL
      AND q.quoted_price > 0 AND q.quoted_price = NEW.agreed_price
      AND coalesce(q.currency, 'KES') = coalesce(NEW.currency, 'KES')
  ) THEN
    RAISE EXCEPTION 'The customer must accept this visit''s quote before it can be confirmed.';
  END IF;
  RETURN NEW;
END;
$quote_guard$;

DROP TRIGGER IF EXISTS guard_weekly_household_laundry_confirmation ON public.bookings;
CREATE TRIGGER guard_weekly_household_laundry_confirmation
  BEFORE UPDATE OF status ON public.bookings
  FOR EACH ROW WHEN (
    NEW.status = 'confirmed' AND OLD.status IS DISTINCT FROM NEW.status
    AND OLD.metadata->>'weekly_household_laundry' = 'true'
  )
  EXECUTE FUNCTION public.guard_weekly_household_laundry_confirmation();

CREATE OR REPLACE FUNCTION public.set_weekly_household_laundry_pause(
  p_customer_id uuid, p_series_id uuid, p_paused boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $pause_series$
DECLARE
  series record;
  next_sequence integer;
BEGIN
  SELECT r.*, d.pickup_time_window_start INTO series
  FROM public.booking_recurring_rules r
  JOIN public.bookings b ON b.id = r.parent_booking_id
  JOIN public.booking_delivery_details d ON d.booking_id = b.id
  WHERE r.id = p_series_id AND b.customer_id = p_customer_id
    AND r.weekly_laundry_request_key IS NOT NULL
  FOR UPDATE OF r;
  IF NOT FOUND OR p_paused IS NULL THEN
    RETURN jsonb_build_object('outcome', 'not_found');
  END IF;
  IF series.is_active IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('outcome', 'finished');
  END IF;

  IF p_paused THEN
    -- The existing schema requires a finite pause date. At the end of the
    -- agreed run there are no future slots to restart without owner action.
    UPDATE public.booking_recurring_rules SET is_paused = true, paused_until = series.ends_at + 1
      WHERE id = p_series_id AND is_paused IS DISTINCT FROM true;
    RETURN jsonb_build_object('outcome', 'paused');
  END IF;
  IF series.is_paused IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('outcome', 'resumed');
  END IF;

  SELECT min(n.sequence) INTO next_sequence
  FROM generate_series(series.weekly_laundry_next_sequence, series.weekly_laundry_count) n(sequence)
  WHERE public.weekly_household_laundry_slot(series.pickup_time_window_start, n.sequence)
    >= now() + make_interval(hours => series.weekly_laundry_notice_hours);
  next_sequence := coalesce(next_sequence, series.weekly_laundry_count + 1);

  UPDATE public.booking_recurring_rules SET is_paused = false, paused_until = NULL,
    is_active = next_sequence <= series.weekly_laundry_count,
    weekly_laundry_next_sequence = next_sequence,
    weekly_laundry_last_skip_reason = CASE WHEN next_sequence > series.weekly_laundry_next_sequence
      THEN 'paused' ELSE weekly_laundry_last_skip_reason END,
    next_run_at = public.weekly_household_laundry_slot(series.pickup_time_window_start, next_sequence)
      - make_interval(hours => series.weekly_laundry_notice_hours + 48)
    WHERE id = p_series_id;
  RETURN jsonb_build_object('outcome',
    CASE WHEN next_sequence <= series.weekly_laundry_count THEN 'resumed' ELSE 'finished' END);
END;
$pause_series$;

CREATE OR REPLACE FUNCTION public.generate_due_weekly_household_laundry(p_limit integer DEFAULT 25)
RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $generate$
DECLARE
  run_at timestamptz := statement_timestamp();
  series record;
  visit_pickup timestamptz;
  next_sequence integer;
  skip_reason text;
  generated integer := 0;
  skipped integer := 0;
  remaining boolean;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Choose between 1 and 50 weekly laundry rules per run.' USING ERRCODE = '22023';
  END IF;

  -- Process at most one occurrence per locked rule in a batch. Catching up
  -- never materializes older requests or sends notifications for old dates.
  FOR series IN
    SELECT r.*, b.customer_id, b.status AS parent_status,
      public.weekly_household_laundry_confirmed(b.id) AS first_confirmed,
      d.pickup_location_id, d.item_description, d.quantity,
      d.pickup_time_window_start, d.pickup_time_window_end,
      d.dropoff_time_window_start, d.dropoff_time_window_end
    FROM public.booking_recurring_rules r
    JOIN public.bookings b ON b.id = r.parent_booking_id
    JOIN public.booking_delivery_details d ON d.booking_id = b.id
    WHERE r.weekly_laundry_request_key IS NOT NULL AND r.is_active IS TRUE AND r.is_paused IS FALSE
      AND r.weekly_laundry_next_sequence <= r.weekly_laundry_count AND r.next_run_at <= run_at
      AND (public.weekly_household_laundry_confirmed(b.id) OR r.next_run_at + interval '48 hours' <= run_at
        OR b.status IN ('cancelled_customer', 'cancelled_provider', 'abandoned'))
    ORDER BY r.next_run_at, r.id
    LIMIT p_limit FOR UPDATE OF r SKIP LOCKED
  LOOP
    skip_reason := NULL;
    next_sequence := series.weekly_laundry_next_sequence + 1;
    visit_pickup := public.weekly_household_laundry_slot(
      series.pickup_time_window_start, series.weekly_laundry_next_sequence
    );
    IF NOT public.weekly_household_laundry_account_active(series.customer_id) THEN
      skip_reason := 'customer_unavailable';
      next_sequence := series.weekly_laundry_count + 1;
    ELSIF NOT series.first_confirmed AND series.parent_status IN ('cancelled_customer', 'cancelled_provider', 'abandoned') THEN
      skip_reason := 'first_visit_not_confirmed';
      next_sequence := series.weekly_laundry_count + 1;
    ELSIF visit_pickup < run_at + make_interval(hours => series.weekly_laundry_notice_hours) THEN
      skip_reason := 'notice_elapsed';
    ELSIF NOT series.first_confirmed THEN
      skip_reason := 'first_visit_not_confirmed';
    ELSE
      BEGIN
        PERFORM public.write_weekly_household_laundry_visit(
          series.customer_id, series.weekly_laundry_offer_id, series.pickup_location_id,
          series.item_description, series.quantity, visit_pickup,
          public.weekly_household_laundry_slot(series.pickup_time_window_end, series.weekly_laundry_next_sequence),
          public.weekly_household_laundry_slot(series.dropoff_time_window_start, series.weekly_laundry_next_sequence),
          public.weekly_household_laundry_slot(series.dropoff_time_window_end, series.weekly_laundry_next_sequence),
          series.parent_booking_id, series.weekly_laundry_next_sequence
        );
      EXCEPTION
        WHEN SQLSTATE 'PWL01' OR SQLSTATE 'PWL03' THEN skip_reason := 'offer_unavailable';
        WHEN SQLSTATE 'PWL02' THEN skip_reason := 'capacity_unavailable';
      END;
    END IF;

    IF skip_reason IS NULL THEN
      generated := generated + 1;
    ELSE
      skipped := skipped + 1;
      IF skip_reason IN ('offer_unavailable', 'capacity_unavailable') THEN
        INSERT INTO public.notifications (
          user_id, user_role, type, title, message, booking_id, action_url, in_app, email, sms
        ) VALUES (
          series.customer_id, 'customer', 'weekly_laundry_unavailable', 'Laundry pickup unavailable',
          format('We could not request your weekly laundry pickup for %s EAT. View your series for the remaining dates.',
            to_char(visit_pickup AT TIME ZONE 'Africa/Nairobi', 'Dy DD Mon YYYY, HH24:MI')),
          series.parent_booking_id, '/dashboard/bookings/' || series.parent_booking_id::text, true, false, false
        );
      END IF;
    END IF;

    UPDATE public.booking_recurring_rules SET
      weekly_laundry_next_sequence = next_sequence,
      next_run_at = public.weekly_household_laundry_slot(series.pickup_time_window_start, next_sequence)
        - make_interval(hours => series.weekly_laundry_notice_hours + 48),
      is_active = next_sequence <= series.weekly_laundry_count,
      total_generated = coalesce(total_generated, 0) + (skip_reason IS NULL)::integer,
      last_generated_at = CASE WHEN skip_reason IS NULL THEN run_at ELSE last_generated_at END,
      weekly_laundry_last_skip_reason = coalesce(skip_reason, weekly_laundry_last_skip_reason)
    WHERE id = series.id;
  END LOOP;

  SELECT EXISTS (
    SELECT 1 FROM public.booking_recurring_rules r
    JOIN public.bookings b ON b.id = r.parent_booking_id
    JOIN public.booking_delivery_details d ON d.booking_id = b.id
    WHERE r.weekly_laundry_request_key IS NOT NULL AND r.is_active IS TRUE AND r.is_paused IS FALSE
      AND r.weekly_laundry_next_sequence <= r.weekly_laundry_count AND r.next_run_at <= run_at
      AND (public.weekly_household_laundry_confirmed(b.id) OR r.next_run_at + interval '48 hours' <= run_at
        OR b.status IN ('cancelled_customer', 'cancelled_provider', 'abandoned'))
  ) INTO remaining;
  RETURN jsonb_build_object('processed', generated + skipped, 'generated', generated,
    'skipped', skipped, 'remaining', remaining);
END;
$generate$;

CREATE OR REPLACE FUNCTION public.read_weekly_household_laundry(
  p_customer_id uuid, p_booking_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $read_series$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'series_id', r.id, 'booking_id', b.id, 'provider_name', coalesce(p.business_name, 'Your provider'),
    'occurrence_count', r.weekly_laundry_count, 'generated_count', r.total_generated,
    'skipped_count', r.weekly_laundry_next_sequence - 1 - r.total_generated,
    'last_skip_reason', r.weekly_laundry_last_skip_reason,
    'next_pickup_at', CASE WHEN r.is_active AND NOT r.is_paused THEN
      public.weekly_household_laundry_slot(d.pickup_time_window_start, r.weekly_laundry_next_sequence) END,
    'state', CASE WHEN NOT r.is_active THEN 'finished' WHEN r.is_paused THEN 'paused'
      WHEN public.weekly_household_laundry_confirmed(b.id) THEN 'active' ELSE 'waiting_for_first_visit' END,
    'occurrences', (
      SELECT jsonb_agg(jsonb_build_object(
        'booking_id', visit.id, 'occurrence', visit.recurrence_sequence, 'status', visit.status,
        'pickup_start', vd.pickup_time_window_start
      ) ORDER BY visit.recurrence_sequence)
      FROM public.bookings visit JOIN public.booking_delivery_details vd ON vd.booking_id = visit.id
      WHERE visit.customer_id = p_customer_id
        AND (visit.id = b.id OR visit.parent_booking_id = b.id AND visit.is_recurring_instance IS TRUE
          AND visit.metadata->>'weekly_household_laundry' = 'true')
    )
  ) ORDER BY r.created_at DESC, r.id), '[]'::jsonb)
  FROM public.booking_recurring_rules r
  JOIN public.bookings b ON b.id = r.parent_booking_id
  JOIN public.booking_delivery_details d ON d.booking_id = b.id
  LEFT JOIN public.service_providers p ON p.id = b.provider_id
  WHERE r.weekly_laundry_request_key IS NOT NULL AND b.customer_id = p_customer_id
    AND (p_booking_id IS NULL OR b.id = p_booking_id OR EXISTS (
      SELECT 1 FROM public.bookings visit WHERE visit.id = p_booking_id AND visit.customer_id = p_customer_id
        AND visit.parent_booking_id = b.id AND visit.is_recurring_instance IS TRUE
        AND visit.metadata->>'weekly_household_laundry' = 'true'
    ))
$read_series$;

CREATE OR REPLACE FUNCTION public.read_weekly_household_laundry_booking(
  p_actor_id uuid, p_booking_id uuid
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $read_visit$
  SELECT jsonb_build_object(
    'quantity', d.quantity, 'item_description', d.item_description,
    'pickup_start', d.pickup_time_window_start, 'pickup_end', d.pickup_time_window_end,
    'return_start', d.dropoff_time_window_start, 'return_end', d.dropoff_time_window_end,
    'occurrence', b.recurrence_sequence, 'occurrence_count', r.weekly_laundry_count
  )
  FROM public.bookings b
  JOIN public.booking_delivery_details d ON d.booking_id = b.id
  JOIN public.booking_recurring_rules r ON r.parent_booking_id = coalesce(b.parent_booking_id, b.id)
  LEFT JOIN public.service_providers p ON p.id = b.provider_id
  WHERE b.id = p_booking_id AND b.metadata->>'weekly_household_laundry' = 'true'
    AND r.weekly_laundry_request_key IS NOT NULL AND (b.customer_id = p_actor_id OR p.user_id = p_actor_id)
$read_visit$;

REVOKE ALL ON FUNCTION
  public.weekly_household_laundry_account_active(uuid),
  public.weekly_household_laundry_slot(timestamptz, integer),
  public.write_weekly_household_laundry_visit(uuid, uuid, uuid, text, numeric, timestamptz, timestamptz, timestamptz, timestamptz, uuid, integer),
  public.weekly_household_laundry_confirmed(uuid),
  public.guard_weekly_household_laundry_confirmation(),
  public.create_weekly_household_laundry(uuid, uuid, uuid, uuid, text, numeric, integer, timestamptz, timestamptz, timestamptz, timestamptz, boolean, jsonb),
  public.set_weekly_household_laundry_pause(uuid, uuid, boolean),
  public.generate_due_weekly_household_laundry(integer),
  public.read_weekly_household_laundry(uuid, uuid),
  public.read_weekly_household_laundry_booking(uuid, uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.weekly_household_laundry_account_active(uuid),
  public.weekly_household_laundry_slot(timestamptz, integer),
  public.write_weekly_household_laundry_visit(uuid, uuid, uuid, text, numeric, timestamptz, timestamptz, timestamptz, timestamptz, uuid, integer),
  public.weekly_household_laundry_confirmed(uuid),
  public.create_weekly_household_laundry(uuid, uuid, uuid, uuid, text, numeric, integer, timestamptz, timestamptz, timestamptz, timestamptz, boolean, jsonb),
  public.set_weekly_household_laundry_pause(uuid, uuid, boolean),
  public.generate_due_weekly_household_laundry(integer),
  public.read_weekly_household_laundry(uuid, uuid),
  public.read_weekly_household_laundry_booking(uuid, uuid)
TO service_role;

NOTIFY pgrst, 'reload schema';
