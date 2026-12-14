DO $suite$
DECLARE
  customer_user uuid := gen_random_uuid();
  other_customer_user uuid := gen_random_uuid();
  provider_user uuid := gen_random_uuid();
  other_provider_user uuid := gen_random_uuid();
  provider_record uuid;
  other_provider_record uuid;
  catalog_service uuid;
  catalog_type uuid;
  fixture record;
  invalid_target record;
  booking_ids uuid[];
  quote_ids uuid[];
  seed_booking uuid;
  seed_quote uuid;
  other_provider_quote_id uuid;
  prior_response_time timestamptz := now() - interval '2 days';
  result jsonb;
  failed_constraint text;
  pass integer := 0;
BEGIN
  IF has_function_privilege('anon', 'public.decline_service_booking_quote(uuid,uuid,uuid,integer,text)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.decline_service_booking_quote(uuid,uuid,uuid,integer,text)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.decline_service_booking_quote(uuid,uuid,uuid,integer,text)', 'EXECUTE')
  THEN
    RAISE EXCEPTION 'FAIL RPC execution is not restricted to the service role';
  END IF;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES
    (customer_user, 'quote-decline-customer@test.invalid'),
    (other_customer_user, 'quote-decline-other-customer@test.invalid'),
    (provider_user, 'quote-decline-provider@test.invalid'),
    (other_provider_user, 'quote-decline-other-provider@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (customer_user, 'quote-decline-customer@test.invalid'),
    (other_customer_user, 'quote-decline-other-customer@test.invalid'),
    (provider_user, 'quote-decline-provider@test.invalid'),
    (other_provider_user, 'quote-decline-other-provider@test.invalid');
  INSERT INTO public.service_providers (user_id, business_name, is_verified, is_active)
  VALUES (provider_user, 'Primary quote provider', true, true) RETURNING id INTO provider_record;
  INSERT INTO public.service_providers (user_id, business_name, is_verified, is_active)
  VALUES (other_provider_user, 'Other quote provider', true, true) RETURNING id INTO other_provider_record;
  SELECT id, service_type_id INTO STRICT catalog_service, catalog_type
  FROM public.services WHERE slug = 'standard-house-cleaning';
  INSERT INTO public.provider_services (provider_id, service_id, is_active, capacity_scope)
  VALUES (provider_record, catalog_service, true, 'per_service');

  SET LOCAL ROLE service_role;
  FOR fixture IN SELECT * FROM (VALUES
      (1, 'sent',     1, true,  false, false),
      (2, 'sent',     2, true,  false, true),
      (3, 'sent',     0, true,  false, false),
      (4, 'sent',     0, true,  true,  false),
      (5, 'viewed',   0, true,  false, true),
      (6, 'accepted', 0, true,  false, false),
      (7, 'sent',     0, false, false, false)
    ) AS data(position, quote_state, revision, sent, superseded, expired)
  LOOP
    INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
      booking_flow_type, status, estimated_duration_minutes)
    VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted', 60)
    RETURNING id INTO seed_booking;
    UPDATE public.bookings SET status = 'quote_pending', quoted_price = 1500,
      pricing_snapshot = '{"total":1500,"currency":"KES"}' WHERE id = seed_booking;
    INSERT INTO public.booking_quotes (booking_id, provider_id, quoted_price, status, revision_count,
      superseded_at, valid_until)
    VALUES (seed_booking, provider_record, 1500, fixture.quote_state, fixture.revision,
      CASE WHEN fixture.superseded THEN now() END,
      CASE WHEN fixture.expired THEN now() - interval '1 day' ELSE now() + interval '1 day' END)
    RETURNING id INTO seed_quote;
    IF fixture.sent THEN
      UPDATE public.bookings SET status = 'quote_sent' WHERE id = seed_booking;
    END IF;
    booking_ids[fixture.position] := seed_booking;
    quote_ids[fixture.position] := seed_quote;
  END LOOP;

  INSERT INTO public.booking_quotes (booking_id, provider_id, quoted_price, status)
  VALUES (booking_ids[1], other_provider_record, 1700, 'sent') RETURNING id INTO other_provider_quote_id;

  FOR invalid_target IN SELECT * FROM (VALUES
      (booking_ids[1], quote_ids[1], other_customer_user, 1, 'This booking does not belong to your account.'),
      (booking_ids[1], quote_ids[2], customer_user,       2, 'Quote not found.'),
      (booking_ids[1], other_provider_quote_id, customer_user, 0, 'Quote not found.'),
      (booking_ids[4], quote_ids[4], customer_user,       0, 'Quote not found.'),
      (booking_ids[1], quote_ids[1], customer_user,       0, 'This quote has changed. Reload to review the latest quote.'),
      (booking_ids[1], quote_ids[1], customer_user,    NULL, 'This quote has changed. Reload to review the latest quote.'),
      (booking_ids[6], quote_ids[6], customer_user,       0, 'This quote can no longer be declined.'),
      (booking_ids[7], quote_ids[7], customer_user,       0, 'This booking cannot decline a quote in its current state.')
    ) AS data(booking, quote, actor, revision, expected_error)
  LOOP
    BEGIN
      PERFORM public.decline_service_booking_quote(
        invalid_target.booking, invalid_target.quote, invalid_target.actor, invalid_target.revision, 'Invalid attempt');
      RAISE EXCEPTION 'FAIL unsafe decline accepted (expected %)', invalid_target.expected_error;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM IS DISTINCT FROM invalid_target.expected_error THEN RAISE; END IF;
      pass := pass + 1;
    END;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.booking_quotes AS quote WHERE quote.id = quote_ids[1]
      AND quote.status = 'sent' AND quote.customer_response IS NULL AND quote.responded_at IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.bookings AS booking WHERE booking.id = booking_ids[1]
      AND booking.status = 'quote_sent') THEN
    RAISE EXCEPTION 'FAIL refused decisions changed the sent quote';
  END IF;
  pass := pass + 1;

  RESET ROLE;
  ALTER TABLE public.bookings ADD CONSTRAINT quote_decline_test_write_failure
    CHECK (status <> 'quote_rejected') NOT VALID;
  SET LOCAL ROLE service_role;
  -- The old action saved the quote first, before a separately failing booking update.
  UPDATE public.booking_quotes SET status = 'rejected', customer_response = 'Keep this earlier response',
    responded_at = prior_response_time WHERE id = quote_ids[2];
  BEGIN
    UPDATE public.bookings SET status = 'quote_rejected' WHERE id = booking_ids[2];
    RAISE EXCEPTION 'FAIL historical split decline did not exercise a failed booking update';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS failed_constraint = CONSTRAINT_NAME;
    IF failed_constraint IS DISTINCT FROM 'quote_decline_test_write_failure' THEN RAISE; END IF;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.booking_quotes AS quote WHERE quote.id = quote_ids[2]
      AND quote.status = 'rejected' AND quote.responded_at = prior_response_time)
    OR NOT EXISTS (SELECT 1 FROM public.bookings AS booking WHERE booking.id = booking_ids[2]
      AND booking.status = 'quote_sent') THEN
    RAISE EXCEPTION 'FAIL old separate writes did not reproduce the partial historical decline';
  END IF;
  pass := pass + 1;

  BEGIN
    PERFORM public.decline_service_booking_quote(booking_ids[3], quote_ids[3], customer_user, 0, 'Failed write');
    RAISE EXCEPTION 'FAIL booking transition did not exercise rollback';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS failed_constraint = CONSTRAINT_NAME;
    IF failed_constraint IS DISTINCT FROM 'quote_decline_test_write_failure' THEN RAISE; END IF;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.booking_quotes AS quote WHERE quote.id = quote_ids[3]
      AND quote.status = 'sent' AND quote.customer_response IS NULL AND quote.responded_at IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.bookings AS booking WHERE booking.id = booking_ids[3]
      AND booking.status = 'quote_sent') THEN
    RAISE EXCEPTION 'FAIL booking transition failure did not roll back the quote decision';
  END IF;
  pass := pass + 1;
  RESET ROLE;
  ALTER TABLE public.bookings DROP CONSTRAINT quote_decline_test_write_failure;
  SET LOCAL ROLE service_role;

  result := public.decline_service_booking_quote(booking_ids[1], quote_ids[1], customer_user, 1, '  Please revise the scope.  ');
  IF result IS DISTINCT FROM '{"changed":true,"reason":"Please revise the scope."}'::jsonb
    OR NOT EXISTS (SELECT 1 FROM public.booking_quotes AS quote WHERE quote.id = quote_ids[1]
      AND quote.status = 'rejected' AND quote.customer_response = 'Please revise the scope.'
      AND quote.responded_at IS NOT NULL AND quote.quoted_price = 1500)
    OR NOT EXISTS (SELECT 1 FROM public.bookings AS booking WHERE booking.id = booking_ids[1]
      AND booking.status = 'quote_rejected' AND booking.quoted_price = 1500 AND booking.agreed_price IS NULL
      AND booking.pricing_snapshot = '{"total":1500,"currency":"KES"}')
    OR NOT EXISTS (SELECT 1 FROM public.booking_status_history AS history WHERE history.booking_id = booking_ids[1]
      AND history.to_status = 'quote_rejected' AND history.changed_by = customer_user
      AND history.changed_by_role = 'customer') THEN
    RAISE EXCEPTION 'FAIL decline did not jointly save the response, booking and customer audit without changing price';
  END IF;
  pass := pass + 1;

  result := public.decline_service_booking_quote(booking_ids[1], quote_ids[1], customer_user, 1, 'Discard the duplicate reason');
  IF result IS DISTINCT FROM '{"changed":false,"reason":"Please revise the scope."}'::jsonb
    OR NOT EXISTS (SELECT 1 FROM public.booking_quotes AS quote WHERE quote.id = quote_ids[1]
      AND quote.customer_response = 'Please revise the scope.')
    OR (SELECT count(*) FROM public.booking_status_history AS history
      WHERE history.booking_id = booking_ids[1] AND history.to_status = 'quote_rejected') <> 1 THEN
    RAISE EXCEPTION 'FAIL duplicate decline did not preserve the original response and audit transition';
  END IF;
  pass := pass + 1;

  result := public.decline_service_booking_quote(booking_ids[2], quote_ids[2], customer_user, 2, 'Do not overwrite earlier feedback');
  IF result IS DISTINCT FROM '{"changed":true,"reason":"Keep this earlier response"}'::jsonb
    OR NOT EXISTS (SELECT 1 FROM public.booking_quotes AS quote WHERE quote.id = quote_ids[2]
      AND quote.status = 'rejected' AND quote.customer_response = 'Keep this earlier response'
      AND quote.responded_at = prior_response_time)
    OR NOT EXISTS (SELECT 1 FROM public.bookings AS booking WHERE booking.id = booking_ids[2]
      AND booking.status = 'quote_rejected') THEN
    RAISE EXCEPTION 'FAIL partial historical decline did not finish with its original feedback and timestamp';
  END IF;
  pass := pass + 1;

  UPDATE public.service_providers AS provider SET account_status = 'suspended'
  WHERE provider.id = provider_record;
  result := public.decline_service_booking_quote(booking_ids[5], quote_ids[5], customer_user, 0, '   ');
  IF result IS DISTINCT FROM '{"changed":true,"reason":null}'::jsonb
    OR NOT EXISTS (SELECT 1 FROM public.booking_quotes AS quote WHERE quote.id = quote_ids[5]
      AND quote.status = 'rejected' AND quote.customer_response IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.bookings AS booking WHERE booking.id = booking_ids[5]
      AND booking.status = 'quote_rejected') THEN
    RAISE EXCEPTION 'FAIL customer could not decline an expired quote from a suspended provider without a reason';
  END IF;
  pass := pass + 1;

  RESET ROLE;
  RAISE EXCEPTION 'SERVICE_QUOTE_DECLINE_RESULT pass=% fail=0', pass;
END
$suite$;
