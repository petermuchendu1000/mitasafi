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
  competing_record uuid;
  dispute_record uuid;
  case_version timestamptz;
  old_version timestamptz;
  saved_wallet numeric;
  saved_credit_count integer;
  first_receipt constant text := 'QA2026Z018';
  settlement jsonb;
  scenario text;
  verdict text;
  pass integer := 0;
BEGIN
  IF has_function_privilege('authenticated', 'public.reconcile_booking_payment(uuid,uuid,timestamptz,text,text,text,numeric,text)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.settle_booking_payment(uuid,text,integer,text,numeric,text,uuid)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.reconcile_booking_payment(uuid,uuid,timestamptz,text,text,text,numeric,text)', 'EXECUTE')
    OR has_table_privilege('authenticated', 'public.admin_booking_payment_queue', 'SELECT')
    OR NOT has_table_privilege('service_role', 'public.admin_booking_payment_queue', 'SELECT')
    OR has_table_privilege('service_role', 'public.booking_payment_settlement_claims', 'INSERT') THEN
    RAISE EXCEPTION 'Incorrect payment reconciliation grants';
  END IF;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES
    (customer_user, 'admin-reconcile-customer@test.invalid'), (provider_user, 'admin-reconcile-provider@test.invalid'),
    (admin_user, 'admin-reconcile-operator@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (customer_user, 'admin-reconcile-customer@test.invalid'), (provider_user, 'admin-reconcile-provider@test.invalid'),
    (admin_user, 'admin-reconcile-operator@test.invalid');
  PERFORM public.grant_admin_role(admin_user, 'Payment reconciliation SQL test');
  INSERT INTO public.service_providers (user_id, business_name, is_active, is_verified)
  VALUES (provider_user, 'Test provider for payment reconciliation', true, true) RETURNING id INTO provider_record;
  SELECT id, service_type_id INTO STRICT catalog_service, catalog_type FROM public.services WHERE slug = 'standard-house-cleaning';

  SET LOCAL ROLE service_role;
  FOREACH scenario IN ARRAY ARRAY['restore', 'dispute', 'terminal', 'dismiss'] LOOP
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
      status, payment_method, idempotency_key, mpesa_checkout_request_id)
    VALUES (booking_record, customer_user, provider_record, 1000, 100, 900, 'pending', 'mpesa',
      'admin-reconcile-' || scenario, 'admin-reconcile-checkout-' || scenario) RETURNING id INTO payment_record;

    IF scenario IN ('restore', 'terminal', 'dismiss') THEN
      PERFORM public.fail_booking_payment(payment_record, 1032, 'Synthetic non-payment');
      UPDATE public.booking_payments SET needs_reconciliation = true WHERE id = payment_record;
    END IF;
    IF scenario = 'terminal' THEN
      UPDATE public.bookings SET status = 'cancelled_customer', cancellation_reason = 'Synthetic cancellation'
      WHERE id = booking_record;
    END IF;
    IF scenario = 'dispute' THEN
      dispute_record := gen_random_uuid();
      IF (SELECT outcome FROM public.file_booking_dispute(booking_record, customer_user, dispute_record, 'quality',
          'The customer raised a dispute while payment confirmation was pending.', 'partial_refund')) IS DISTINCT FROM 'filed' THEN
        RAISE EXCEPTION 'Could not create the active dispute fixture';
      END IF;
    END IF;
    SELECT updated_at INTO case_version FROM public.booking_payments WHERE id = payment_record;
    SELECT wallet_balance INTO saved_wallet FROM public.service_providers WHERE id = provider_record;
    SELECT count(*) INTO saved_credit_count FROM public.provider_wallet_ledger WHERE provider_id = provider_record;

    IF scenario = 'restore' THEN
      BEGIN
        PERFORM public.reconcile_booking_payment(payment_record, customer_user, case_version, 'add_note', 'Denied');
        RAISE EXCEPTION 'Participant performed an admin payment operation';
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
      BEGIN
        PERFORM public.reconcile_booking_payment(payment_record, admin_user, case_version, 'record_settlement', 'Malformed receipt', 'bad', 1000, 'KES');
        RAISE EXCEPTION 'Malformed receipt accepted';
      EXCEPTION WHEN invalid_parameter_value THEN NULL;
      END;
      IF public.reconcile_booking_payment(payment_record, admin_user, case_version, 'record_settlement', 'Wrong amount', first_receipt, 999.99, 'KES')
        IS DISTINCT FROM 'payment_review_required' THEN RAISE EXCEPTION 'Mismatched amount was accepted'; END IF;
      pass := pass + 1;

      INSERT INTO public.booking_payments (booking_id, payer_id, provider_id, amount, platform_fee, provider_amount,
        status, payment_method, idempotency_key, mpesa_checkout_request_id, created_at)
      VALUES (booking_record, customer_user, provider_record, 1000, 100, 900, 'pending', 'mpesa',
        'admin-reconcile-sibling', 'admin-reconcile-checkout-sibling', now() - interval '1 hour') RETURNING id INTO competing_record;
      verdict := public.reconcile_booking_payment(payment_record, admin_user, case_version, 'record_settlement',
        'Compared the original transaction in the payment portal.', lower(first_receipt), 1000, 'KES');
      IF verdict IS DISTINCT FROM 'settled' OR NOT EXISTS (
        SELECT 1 FROM public.booking_payments WHERE id = payment_record AND status = 'completed' AND mpesa_receipt_number = first_receipt
          AND settlement_verified_by = 'manual_reconciliation' AND NOT needs_reconciliation AND reconciliation_reviewed_at IS NOT NULL
      ) OR NOT EXISTS (
        SELECT 1 FROM public.bookings WHERE id = booking_record AND status = 'resolved' AND payment_status = 'paid'
      ) THEN RAISE EXCEPTION 'Could not record and sync a verified failed attempt. Result: %', verdict; END IF;
      IF public.reconcile_booking_payment(payment_record, admin_user, case_version, 'record_settlement',
        'Old version', first_receipt, 1000, 'KES') IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'Stale settlement accepted'; END IF;
      pass := pass + 1;

      settlement := public.settle_booking_payment(competing_record, 'QA2026Z028', 0, 'Synthetic competing settlement', 1000);
      IF settlement->>'outcome' IS DISTINCT FROM 'duplicate_settlement' OR (settlement->>'credited')::boolean IS DISTINCT FROM false
        OR (SELECT wallet_balance FROM public.service_providers WHERE id = provider_record) IS DISTINCT FROM (saved_wallet + 900)
        OR (SELECT count(*) FROM public.provider_wallet_ledger WHERE provider_id = provider_record) <> saved_credit_count + 1 THEN
        RAISE EXCEPTION 'Competing booking attempt credited its provider: %', settlement;
      END IF;
      PERFORM public.expire_stale_booking_payments(interval '15 min', booking_record);
      IF NOT EXISTS (SELECT 1 FROM public.booking_payments WHERE id = competing_record AND status = 'failed' AND needs_reconciliation
        AND metadata->>'settlement_conflict' = 'duplicate_settlement') THEN RAISE EXCEPTION 'Expiry discarded a known settlement conflict'; END IF;
      pass := pass + 1;

    ELSIF scenario = 'dispute' THEN
      settlement := public.settle_booking_payment(payment_record, NULL, 0, 'Synthetic payment query during dispute');
      IF settlement->>'outcome' IS DISTINCT FROM 'settled' OR NOT EXISTS (
        SELECT 1 FROM public.bookings WHERE id = booking_record AND status = 'disputed' AND payment_status = 'paid'
      ) OR EXISTS (SELECT 1 FROM public.admin_booking_payment_queue WHERE payment_id = payment_record AND booking_out_of_sync) THEN
        RAISE EXCEPTION 'Settlement changed or misclassified an active paid dispute';
      END IF;
      pass := pass + 1;

      IF NOT EXISTS (SELECT 1 FROM public.admin_booking_payment_queue WHERE payment_id = payment_record
        AND needs_review AND NOT booking_out_of_sync) THEN
        RAISE EXCEPTION 'The queue hid a missing payment receipt';
      END IF;
      SELECT updated_at INTO case_version FROM public.booking_payments WHERE id = payment_record;
      verdict := public.reconcile_booking_payment(payment_record, admin_user, case_version, 'attach_receipt',
        'Verified receipt for the already settled payment.', 'QA2026Z038', 1000, 'KES');
      IF verdict IS DISTINCT FROM 'receipt_attached' OR NOT EXISTS (
        SELECT 1 FROM public.bookings WHERE id = booking_record AND status = 'disputed' AND payment_ref = 'QA2026Z038'
      ) OR EXISTS (SELECT 1 FROM public.admin_booking_payment_queue WHERE payment_id = payment_record AND needs_review)
        OR (SELECT wallet_balance FROM public.service_providers WHERE id = provider_record) IS DISTINCT FROM (saved_wallet + 900)
        OR (SELECT count(*) FROM public.provider_wallet_ledger WHERE provider_id = provider_record) <> saved_credit_count + 1 THEN
        RAISE EXCEPTION 'Receipt attachment credited twice or failed to preserve the dispute. Result: %', verdict;
      END IF;
      pass := pass + 1;

      UPDATE public.bookings SET payment_status = 'pending', payment_ref = NULL WHERE id = booking_record;
      UPDATE public.booking_payments SET needs_reconciliation = true WHERE id = payment_record RETURNING updated_at INTO case_version;
      verdict := public.reconcile_booking_payment(payment_record, admin_user, case_version, 'sync_booking', 'Repair paid booking fields');
      IF verdict IS DISTINCT FROM 'booking_synced' OR NOT EXISTS (
        SELECT 1 FROM public.bookings WHERE id = booking_record AND status = 'disputed' AND payment_status = 'paid'
      ) OR EXISTS (SELECT 1 FROM public.admin_booking_payment_queue WHERE payment_id = payment_record AND needs_review)
        OR (SELECT wallet_balance FROM public.service_providers WHERE id = provider_record) IS DISTINCT FROM (saved_wallet + 900)
        OR (SELECT count(*) FROM public.provider_wallet_ledger WHERE provider_id = provider_record) <> saved_credit_count + 1 THEN
        RAISE EXCEPTION 'Booking sync was unsafe or failed. Result: %', verdict;
      END IF;
      pass := pass + 1;

    ELSIF scenario = 'terminal' THEN
      verdict := public.reconcile_booking_payment(payment_record, admin_user, case_version, 'record_settlement',
        'Existing receipt belongs to another booking.', first_receipt, 1000, 'KES');
      IF verdict IS DISTINCT FROM 'receipt_in_use' THEN RAISE EXCEPTION 'Reused receipt accepted: %', verdict; END IF;
      SELECT updated_at INTO case_version FROM public.booking_payments WHERE id = payment_record;
      verdict := public.reconcile_booking_payment(payment_record, admin_user, case_version, 'record_settlement',
        'Confirmed receipt for this cancelled booking.', 'QA2026Z048', 1000, 'KES');
      IF verdict IS DISTINCT FROM 'settled_needs_sync' OR NOT EXISTS (
        SELECT 1 FROM public.bookings WHERE id = booking_record AND status = 'cancelled_customer'
      ) OR NOT EXISTS (SELECT 1 FROM public.admin_booking_payment_queue WHERE payment_id = payment_record AND needs_review AND reviewed_at IS NULL) THEN
        RAISE EXCEPTION 'Verified payment hid or reopened a cancelled booking: %', verdict;
      END IF;
      SELECT updated_at INTO case_version FROM public.booking_payments WHERE id = payment_record;
      IF public.reconcile_booking_payment(payment_record, admin_user, case_version, 'sync_booking', 'Review cancelled booking')
        IS DISTINCT FROM 'booking_sync_required' THEN RAISE EXCEPTION 'Sync reopened a cancelled booking'; END IF;
      pass := pass + 1;

    ELSE
      old_version := case_version;
      verdict := public.reconcile_booking_payment(payment_record, admin_user, case_version, 'add_note', 'Payment portal review underway.');
      SELECT updated_at INTO case_version FROM public.booking_payments WHERE id = payment_record;
      IF verdict IS DISTINCT FROM 'note_added' OR case_version <= old_version
        OR NOT EXISTS (SELECT 1 FROM public.admin_booking_payment_queue WHERE payment_id = payment_record AND needs_review AND reviewed_at IS NULL) THEN
        RAISE EXCEPTION 'Review note incorrectly cleared payment follow-up';
      END IF;
      IF public.reconcile_booking_payment(payment_record, admin_user, old_version, 'dismiss_no_charge', 'Stale dismissal')
        IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'Stale dismissal accepted'; END IF;
      verdict := public.reconcile_booking_payment(payment_record, admin_user, case_version, 'dismiss_no_charge', 'Verified no debit in the payment portal.');
      IF verdict IS DISTINCT FROM 'dismissed' OR NOT EXISTS (
        SELECT 1 FROM public.admin_booking_payment_queue WHERE payment_id = payment_record AND NOT needs_review AND reviewed_at IS NOT NULL
      ) OR (SELECT wallet_balance FROM public.service_providers WHERE id = provider_record) IS DISTINCT FROM saved_wallet THEN
        RAISE EXCEPTION 'No-charge review changed money or did not close follow-up: %', verdict;
      END IF;
      pass := pass + 1;

      SELECT updated_at INTO case_version FROM public.booking_payments WHERE id = payment_record;
      verdict := public.reconcile_booking_payment(payment_record, admin_user, case_version, 'flag_for_review',
        'A new statement needs separate review.');
      IF verdict IS DISTINCT FROM 'flagged' OR NOT EXISTS (
        SELECT 1 FROM public.admin_booking_payment_queue WHERE payment_id = payment_record AND needs_review
          AND reviewed_at IS NULL AND payment_status = 'failed'
      ) OR (SELECT wallet_balance FROM public.service_providers WHERE id = provider_record) IS DISTINCT FROM saved_wallet THEN
        RAISE EXCEPTION 'Flagging a prior no-charge decision did not reopen the payment review safely: %', verdict;
      END IF;
      pass := pass + 1;

      INSERT INTO public.booking_payments (booking_id, payer_id, provider_id, amount, platform_fee, provider_amount,
        status, payment_method, idempotency_key)
      VALUES (booking_record, provider_user, provider_record, 1000, 100, 900, 'pending', 'mpesa', 'admin-reconcile-wrong-payer')
      RETURNING id INTO competing_record;
      settlement := public.settle_booking_payment(competing_record, 'QA2026Z058', 0, 'Wrong payer', 1000);
      IF settlement->>'outcome' IS DISTINCT FROM 'payment_review_required'
        OR NOT EXISTS (SELECT 1 FROM public.booking_payments WHERE id = competing_record AND needs_reconciliation)
        OR (SELECT wallet_balance FROM public.service_providers WHERE id = provider_record) IS DISTINCT FROM saved_wallet THEN
        RAISE EXCEPTION 'A payment with the wrong payer credited its provider';
      END IF;
      pass := pass + 1;
    END IF;

    IF (SELECT count(*) FROM public.notifications WHERE booking_id = booking_record AND metadata->>'event' = 'booking_payment_reconciled')
      <> (CASE WHEN scenario IN ('restore', 'terminal') THEN 2 ELSE 0 END) THEN
      RAISE EXCEPTION 'Unexpected transaction notices for %', scenario;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'booking_payment' AND entity_id = payment_record
      AND action LIKE 'booking_payment_reconciliation_%' AND user_id = admin_user AND details ? 'reason' AND NOT (details ? 'receipt')) THEN
      RAISE EXCEPTION 'Missing safe audit event for %', scenario;
    END IF;
  END LOOP;

  RESET ROLE;
  RAISE EXCEPTION 'ADMIN_PAYMENT_RECONCILIATION_RESULT pass=% fail=0', pass;
END
$$;
