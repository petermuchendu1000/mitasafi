DO $$
DECLARE
  customer_id uuid := gen_random_uuid();
  provider_user uuid := gen_random_uuid();
  provider_record uuid;
  catalog_service uuid;
  catalog_type uuid;
  booking_record uuid;
  attempt_id uuid;
  channel_id uuid := gen_random_uuid();
  transaction_id uuid;
  reference text;
  scenario text;
  result jsonb;
  claimed boolean;
  rejected boolean;
  baseline_wallet numeric;
  provider_credit numeric;
  receipt constant text := 'QP2026Z028';
  phone constant text := '254712345678';
  price constant numeric := 1000.25;
  pass integer := 0;
BEGIN
  IF has_function_privilege('anon', 'public.reserve_booking_palpluss_payment(uuid,uuid,text,uuid,text,uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.apply_booking_palpluss_transaction(text,uuid,uuid,text,numeric,text,text,text)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.reject_booking_palpluss_start(uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.claim_booking_palpluss_recovery()', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.apply_booking_palpluss_transaction(text,uuid,uuid,text,numeric,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Booking PalPluss RPC grants are incorrect';
  END IF;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES
    (customer_id, 'booking-palpluss-customer@test.invalid'), (provider_user, 'booking-palpluss-provider@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (customer_id, 'booking-palpluss-customer@test.invalid'), (provider_user, 'booking-palpluss-provider@test.invalid');
  INSERT INTO public.service_providers (user_id, business_name, is_active, is_verified)
  VALUES (provider_user, 'Booking PalPluss fixture provider', true, true) RETURNING id INTO provider_record;
  SELECT id, service_type_id INTO STRICT catalog_service, catalog_type FROM public.services WHERE slug = 'standard-house-cleaning';

  SET LOCAL ROLE service_role;
  FOREACH scenario IN ARRAY ARRAY['confirmed', 'expired', 'rejected', 'legacy'] LOOP
    reference := 'B' || left(replace(upper(gen_random_uuid()::text), '-', ''), 11);
    transaction_id := gen_random_uuid();
    INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type,
      status, agreed_price, estimated_duration_minutes, pricing_snapshot, currency)
    VALUES (customer_id, provider_record, catalog_service, catalog_type, 'standard', 'submitted', price, 60,
      jsonb_build_object('total', price), 'KES') RETURNING id INTO booking_record;
    UPDATE public.bookings SET status = 'confirmed' WHERE id = booking_record;
    UPDATE public.bookings SET status = 'in_progress' WHERE id = booking_record;
    UPDATE public.bookings SET actual_start = now() - interval '2 hours' WHERE id = booking_record;
    UPDATE public.bookings SET status = 'completed' WHERE id = booking_record;
    UPDATE public.bookings SET status = 'customer_confirmed' WHERE id = booking_record;

    IF scenario = 'legacy' THEN
      UPDATE public.bookings SET status = 'payment_pending' WHERE id = booking_record;
      INSERT INTO public.booking_payments (booking_id, payer_id, provider_id, amount, platform_fee, provider_amount,
        status, payment_method, idempotency_key, mpesa_checkout_request_id, created_at)
      VALUES (booking_record, customer_id, provider_record, 1000, 100, 900, 'pending', 'mpesa',
        'palpluss-fixture-legacy', 'palpluss-fixture-daraja-checkout', now() - interval '1 hour') RETURNING id INTO attempt_id;
      result := public.reserve_booking_palpluss_payment(booking_record, customer_id, reference, channel_id, phone, gen_random_uuid());
      IF result->>'outcome' IS DISTINCT FROM 'open' OR result->>'payment_id' IS DISTINCT FROM attempt_id::text
        OR public.expire_stale_booking_payments(interval '15 minutes', booking_record) <> 1 THEN
        RAISE EXCEPTION 'Historical Daraja attempts did not retain their checkout and expiry behavior: %', result;
      END IF;
      pass := pass + 1;
      CONTINUE;
    END IF;

    result := public.reserve_booking_palpluss_payment(booking_record, provider_user, reference, channel_id, phone, gen_random_uuid());
    IF result->>'outcome' IS DISTINCT FROM 'not_found' THEN RAISE EXCEPTION 'Non-customer reserved a payment: %', result; END IF;
    result := public.reserve_booking_palpluss_payment(booking_record, customer_id, reference, channel_id, phone, gen_random_uuid());
    IF result->>'outcome' IS DISTINCT FROM 'reserved' OR (result->>'amount')::numeric IS DISTINCT FROM price THEN
      RAISE EXCEPTION 'Reservation did not preserve the agreed price: %', result;
    END IF;
    attempt_id := (result->>'payment_id')::uuid;
    result := public.reserve_booking_palpluss_payment(booking_record, customer_id, 'BAAAAAAAAAAA', channel_id, phone, gen_random_uuid());
    IF result->>'outcome' IS DISTINCT FROM 'open' OR result->>'payment_id' IS DISTINCT FROM attempt_id::text THEN
      RAISE EXCEPTION 'A second attempt was reserved: %', result;
    END IF;
    SELECT wallet_balance INTO baseline_wallet FROM public.service_providers WHERE id = provider_record;
    SELECT provider_amount INTO provider_credit FROM public.booking_payments WHERE id = attempt_id;
    pass := pass + 1;

    IF scenario = 'confirmed' THEN
      UPDATE public.booking_payments SET created_at = now() - interval '1 hour' WHERE id = attempt_id;
      IF public.expire_stale_booking_payments(interval '15 minutes', booking_record) <> 0 THEN
        RAISE EXCEPTION 'Unconfirmed PalPluss payments must remain open past legacy expiry';
      END IF;
      SELECT EXISTS (SELECT 1 FROM public.claim_booking_palpluss_recovery() AS queued WHERE queued.palpluss_reference = reference) INTO claimed;
      IF NOT claimed OR EXISTS (SELECT 1 FROM public.claim_booking_palpluss_recovery() AS queued WHERE queued.palpluss_reference = reference) THEN
        RAISE EXCEPTION 'Unconfirmed PalPluss payments must remain open and be claimed once per recovery cooldown';
      END IF;

      result := public.apply_booking_palpluss_transaction(reference, transaction_id, gen_random_uuid(), phone, price, 'KES', 'SUCCESS', receipt);
      IF result->>'outcome' IS DISTINCT FROM 'mismatch' THEN RAISE EXCEPTION 'Wrong channel accepted: %', result; END IF;
      result := public.apply_booking_palpluss_transaction(reference, transaction_id, channel_id, phone, price - 0.01, 'KES', 'SUCCESS', receipt);
      IF result->>'outcome' IS DISTINCT FROM 'mismatch' THEN RAISE EXCEPTION 'Wrong amount accepted: %', result; END IF;
      result := public.apply_booking_palpluss_transaction(reference, transaction_id, channel_id, '254722345678', price, 'KES', 'SUCCESS', receipt);
      IF result->>'outcome' IS DISTINCT FROM 'mismatch' THEN RAISE EXCEPTION 'Wrong phone accepted: %', result; END IF;
      result := public.apply_booking_palpluss_transaction(reference, transaction_id, channel_id, phone, price, 'KES', 'SUCCESS');
      IF result->>'outcome' IS DISTINCT FROM 'pending' OR EXISTS (
        SELECT 1 FROM public.provider_wallet_ledger WHERE payment_id = attempt_id
      ) OR public.reject_booking_palpluss_start(attempt_id) THEN
        RAISE EXCEPTION 'A receiptless success credited funds or lost the original attempt: %', result;
      END IF;

      result := public.apply_booking_palpluss_transaction(reference, transaction_id, channel_id, phone, price, 'KES', 'SUCCESS', receipt);
      IF result->>'outcome' IS DISTINCT FROM 'settled' OR NOT EXISTS (
        SELECT 1 FROM public.booking_payments WHERE id = attempt_id AND status = 'completed'
          AND collection_gateway = 'palpluss' AND palpluss_transaction_id = transaction_id
          AND mpesa_receipt_number = receipt AND settlement_verified_by = 'authoritative_query' AND amount = price
      ) OR NOT EXISTS (
        SELECT 1 FROM public.bookings WHERE id = booking_record AND status = 'resolved' AND payment_status = 'paid'
      ) THEN RAISE EXCEPTION 'Exact amount and receipt did not settle: %', result; END IF;

      result := public.apply_booking_palpluss_transaction(reference, transaction_id, channel_id, phone, price, 'KES', 'SUCCESS', receipt);
      IF result->>'outcome' IS DISTINCT FROM 'duplicate' OR (SELECT wallet_balance FROM public.service_providers WHERE id = provider_record)
        IS DISTINCT FROM baseline_wallet + provider_credit OR (SELECT count(*) FROM public.provider_wallet_ledger WHERE payment_id = attempt_id) <> 1 THEN
        RAISE EXCEPTION 'Duplicate success credited the provider again: %', result;
      END IF;
      result := public.apply_booking_palpluss_transaction(reference, transaction_id, channel_id, phone, price, 'KES', 'REVERSED');
      IF result->>'outcome' IS DISTINCT FROM 'mismatch' OR NOT EXISTS (
        SELECT 1 FROM public.booking_payments WHERE id = attempt_id AND status = 'completed' AND needs_reconciliation
      ) THEN RAISE EXCEPTION 'Reversal overwrote the collection ledger: %', result; END IF;
      pass := pass + 5;
    ELSIF scenario = 'expired' THEN
      result := public.apply_booking_palpluss_transaction(reference, transaction_id, channel_id, phone, price, 'KES', 'EXPIRED');
      IF result->>'outcome' IS DISTINCT FROM 'failed' OR NOT EXISTS (
        SELECT 1 FROM public.bookings WHERE id = booking_record AND status = 'payment_failed'
      ) THEN RAISE EXCEPTION 'Verified expiry did not permit retry: %', result; END IF;
      result := public.apply_booking_palpluss_transaction(reference, transaction_id, channel_id, phone, price, 'KES', 'SUCCESS', receipt);
      IF result->>'outcome' IS DISTINCT FROM 'mismatch' OR EXISTS (
        SELECT 1 FROM public.provider_wallet_ledger WHERE payment_id = attempt_id
      ) THEN RAISE EXCEPTION 'Late success bypassed admin reconciliation: %', result; END IF;
      pass := pass + 2;
    ELSE
      rejected := public.reject_booking_palpluss_start(attempt_id);
      IF NOT rejected OR NOT EXISTS (
        SELECT 1 FROM public.bookings WHERE id = booking_record AND status = 'payment_failed'
      ) THEN
        RAISE EXCEPTION 'Definite initiation rejection did not allow retry: rejection %, status %', rejected,
          (SELECT status FROM public.bookings WHERE id = booking_record);
      END IF;
      pass := pass + 1;
    END IF;
  END LOOP;
  RAISE EXCEPTION 'BOOKING_PALPLUSS_RESULT pass=% fail=0', pass;
END;
$$;
