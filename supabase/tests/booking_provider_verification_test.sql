-- Verify the same service-role status writes used by the booking actions.
DO $$
DECLARE
  customer_user uuid := gen_random_uuid();
  provider_user uuid := gen_random_uuid();
  provider_record uuid;
  catalog_service uuid;
  catalog_type uuid;
  direct_booking uuid;
  quote_booking uuid;
  declined_booking uuid;
  quote_id uuid;
  price_snapshot jsonb := '{"total": 1500, "currency": "KES"}';
  verification_error text := 'Provider verification is required to accept bookings.';
  inactive_error text := 'Provider account must be active to accept bookings.';
  pass int := 0;
  report text := '';
BEGIN
  INSERT INTO auth.users (id, email)
  VALUES (customer_user, 'booking-verify-customer@test.invalid'),
         (provider_user, 'booking-verify-provider@test.invalid');
  INSERT INTO public.profiles (id, email, verification_level)
  VALUES (customer_user, 'booking-verify-customer@test.invalid', 'none'),
         (provider_user, 'booking-verify-provider@test.invalid', 'full');
  INSERT INTO public.service_providers (user_id, business_name, is_active, is_verified, account_status)
  VALUES (provider_user, 'Booking Verification Test', true, false, 'active')
  RETURNING id INTO provider_record;
  SELECT id, service_type_id INTO STRICT catalog_service, catalog_type
  FROM public.services WHERE slug = 'standard-house-cleaning';

  SET LOCAL ROLE service_role;

  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, estimated_duration_minutes)
  VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted', 60)
  RETURNING id INTO direct_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, estimated_duration_minutes)
  VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted', 60)
  RETURNING id INTO quote_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, estimated_duration_minutes)
  VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted', 60)
  RETURNING id INTO declined_booking;

  IF (SELECT count(*) FROM public.bookings
      WHERE id IN (direct_booking, quote_booking, declined_booking) AND status = 'submitted') = 3 THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL customer requests did not reach the unverified provider';
  END IF;

  BEGIN
    INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
      booking_flow_type, status, estimated_duration_minutes, agreed_price, pricing_snapshot)
    VALUES (customer_user, provider_record, catalog_service, catalog_type,
      'standard', 'confirmed', 60, 1500, price_snapshot);
    report := report || E'\nFAIL trusted INSERT allowed confirmed as an initial booking status';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'New bookings must start in draft or submitted%' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  BEGIN
    UPDATE public.bookings SET status = 'confirmed', agreed_price = 1500, pricing_snapshot = price_snapshot
    WHERE id = direct_booking;
    report := report || E'\nFAIL a verified person with an unverified business accepted a job';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> verification_error THEN RAISE; END IF;
    pass := pass + 1;
  END;

  UPDATE public.bookings SET status = 'cancelled_provider', cancellation_reason = 'Not available'
  WHERE id = declined_booking;
  IF (SELECT status FROM public.bookings WHERE id = declined_booking) = 'cancelled_provider' THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL the unverified provider could not decline a request';
  END IF;

  UPDATE public.bookings SET status = 'quote_pending', quoted_price = 1500, pricing_snapshot = price_snapshot
  WHERE id = quote_booking;
  INSERT INTO public.booking_quotes (booking_id, provider_id, quoted_price, status)
  VALUES (quote_booking, provider_record, 1500, 'sent') RETURNING id INTO quote_id;
  UPDATE public.bookings SET status = 'quote_sent' WHERE id = quote_booking;
  UPDATE public.booking_quotes SET status = 'accepted', responded_at = now() WHERE id = quote_id;
  UPDATE public.bookings SET status = 'quote_accepted', agreed_price = 1500 WHERE id = quote_booking;

  IF (SELECT status FROM public.bookings WHERE id = quote_booking) = 'quote_accepted'
    AND (SELECT status FROM public.booking_quotes WHERE id = quote_id) = 'accepted' THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL the provider could not send or the customer could not accept a quote';
  END IF;

  BEGIN
    UPDATE public.bookings SET status = 'confirmed' WHERE id = quote_booking;
    report := report || E'\nFAIL the unverified provider confirmed the quoted appointment';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> verification_error THEN RAISE; END IF;
    pass := pass + 1;
  END;

  UPDATE public.service_providers SET is_verified = true, is_active = false WHERE id = provider_record;

  BEGIN
    UPDATE public.bookings SET status = 'confirmed', agreed_price = 1500, pricing_snapshot = price_snapshot
    WHERE id = direct_booking;
    report := report || E'\nFAIL an inactive verified provider accepted a job';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> inactive_error THEN RAISE; END IF;
    pass := pass + 1;
  END;

  UPDATE public.service_providers SET is_active = true, account_status = 'suspended' WHERE id = provider_record;

  BEGIN
    UPDATE public.bookings SET status = 'confirmed', agreed_price = 1500, pricing_snapshot = price_snapshot
    WHERE id = direct_booking;
    report := report || E'\nFAIL a suspended provider accepted a job with the availability flag on';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> inactive_error THEN RAISE; END IF;
    pass := pass + 1;
  END;

  UPDATE public.service_providers SET account_status = 'active' WHERE id = provider_record;
  UPDATE public.bookings SET status = 'confirmed', agreed_price = 1500, pricing_snapshot = price_snapshot
  WHERE id = direct_booking;
  UPDATE public.bookings SET status = 'confirmed' WHERE id = quote_booking;

  IF (SELECT count(*) FROM public.bookings
      WHERE id IN (direct_booking, quote_booking) AND status = 'confirmed') = 2 THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL the verified provider without a public contact number could not confirm bookings';
  END IF;

  UPDATE public.service_providers SET is_verified = false, is_active = false WHERE id = provider_record;
  UPDATE public.bookings SET customer_notes = 'Existing appointment details' WHERE id = direct_booking;
  UPDATE public.bookings SET status = 'in_progress' WHERE id = direct_booking;

  IF EXISTS (SELECT 1 FROM public.bookings WHERE id = direct_booking
      AND status = 'in_progress' AND customer_notes = 'Existing appointment details') THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL verification changes interfered with an existing appointment';
  END IF;

  RESET ROLE;
  RAISE EXCEPTION E'BOOKING_PROVIDER_VERIFICATION_RESULT pass=% fail=%\n%', pass, 10 - pass, report;
END
$$;
