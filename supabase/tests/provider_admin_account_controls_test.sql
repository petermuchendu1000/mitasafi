DO $$
DECLARE
  provider_user uuid := gen_random_uuid();
  unavailable_user uuid := gen_random_uuid();
  admin_user uuid := gen_random_uuid();
  customer_user uuid := gen_random_uuid();
  provider_record uuid;
  unavailable_record uuid;
  catalog_service uuid;
  catalog_type uuid;
  accepted_booking uuid;
  quoted_booking uuid;
  staged_booking uuid;
  draft_booking uuid;
  new_request uuid;
  pending_quote uuid;
  staged_quote uuid;
  pristine_booking uuid;
  pristine_quote uuid;
  pending_offer_version uuid;
  staged_offer_version uuid;
  previous_offer_version uuid;
  changed boolean;
  accepted_price numeric;
  payment_reservation jsonb;
  suspended_stamp timestamptz;
  reactivated_stamp timestamptz;
  unavailable_stamp timestamptz;
  pass int := 0;
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (provider_user, 'provider-admin-target@test.invalid'), (unavailable_user, 'provider-admin-unavailable@test.invalid'),
    (admin_user, 'provider-admin-operator@test.invalid'), (customer_user, 'provider-admin-customer@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (provider_user, 'provider-admin-target@test.invalid'), (unavailable_user, 'provider-admin-unavailable@test.invalid'),
    (admin_user, 'provider-admin-operator@test.invalid'), (customer_user, 'provider-admin-customer@test.invalid');
  PERFORM public.grant_admin_role(admin_user, 'Provider account control test');

  INSERT INTO public.service_providers (user_id, business_name, is_verified, is_active)
  VALUES (provider_user, 'Moderated Provider', true, true) RETURNING id INTO provider_record;
  INSERT INTO public.service_providers (user_id, business_name, is_active)
  VALUES (unavailable_user, 'Unavailable Provider', false) RETURNING id INTO unavailable_record;
  SELECT id, service_type_id INTO STRICT catalog_service, catalog_type
  FROM public.services WHERE slug = 'standard-house-cleaning';

  INSERT INTO public.provider_services (provider_id, service_id, is_active, capacity_scope)
  VALUES (provider_record, catalog_service, true, 'per_service');
  -- Seed a retained legacy row without changing production's read-only guard.
  ALTER TABLE public.provider_availability DISABLE TRIGGER block_deprecated_availability_writes;
  INSERT INTO public.provider_availability (provider_id, day_of_week, start_time, end_time)
  VALUES (provider_record, 1, '09:00', '17:00');
  ALTER TABLE public.provider_availability ENABLE TRIGGER block_deprecated_availability_writes;
  INSERT INTO public.provider_availability_intervals (provider_id, available_from, available_to)
  VALUES (provider_record, now() + interval '1 day', now() + interval '2 days');

  SET LOCAL ROLE anon;
  IF (SELECT count(*) FROM public.provider_services WHERE provider_id = provider_record) <> 1
    OR (SELECT count(*) FROM public.provider_availability WHERE provider_id = provider_record) <> 1
    OR (SELECT count(*) FROM public.provider_availability_intervals WHERE provider_id = provider_record) <> 1
    OR NOT EXISTS (SELECT 1 FROM public.profiles_public WHERE id = provider_user) THEN
    RAISE EXCEPTION 'FAIL public readers cannot see the available provider children';
  END IF;
  RESET ROLE;
  pass := pass + 1;

  IF has_function_privilege('authenticated', 'public.set_service_provider_account_status(uuid,uuid,text,text,text,timestamptz)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.accept_service_booking_quote(uuid,uuid,uuid,uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.accept_service_booking_quote(uuid,uuid,uuid,uuid)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.accept_service_booking_quote(uuid,uuid,uuid,uuid)', 'EXECUTE')
    OR to_regprocedure('public.accept_service_booking_quote(uuid,uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL privileged quote RPC permissions or removal of unversioned acceptance';
  END IF;
  pass := pass + 1;

  IF has_column_privilege('anon', 'public.service_providers', 'account_status_changed_at', 'UPDATE')
    OR has_column_privilege('authenticated', 'public.service_providers', 'account_status_changed_at', 'UPDATE')
    OR has_column_privilege('authenticated', 'public.service_providers', 'account_status_changed_at', 'INSERT') THEN
    RAISE EXCEPTION 'FAIL client can write the provider status version';
  END IF;
  pass := pass + 1;

  SET LOCAL ROLE service_role;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, estimated_duration_minutes)
  VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted', 60)
  RETURNING id INTO accepted_booking;
  UPDATE public.bookings SET status = 'confirmed', agreed_price = 1500,
    pricing_snapshot = '{"total":1500,"currency":"KES"}' WHERE id = accepted_booking;

  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, estimated_duration_minutes)
  VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted', 60)
  RETURNING id INTO quoted_booking;
  UPDATE public.bookings SET status = 'quote_pending', quoted_price = 1500,
    pricing_snapshot = '{"total":1500,"currency":"KES"}' WHERE id = quoted_booking;
  INSERT INTO public.booking_quotes (booking_id, provider_id, quoted_price, status, offer_version)
  VALUES (quoted_booking, provider_record, 1500, 'sent', gen_random_uuid()) RETURNING id INTO pending_quote;
  UPDATE public.bookings SET status = 'quote_sent' WHERE id = quoted_booking;
  pending_offer_version := pending_quote;

  UPDATE public.booking_quotes SET status = 'viewed', viewed_at = now(), offer_version = gen_random_uuid()
  WHERE id = pending_quote;
  IF NOT EXISTS (SELECT 1 FROM public.booking_quotes WHERE id = pending_quote
      AND status = 'viewed' AND offer_version IS NULL) THEN
    RAISE EXCEPTION 'FAIL insert or viewing changed the fallback version of a pristine quote';
  END IF;
  pass := pass + 1;

  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, estimated_duration_minutes)
  VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted', 60)
  RETURNING id INTO staged_booking;
  UPDATE public.bookings SET status = 'quote_pending', quoted_price = 1600,
    pricing_snapshot = '{"total":1600,"currency":"KES"}' WHERE id = staged_booking;
  INSERT INTO public.booking_quotes (booking_id, provider_id, quoted_price, status)
  VALUES (staged_booking, provider_record, 1600, 'sent') RETURNING id INTO staged_quote;
  staged_offer_version := staged_quote;

  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
    booking_flow_type, status, estimated_duration_minutes)
  VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted', 60)
  RETURNING id INTO pristine_booking;
  UPDATE public.bookings SET status = 'quote_pending', quoted_price = 1700,
    pricing_snapshot = '{"total":1700,"currency":"KES"}' WHERE id = pristine_booking;
  INSERT INTO public.booking_quotes (booking_id, provider_id, quoted_price, status)
  VALUES (pristine_booking, provider_record, 1700, 'sent') RETURNING id INTO pristine_quote;
  UPDATE public.bookings SET status = 'quote_sent' WHERE id = pristine_booking;
  accepted_price := public.accept_service_booking_quote(pristine_booking, pristine_quote, customer_user, pristine_quote);
  IF accepted_price IS DISTINCT FROM 1700
    OR NOT EXISTS (SELECT 1 FROM public.booking_quotes WHERE id = pristine_quote
      AND status = 'accepted' AND offer_version IS NULL) THEN
    RAISE EXCEPTION 'FAIL the pristine quote could not be accepted using its stable ID fallback';
  END IF;
  pass := pass + 1;

  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
  VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'draft')
  RETURNING id INTO draft_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
  VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted')
  RETURNING id INTO new_request;

  BEGIN
    PERFORM public.set_service_provider_account_status(provider_record, customer_user, 'suspended', 'Wrong actor', 'active');
    RAISE EXCEPTION 'FAIL a customer could moderate provider access';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Admin access required.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  BEGIN
    PERFORM public.set_service_provider_account_status(provider_record, admin_user, 'suspended', E'\t\n', 'active');
    RAISE EXCEPTION 'FAIL suspension accepted a blank reason';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Provide a reason between 1 and 500 characters.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  -- The upper bound, not just the blank case.
  --
  -- Found by mutation testing, not by review: moving the limit from 500 to 501
  -- left this suite green on all 24 assertions, because the only reason ever
  -- offered here was whitespace. The error message promises a range and only
  -- one end of it was held to. The 500-character accept side is still
  -- unasserted, since a successful call here would change the account state
  -- the assertions that follow depend on.
  BEGIN
    PERFORM public.set_service_provider_account_status(provider_record, admin_user, 'suspended', repeat('x', 501), 'active');
    RAISE EXCEPTION 'FAIL suspension accepted a 501-character reason';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Provide a reason between 1 and 500 characters.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  changed := public.set_service_provider_account_status(provider_record, admin_user, 'suspended', '  Policy follow-up  ', 'active');
  SELECT account_status_changed_at INTO suspended_stamp FROM public.service_providers WHERE id = provider_record;
  IF NOT changed OR suspended_stamp IS NULL
    OR public.set_service_provider_account_status(provider_record, admin_user, 'suspended', 'Duplicate', 'active')
    OR NOT EXISTS (SELECT 1 FROM public.service_providers WHERE id = provider_record
      AND account_status = 'suspended' AND is_active IS TRUE AND is_verified IS TRUE)
    OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = accepted_booking AND status = 'confirmed') THEN
    RAISE EXCEPTION 'FAIL suspension changed availability, verification or a confirmed booking or was replayed';
  END IF;
  pass := pass + 1;

  IF (SELECT count(*) FROM public.audit_log WHERE entity_type = 'provider' AND entity_id = provider_record
      AND action = 'provider_account_suspended' AND user_id = admin_user AND user_role = 'admin'
      AND details = '{"previous_status":"active","new_status":"suspended","reason":"Policy follow-up"}'::jsonb) <> 1
    OR (SELECT count(*) FROM public.notifications WHERE provider_id = provider_record AND user_id = provider_user
      AND type = 'system' AND title = 'Provider account suspended' AND message = 'Policy follow-up'
      AND metadata->>'event' = 'provider_account_status_changed'
      AND in_app IS TRUE AND email IS FALSE AND sms IS FALSE) <> 1 THEN
    RAISE EXCEPTION 'FAIL the status change did not create one correct audit event and in-app notice';
  END IF;
  pass := pass + 1;

  RESET ROLE;
  SET LOCAL ROLE anon;
  IF EXISTS (SELECT 1 FROM public.provider_services WHERE provider_id = provider_record)
    OR EXISTS (SELECT 1 FROM public.provider_availability WHERE provider_id = provider_record)
    OR EXISTS (SELECT 1 FROM public.provider_availability_intervals WHERE provider_id = provider_record)
    OR EXISTS (SELECT 1 FROM public.profiles_public WHERE id = provider_user) THEN
    RAISE EXCEPTION 'FAIL suspended provider children are public';
  END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', customer_user::text, true);
  SET LOCAL ROLE authenticated;
  IF EXISTS (SELECT 1 FROM public.provider_services WHERE provider_id = provider_record)
    OR EXISTS (SELECT 1 FROM public.provider_availability WHERE provider_id = provider_record)
    OR EXISTS (SELECT 1 FROM public.provider_availability_intervals WHERE provider_id = provider_record) THEN
    RAISE EXCEPTION 'FAIL suspended provider children are readable by a nonowner';
  END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', provider_user::text, true);
  SET LOCAL ROLE authenticated;
  IF (SELECT count(*) FROM public.provider_services WHERE provider_id = provider_record) <> 1
    OR (SELECT count(*) FROM public.provider_availability WHERE provider_id = provider_record) <> 1
    OR (SELECT count(*) FROM public.provider_availability_intervals WHERE provider_id = provider_record) <> 1 THEN
    RAISE EXCEPTION 'FAIL suspension blocked the provider from their own settings';
  END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  pass := pass + 1;

  SET LOCAL ROLE service_role;
  BEGIN
    INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
    VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted');
    RAISE EXCEPTION 'FAIL a customer request was assigned to a suspended provider';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This provider is currently unavailable.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  BEGIN
    UPDATE public.bookings SET status = 'submitted' WHERE id = draft_booking;
    RAISE EXCEPTION 'FAIL a draft could become a request during suspension';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This provider is currently unavailable.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  BEGIN
    UPDATE public.bookings SET status = 'quote_pending', quoted_price = 1500,
      pricing_snapshot = '{"total":1500,"currency":"KES"}' WHERE id = new_request;
    RAISE EXCEPTION 'FAIL the suspended provider could start a new quote';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This provider is currently unavailable.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  BEGIN
    INSERT INTO public.booking_quotes (booking_id, provider_id, quoted_price, status)
    VALUES (new_request, provider_record, 1500, 'sent');
    RAISE EXCEPTION 'FAIL the suspended provider could create a quote directly';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This provider is currently unavailable.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  BEGIN
    PERFORM public.accept_service_booking_quote(quoted_booking, pending_quote, customer_user, pending_offer_version);
    RAISE EXCEPTION 'FAIL customer could accept a quote from a suspended provider';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This provider is currently unavailable.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  BEGIN
    UPDATE public.bookings SET status = 'quote_sent' WHERE id = staged_booking;
    RAISE EXCEPTION 'FAIL a staged quote was published during suspension';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This provider is currently unavailable.' THEN RAISE; END IF;
    pass := pass + 1;
  END;
  BEGIN
    PERFORM public.accept_service_booking_quote(staged_booking, staged_quote, customer_user, staged_offer_version);
    RAISE EXCEPTION 'FAIL a customer could accept an unpublished quote';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This booking cannot accept a quote in its current state.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  UPDATE public.bookings SET status = 'in_progress' WHERE id = accepted_booking;
  UPDATE public.bookings SET status = 'cancelled_provider' WHERE id = new_request;
  IF NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = accepted_booking AND status = 'in_progress')
    OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = new_request AND status = 'cancelled_provider') THEN
    RAISE EXCEPTION 'FAIL suspension blocked ongoing work or a provider decline';
  END IF;
  pass := pass + 1;

  changed := public.set_service_provider_account_status(provider_record, admin_user, 'active', 'Resolved', 'suspended', suspended_stamp);
  SELECT account_status_changed_at INTO reactivated_stamp FROM public.service_providers WHERE id = provider_record;
  IF NOT changed OR reactivated_stamp IS NULL OR reactivated_stamp <= suspended_stamp
    OR NOT EXISTS (SELECT 1 FROM public.service_providers WHERE id = provider_record
      AND account_status = 'active' AND is_active IS TRUE) THEN
    RAISE EXCEPTION 'FAIL admin reactivation did not restore the active status';
  END IF;
  pass := pass + 1;

  IF public.set_service_provider_account_status(provider_record, admin_user, 'suspended', 'Outdated form', 'active')
    OR EXISTS (SELECT 1 FROM public.audit_log WHERE entity_id = provider_record AND details->>'reason' = 'Outdated form') THEN
    RAISE EXCEPTION 'FAIL a stale active form applied after suspension and reactivation';
  END IF;
  UPDATE public.service_providers SET account_status = 'active', account_status_changed_at = NULL WHERE id = provider_record;
  IF (SELECT account_status_changed_at FROM public.service_providers WHERE id = provider_record)
    IS DISTINCT FROM reactivated_stamp THEN
    RAISE EXCEPTION 'FAIL a status no-op reset the version';
  END IF;
  pass := pass + 1;

  UPDATE public.bookings SET status = 'quote_sent' WHERE id = staged_booking;
  IF NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = staged_booking AND status = 'quote_sent')
    OR NOT EXISTS (SELECT 1 FROM public.booking_quotes WHERE id = staged_quote AND status = 'sent') THEN
    RAISE EXCEPTION 'FAIL reactivation could not publish the same staged quote';
  END IF;
  pass := pass + 1;

  UPDATE public.booking_quotes SET valid_until = now() - interval '1 day' WHERE id = staged_quote
  RETURNING offer_version INTO staged_offer_version;
  IF staged_offer_version IS NULL OR staged_offer_version = staged_quote THEN
    RAISE EXCEPTION 'FAIL expiry changes did not rotate the offer version';
  END IF;
  BEGIN
    PERFORM public.accept_service_booking_quote(staged_booking, staged_quote, customer_user, staged_offer_version);
    RAISE EXCEPTION 'FAIL a sent quote was accepted after its expiry';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This quote is no longer available to accept.' THEN RAISE; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.booking_quotes WHERE id = staged_quote AND status = 'sent')
      OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = staged_booking AND status = 'quote_sent') THEN
      RAISE EXCEPTION 'FAIL an attempt to accept an expired quote changed its booking or quote';
    END IF;
    pass := pass + 1;
  END;

  previous_offer_version := pending_offer_version;
  UPDATE public.booking_quotes SET quoted_price = 1650 WHERE id = pending_quote
  RETURNING offer_version INTO pending_offer_version;
  IF pending_offer_version IS NULL OR pending_offer_version = previous_offer_version THEN
    RAISE EXCEPTION 'FAIL changed price did not rotate the offer version';
  END IF;
  BEGIN
    PERFORM public.accept_service_booking_quote(quoted_booking, pending_quote, customer_user, previous_offer_version);
    RAISE EXCEPTION 'FAIL a stale price could be accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This quote has changed. Reload to review the latest quote.' THEN RAISE; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.booking_quotes WHERE id = pending_quote
      AND status = 'viewed' AND responded_at IS NULL AND quoted_price = 1650)
      OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = quoted_booking
        AND status = 'quote_sent' AND agreed_price IS NULL) THEN
      RAISE EXCEPTION 'FAIL stale price acceptance changed a quote or booking';
    END IF;
    pass := pass + 1;
  END;

  previous_offer_version := pending_offer_version;
  UPDATE public.booking_quotes SET description = 'Two rooms instead of one'
  WHERE id = pending_quote RETURNING offer_version INTO pending_offer_version;
  IF pending_offer_version IS NULL OR pending_offer_version = previous_offer_version THEN
    RAISE EXCEPTION 'FAIL changed scope did not rotate the offer version at the same price';
  END IF;
  BEGIN
    PERFORM public.accept_service_booking_quote(quoted_booking, pending_quote, customer_user, previous_offer_version);
    RAISE EXCEPTION 'FAIL stale scope could be accepted at the same price';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This quote has changed. Reload to review the latest quote.' THEN RAISE; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.booking_quotes WHERE id = pending_quote
      AND status = 'viewed' AND responded_at IS NULL AND quoted_price = 1650
      AND description = 'Two rooms instead of one')
      OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = quoted_booking
        AND status = 'quote_sent' AND agreed_price IS NULL)
      OR EXISTS (SELECT 1 FROM public.booking_status_history WHERE booking_id = quoted_booking
        AND to_status = 'quote_accepted') THEN
      RAISE EXCEPTION 'FAIL stale scope acceptance changed a quote, booking or audit history';
    END IF;
    pass := pass + 1;
  END;

  UPDATE public.booking_quotes SET description = description, viewed_at = clock_timestamp(),
    offer_version = gen_random_uuid() WHERE id = pending_quote;
  IF (SELECT offer_version FROM public.booking_quotes WHERE id = pending_quote)
    IS DISTINCT FROM pending_offer_version THEN
    RAISE EXCEPTION 'FAIL viewing or a supplied version invalidated an unchanged offer';
  END IF;
  pass := pass + 1;

  RESET ROLE;
  ALTER TABLE public.bookings ADD CONSTRAINT provider_admin_test_quote_failure
    CHECK (status <> 'quote_accepted') NOT VALID;
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.accept_service_booking_quote(quoted_booking, pending_quote, customer_user, pending_offer_version);
    RAISE EXCEPTION 'FAIL test did not exercise a failed booking transition';
  EXCEPTION WHEN check_violation THEN
    IF NOT EXISTS (SELECT 1 FROM public.booking_quotes WHERE id = pending_quote
      AND status = 'viewed' AND offer_version = pending_offer_version) THEN
      RAISE EXCEPTION 'FAIL quote acceptance did not roll back after booking update failure';
    END IF;
    pass := pass + 1;
  END;
  RESET ROLE;
  ALTER TABLE public.bookings DROP CONSTRAINT provider_admin_test_quote_failure;
  SET LOCAL ROLE service_role;

  accepted_price := public.accept_service_booking_quote(quoted_booking, pending_quote, customer_user, pending_offer_version);
  IF accepted_price IS DISTINCT FROM 1650
    OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = quoted_booking AND status = 'quote_accepted' AND agreed_price = 1650)
    OR NOT EXISTS (SELECT 1 FROM public.booking_quotes WHERE id = pending_quote
      AND status = 'accepted' AND offer_version = pending_offer_version)
    OR NOT EXISTS (SELECT 1 FROM public.booking_status_history WHERE booking_id = quoted_booking
      AND to_status = 'quote_accepted' AND changed_by = customer_user AND changed_by_role = 'customer') THEN
    RAISE EXCEPTION 'FAIL quote acceptance did not atomically record the reply, price and customer audit attribution';
  END IF;
  pass := pass + 1;

  PERFORM set_config('app.current_user_id', provider_user::text, true);
  PERFORM set_config('app.current_user_role', 'provider', true);
  BEGIN
    UPDATE public.bookings SET status = 'confirmed', agreed_price = quoted_price,
      provider_responded_at = clock_timestamp()
    WHERE id = quoted_booking AND provider_id = provider_record
      AND status = 'quote_accepted' AND quoted_price = 1500;
    RAISE EXCEPTION 'FAIL provider confirmation overwrote the accepted 1650 with an older quoted price';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Booking confirmation must preserve the accepted quote price.' THEN RAISE; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = quoted_booking
      AND status = 'quote_accepted' AND quoted_price = 1500 AND agreed_price = 1650
      AND provider_responded_at IS NULL)
      OR EXISTS (SELECT 1 FROM public.booking_status_history WHERE booking_id = quoted_booking
        AND to_status = 'confirmed') THEN
      RAISE EXCEPTION 'FAIL rejected confirmation changed the booking, price or history';
    END IF;
    pass := pass + 1;
  END;

  UPDATE public.bookings SET status = 'confirmed', provider_responded_at = clock_timestamp()
  WHERE id = quoted_booking AND provider_id = provider_record
    AND status = 'quote_accepted' AND agreed_price = 1650;
  IF NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = quoted_booking
      AND status = 'confirmed' AND quoted_price = 1500 AND agreed_price = 1650
      AND provider_responded_at IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM public.booking_status_history WHERE booking_id = quoted_booking
      AND to_status = 'confirmed' AND changed_by = provider_user AND changed_by_role = 'provider')
  THEN
    RAISE EXCEPTION 'FAIL provider could not confirm while preserving the price the customer accepted';
  END IF;
  pass := pass + 1;

  UPDATE public.bookings SET status = 'in_progress', actual_start = clock_timestamp() WHERE id = quoted_booking;
  UPDATE public.bookings SET status = 'completed', actual_start = coalesce(actual_start, clock_timestamp()),
    actual_end = clock_timestamp(), completed_at = clock_timestamp() WHERE id IN (quoted_booking, accepted_booking);
  PERFORM set_config('app.current_user_id', customer_user::text, true);
  PERFORM set_config('app.current_user_role', 'customer', true);

  BEGIN
    UPDATE public.bookings SET status = 'customer_confirmed', agreed_price = 1500 WHERE id = quoted_booking;
    RAISE EXCEPTION 'FAIL completing a revised quote used its original price';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Completion must preserve the accepted quote amount and currency.' THEN RAISE; END IF;
    pass := pass + 1;
  END;
  BEGIN
    UPDATE public.bookings SET status = 'customer_confirmed', agreed_price = 1650 WHERE id = accepted_booking;
    RAISE EXCEPTION 'FAIL fixed-price completion changed its booked price';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM !~ 'agreed_price .* does not match pricing_snapshot.total' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  UPDATE public.bookings SET status = 'customer_confirmed' WHERE id IN (quoted_booking, accepted_booking);
  IF NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = quoted_booking AND status = 'customer_confirmed'
      AND agreed_price = 1650 AND (pricing_snapshot->>'total')::numeric = 1500)
    OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = accepted_booking AND status = 'customer_confirmed'
      AND agreed_price = 1500)
  THEN
    RAISE EXCEPTION 'FAIL revised or fixed-price completion changed the authoritative price';
  END IF;
  pass := pass + 1;

  payment_reservation := public.reserve_booking_palpluss_payment(
    quoted_booking, customer_user, 'B46789ABCDEF', gen_random_uuid(), '254700000001', gen_random_uuid()
  );
  IF payment_reservation->>'outcome' IS DISTINCT FROM 'reserved'
    OR (payment_reservation->>'amount')::numeric IS DISTINCT FROM 1650 THEN
    RAISE EXCEPTION 'FAIL the local payment reservation did not use the accepted quote price';
  END IF;
  pass := pass + 1;

  RESET ROLE;
  ALTER TABLE public.notifications ADD CONSTRAINT provider_admin_test_notice_failure
    CHECK (title <> 'Provider account suspended') NOT VALID;
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.set_service_provider_account_status(provider_record, admin_user, 'suspended', 'Notice failed', 'active', reactivated_stamp);
    RAISE EXCEPTION 'FAIL test did not exercise notification failure';
  EXCEPTION WHEN check_violation THEN
    IF NOT EXISTS (SELECT 1 FROM public.service_providers WHERE id = provider_record AND account_status = 'active'
        AND account_status_changed_at = reactivated_stamp)
      OR EXISTS (SELECT 1 FROM public.audit_log WHERE entity_id = provider_record AND details->>'reason' = 'Notice failed') THEN
      RAISE EXCEPTION 'FAIL notification failure left an applied status or audit event';
    END IF;
    pass := pass + 1;
  END;
  RESET ROLE;
  ALTER TABLE public.notifications DROP CONSTRAINT provider_admin_test_notice_failure;
  SET LOCAL ROLE service_role;

  PERFORM public.set_service_provider_account_status(unavailable_record, admin_user, 'suspended', 'Review required', 'active');
  SELECT account_status_changed_at INTO unavailable_stamp FROM public.service_providers WHERE id = unavailable_record;
  PERFORM public.set_service_provider_account_status(unavailable_record, admin_user, 'active', 'Review completed', 'suspended', unavailable_stamp);
  SELECT account_status_changed_at INTO unavailable_stamp FROM public.service_providers WHERE id = unavailable_record;
  IF NOT EXISTS (SELECT 1 FROM public.service_providers WHERE id = unavailable_record
      AND account_status = 'active' AND is_active IS FALSE) THEN
    RAISE EXCEPTION 'FAIL reactivation overrode the provider availability preference';
  END IF;

  -- Reproduce the erasure ordering by adding a notice after its first delete
  -- and before it finishes updating the provider and tombstoning the profile.
  RESET ROLE;
  CREATE FUNCTION pg_temp.inject_late_provider_status_notices() RETURNS trigger
  LANGUAGE plpgsql SET search_path = '' AS $late_notices$
  BEGIN
    INSERT INTO public.notifications (user_id, user_role, type, title, message, provider_id, metadata)
    VALUES (NEW.user_id, 'provider', 'system', 'Provider account suspended', 'Late decision', NEW.id,
      '{"event":"provider_account_status_changed"}'),
      (NEW.user_id, 'provider', 'system', 'Provider account suspended', 'Unrelated event', NEW.id, '{}');
    RETURN NEW;
  END
  $late_notices$;
  CREATE TRIGGER inject_late_provider_status_notices
    AFTER UPDATE OF business_name ON public.service_providers FOR EACH ROW
    WHEN (NEW.business_name = 'Erased account') EXECUTE FUNCTION pg_temp.inject_late_provider_status_notices();
  SET LOCAL ROLE service_role;
  PERFORM public.erase_account(unavailable_user, 'Provider management erasure test');
  IF public.set_service_provider_account_status(unavailable_record, admin_user, 'suspended', 'Already erased', 'active', unavailable_stamp)
    OR EXISTS (SELECT 1 FROM public.notifications WHERE user_id = unavailable_user
      AND metadata->>'event' = 'provider_account_status_changed')
    OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id = unavailable_user AND message = 'Unrelated event') THEN
    RAISE EXCEPTION 'FAIL a private provider decision notice survived erasure or cleanup was too broad';
  END IF;
  pass := pass + 1;

  RESET ROLE;
  RAISE EXCEPTION 'PROVIDER_ADMIN_ACCOUNT_CONTROLS_RESULT pass=% fail=0', pass;
END
$$;
