DO $$
DECLARE
  customer_user uuid := gen_random_uuid();
  provider_user uuid := gen_random_uuid();
  admin_user uuid := gen_random_uuid();
  provider_record uuid;
  catalog_service uuid;
  catalog_type uuid;
  booking_record uuid;
  payment_record uuid;
  dispute_record uuid;
  old_referral uuid;
  approved_referral uuid;
  payout_record uuid;
  initial_version timestamptz;
  current_version timestamptz;
  saved_payment jsonb;
  saved_payout jsonb;
  saved_wallet numeric;
  pass integer := 0;
BEGIN
  IF has_function_privilege('authenticated', 'public.record_dispute_refund_review(uuid,uuid,timestamptz,text,numeric,text)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.record_dispute_refund_review(uuid,uuid,timestamptz,text,numeric,text)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.record_dispute_refund_review(uuid,uuid,timestamptz,text,numeric,text)', 'EXECUTE')
    OR has_column_privilege('authenticated', 'public.booking_disputes', 'refund_payment_id', 'SELECT')
    OR has_column_privilege('anon', 'public.booking_disputes', 'refund_review_reason', 'SELECT')
    OR NOT has_column_privilege('authenticated', 'public.booking_disputes', 'refund_review_reason', 'SELECT') THEN
    RAISE EXCEPTION 'Refund review privileges expose private review or payment fields';
  END IF;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES
    (customer_user, 'test-refund-handoff-customer@example.invalid'), (provider_user, 'test-refund-handoff-provider@example.invalid'),
    (admin_user, 'test-refund-handoff-admin@example.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (customer_user, 'test-refund-handoff-customer@example.invalid'), (provider_user, 'test-refund-handoff-provider@example.invalid'),
    (admin_user, 'test-refund-handoff-admin@example.invalid');
  PERFORM public.grant_admin_role(admin_user, 'Refund handoff workflow test');
  INSERT INTO public.service_providers (user_id, business_name, is_active, is_verified)
  VALUES (provider_user, 'Test refund handoff provider', true, true) RETURNING id INTO provider_record;
  SELECT id, service_type_id INTO STRICT catalog_service, catalog_type FROM public.services WHERE slug = 'standard-house-cleaning';

  SET LOCAL ROLE service_role;
  FOR fixture_number IN 1..2 LOOP
    INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type,
      status, agreed_price, estimated_duration_minutes, pricing_snapshot, currency)
    VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted', 1000, 60,
      '{"total":1000}', 'KES') RETURNING id INTO booking_record;
    UPDATE public.bookings SET status = 'confirmed' WHERE id = booking_record;
    UPDATE public.bookings SET status = 'in_progress' WHERE id = booking_record;
    UPDATE public.bookings SET actual_start = now() - interval '2 hours' WHERE id = booking_record;
    UPDATE public.bookings SET status = 'completed' WHERE id = booking_record;
    UPDATE public.bookings SET status = 'customer_confirmed' WHERE id = booking_record;
    UPDATE public.bookings SET status = 'payment_pending' WHERE id = booking_record;

    INSERT INTO public.booking_payments (booking_id, payer_id, provider_id, amount, platform_fee, provider_amount,
      status, payment_method, idempotency_key)
    VALUES (booking_record, customer_user, provider_record, 1000, 100, 900, 'pending', 'mpesa',
      'test-refund-handoff-' || fixture_number) RETURNING id INTO payment_record;
    PERFORM public.settle_booking_payment(payment_record,
      CASE WHEN fixture_number = 1 THEN 'TEST-REFUND-HANDOFF-RECEIPT-A' END, 0, 'Synthetic settlement', 1000);
    IF (SELECT status FROM public.bookings WHERE id = booking_record) IS DISTINCT FROM 'resolved' THEN
      RAISE EXCEPTION 'Test booking did not settle';
    END IF;

    IF fixture_number = 1 THEN
      payout_record := (public.request_provider_payout(provider_record, 900, 'mpesa', '+254700000000',
        'TEST-REFUND-HANDOFF-PAYOUT')->>'payout_id')::uuid;
      IF payout_record IS NULL THEN RAISE EXCEPTION 'Test payout was not recorded'; END IF;
      UPDATE public.provider_payouts SET status = 'completed', processed_at = now() WHERE id = payout_record;
    END IF;

    dispute_record := gen_random_uuid();
    IF (SELECT outcome FROM public.file_booking_dispute(booking_record, customer_user, dispute_record, 'quality',
        'The customer asked for a refund because the service did not match the agreed work.', 'partial_refund')) <> 'filed' THEN
      RAISE EXCEPTION 'Test booking did not accept a dispute';
    END IF;
    SELECT updated_at INTO current_version FROM public.booking_disputes WHERE id = dispute_record;
    IF NOT public.review_booking_dispute(dispute_record, admin_user, current_version, 'investigate') THEN
      RAISE EXCEPTION 'Test dispute did not enter review';
    END IF;
    SELECT updated_at INTO initial_version FROM public.booking_disputes WHERE id = dispute_record;

    IF fixture_number = 1 THEN
      INSERT INTO public.booking_disputes (booking_id, reported_by, reported_by_role, dispute_type, description, status,
        refund_status, refund_amount) VALUES (booking_record, customer_user, 'customer', 'quality', 'Legacy referral',
        'investigating', 'pending', 100) RETURNING id, updated_at INTO old_referral, current_version;
      IF public.record_dispute_refund_review(old_referral, admin_user, current_version, 'decline', NULL, 'Legacy state needs payment review') <> 'conflict' THEN
        RAISE EXCEPTION 'A legacy referral without verified local provenance could be declined';
      END IF;
      INSERT INTO public.booking_disputes (booking_id, reported_by, reported_by_role, dispute_type, description, status,
        refund_status, refund_amount) VALUES (booking_record, customer_user, 'customer', 'quality', 'Approved historical case',
        'investigating', 'approved', 200) RETURNING id, updated_at INTO approved_referral, current_version;
      BEGIN
        PERFORM public.review_booking_dispute(approved_referral, admin_user, current_version, 'resolve', 'Should remain under review');
        RAISE EXCEPTION 'Could finish a case with a historically approved refund';
      EXCEPTION WHEN check_violation THEN
        IF SQLERRM <> 'Address the refund referral before closing this dispute.' THEN RAISE; END IF;
      END;
      INSERT INTO public.booking_disputes (booking_id, reported_by, reported_by_role, dispute_type, description, status,
        refund_status, refund_amount) VALUES
        (booking_record, customer_user, 'customer', 'quality', 'Processed prior refund', 'closed', 'processed', 300),
        (booking_record, customer_user, 'customer', 'quality', 'Unknown legacy status', 'closed', NULL, 50),
        (booking_record, customer_user, 'customer', 'quality', 'Declined historical case', 'closed', 'rejected', 1000);

      IF public.record_dispute_refund_review(dispute_record, admin_user, initial_version, 'refer', 350.01, 'Over remaining amount')
          <> 'amount_exceeds_available' THEN
        RAISE EXCEPTION 'Cumulative refund cap did not subtract pending, approved and processed amounts';
      END IF;
      pass := pass + 1;
    ELSE
      IF public.record_dispute_refund_review(dispute_record, admin_user, initial_version, 'refer', 350, 'Missing original receipt')
          <> 'payment_review_required' THEN
        RAISE EXCEPTION 'Referral accepted a settled payment without an original receipt';
      END IF;
      UPDATE public.booking_payments SET mpesa_receipt_number = 'TEST-REFUND-HANDOFF-RECEIPT-B', amount_mismatch = true
      WHERE id = payment_record;
      IF public.record_dispute_refund_review(dispute_record, admin_user, initial_version, 'refer', 350, 'Amount needs reconciliation')
          <> 'payment_review_required' THEN
        RAISE EXCEPTION 'Referral accepted a mismatched payment';
      END IF;
      UPDATE public.booking_payments SET amount_mismatch = false WHERE id = payment_record;
      pass := pass + 1;
    END IF;

    BEGIN
      PERFORM public.record_dispute_refund_review(dispute_record, customer_user, initial_version, 'refer', 350, 'Not an admin');
      RAISE EXCEPTION 'Participant was allowed to refer a refund';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      PERFORM public.record_dispute_refund_review(dispute_record, admin_user, initial_version, 'refer', 0.001, 'Subcent amount');
      RAISE EXCEPTION 'Subcent proposal was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;

    SELECT to_jsonb(payment) INTO saved_payment FROM public.booking_payments AS payment WHERE id = payment_record;
    SELECT to_jsonb(payout) INTO saved_payout FROM public.provider_payouts AS payout WHERE id = payout_record;
    SELECT wallet_balance INTO saved_wallet FROM public.service_providers WHERE id = provider_record;

    IF public.record_dispute_refund_review(dispute_record, admin_user, initial_version, 'refer', 350, '  Check this amount.  ') IS DISTINCT FROM 'referred' THEN
      RAISE EXCEPTION 'The referral failed to record';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.booking_disputes WHERE id = dispute_record AND status = 'investigating'
        AND refund_status = 'pending' AND refund_amount = 350 AND refund_payment_id = payment_record
        AND refund_review_reason = 'Check this amount.') THEN
      RAISE EXCEPTION 'The referral was not recorded against the original payment';
    END IF;
    SELECT updated_at INTO current_version FROM public.booking_disputes WHERE id = dispute_record;
    IF current_version <= initial_version
      OR public.record_dispute_refund_review(dispute_record, admin_user, initial_version, 'decline', NULL, 'Old version') <> 'conflict'
      OR public.record_dispute_refund_review(dispute_record, admin_user, current_version, 'refer', 350, 'Repeat proposal') <> 'conflict' THEN
      RAISE EXCEPTION 'A stale or repeated action was allowed';
    END IF;
    BEGIN
      PERFORM public.review_booking_dispute(dispute_record, admin_user, current_version, 'close', 'Should remain under review');
      RAISE EXCEPTION 'Could finish a case with a pending referral';
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM <> 'Address the refund referral before closing this dispute.' THEN RAISE; END IF;
    END;
    pass := pass + 1;

    IF public.record_dispute_refund_review(dispute_record, admin_user, current_version, 'decline', NULL, 'The evidence did not support this amount.') IS DISTINCT FROM 'declined' THEN
      RAISE EXCEPTION 'The referral could not be declined';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.booking_disputes WHERE id = dispute_record AND status = 'investigating'
        AND refund_status = 'rejected' AND refund_amount = 350 AND refund_payment_id = payment_record
        AND refund_review_reason = 'The evidence did not support this amount.') THEN
      RAISE EXCEPTION 'Decline did not retain the proposal and record its new reason';
    END IF;

    IF saved_payment IS DISTINCT FROM (SELECT to_jsonb(payment) FROM public.booking_payments AS payment WHERE id = payment_record)
      OR saved_payout IS DISTINCT FROM (SELECT to_jsonb(payout) FROM public.provider_payouts AS payout WHERE id = payout_record)
      OR saved_wallet IS DISTINCT FROM (SELECT wallet_balance FROM public.service_providers WHERE id = provider_record)
      OR (SELECT status FROM public.bookings WHERE id = booking_record) IS DISTINCT FROM 'disputed' THEN
      RAISE EXCEPTION 'Handoff changed the payment, payout, wallet or booking status';
    END IF;
    IF (SELECT count(*) FROM public.audit_log WHERE entity_id = dispute_record AND entity_type = 'booking_dispute'
      AND action IN ('booking_dispute_refund_referred', 'booking_dispute_refund_declined')) <> 2
      OR (SELECT count(*) FROM public.notifications WHERE booking_id = booking_record AND metadata ? 'refund_review'
        AND message LIKE '%did not move any money%') <> 4 THEN
      RAISE EXCEPTION 'Refund decision notices or audit events missing or duplicated';
    END IF;
    pass := pass + 1;

    SELECT updated_at INTO current_version FROM public.booking_disputes WHERE id = dispute_record;
    IF NOT public.review_booking_dispute(dispute_record, admin_user, current_version, 'close', 'Refund review completed.') THEN
      RAISE EXCEPTION 'Could not finish a dispute after declining its referral';
    END IF;
    IF (SELECT status::text FROM public.bookings WHERE id = booking_record)
      IS DISTINCT FROM (CASE WHEN fixture_number = 1 THEN 'disputed' ELSE 'resolved' END) THEN
      RAISE EXCEPTION 'Unexpected restored booking state after declining the refund referral';
    END IF;
    pass := pass + 1;
  END LOOP;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', customer_user::text, true);
  IF NOT EXISTS (SELECT 1 FROM public.booking_disputes WHERE id = dispute_record AND refund_review_reason = 'The evidence did not support this amount.') THEN
    RAISE EXCEPTION 'The customer could not read their refund review reason';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', admin_user::text, true);
  IF EXISTS (SELECT 1 FROM public.booking_disputes WHERE id = dispute_record) THEN
    RAISE EXCEPTION 'A nonparticipant could read refund review under participant policy';
  END IF;
  RESET ROLE;
  pass := pass + 1;
  RAISE EXCEPTION 'DISPUTE_REFUND_REVIEW_RESULT pass=% fail=0', pass;
END
$$;
