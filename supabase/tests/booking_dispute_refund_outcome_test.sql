DO $test$
DECLARE
  customer_user uuid := gen_random_uuid();
  provider_user uuid := gen_random_uuid();
  admin_user uuid := gen_random_uuid();
  other_admin uuid := gen_random_uuid();
  provider_record uuid;
  catalog_service uuid;
  catalog_type uuid;
  booking_record uuid;
  payment_record uuid;
  dispute_record uuid;
  old_referral uuid;
  booking_ids uuid[] := ARRAY[]::uuid[];
  payment_ids uuid[] := ARRAY[]::uuid[];
  dispute_ids uuid[] := ARRAY[]::uuid[];
  pending_version timestamptz;
  approval_version timestamptz;
  processed_version timestamptz;
  proof_time timestamptz;
  saved_payment jsonb;
  saved_booking jsonb;
  saved_wallet numeric;
  saved_credits jsonb;
  unrelated_user uuid := gen_random_uuid();
  blocking_constraint text;
  checks integer := 0;
  rpc regprocedure := to_regprocedure(
    'public.record_booking_dispute_refund_outcome(uuid,uuid,timestamptz,text,numeric,text,text,text,timestamptz)'
  );
BEGIN
  IF rpc IS NULL THEN RAISE EXCEPTION 'Booking refund outcome RPC is absent'; END IF;
  IF has_function_privilege('anon', rpc::oid, 'EXECUTE')
    OR has_function_privilege('authenticated', rpc::oid, 'EXECUTE')
    OR NOT has_function_privilege('service_role', rpc::oid, 'EXECUTE')
    OR has_any_column_privilege('authenticated', 'public.booking_dispute_refund_outcomes', 'SELECT')
    OR has_any_column_privilege('anon', 'public.booking_dispute_refund_outcomes', 'SELECT')
    OR has_table_privilege('service_role', 'public.booking_dispute_refund_outcomes', 'UPDATE')
    OR NOT has_table_privilege('service_role', 'public.booking_dispute_refund_outcomes', 'SELECT')
    OR NOT has_column_privilege('authenticated', 'public.booking_disputes', 'refund_confirmed_at', 'SELECT') THEN
    RAISE EXCEPTION 'Booking refund outcomes expose private fields or lack operator access';
  END IF;
  checks := checks + 1;

  IF (
    SELECT count(*)
    FROM pg_catalog.pg_constraint AS fk
    JOIN pg_catalog.pg_attribute AS actor
      ON actor.attrelid = fk.conrelid AND actor.attnum = fk.conkey[1]
    JOIN pg_catalog.pg_attribute AS profile
      ON profile.attrelid = fk.confrelid AND profile.attnum = fk.confkey[1]
    WHERE fk.conrelid = 'public.booking_dispute_refund_outcomes'::regclass
      AND fk.confrelid = 'public.profiles'::regclass
      AND fk.contype = 'f' AND fk.confdeltype = 'r' AND fk.convalidated
      AND cardinality(fk.conkey) = 1 AND cardinality(fk.confkey) = 1
      AND actor.attname IN ('approved_by', 'confirmed_by')
      AND profile.attname = 'id'
      AND fk.conname = 'booking_dispute_refund_outcomes_' || actor.attname || '_fkey'
  ) <> 2 THEN
    RAISE EXCEPTION 'Booking refund actor references must retain validated profile foreign keys';
  END IF;
  checks := checks + 1;

  INSERT INTO auth.users (id, email) VALUES
    (customer_user, 'test-confirm-refund-customer@example.invalid'),
    (provider_user, 'test-confirm-refund-provider@example.invalid'),
    (admin_user, 'test-confirm-refund-admin@example.invalid'),
    (other_admin, 'test-confirm-refund-second-admin@example.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (customer_user, 'test-confirm-refund-customer@example.invalid'),
    (provider_user, 'test-confirm-refund-provider@example.invalid'),
    (admin_user, 'test-confirm-refund-admin@example.invalid'),
    (other_admin, 'test-confirm-refund-second-admin@example.invalid');
  PERFORM public.grant_admin_role(admin_user, 'Booking refund confirmation test');
  PERFORM public.grant_admin_role(other_admin, 'Booking refund confirmation replay test');
  INSERT INTO public.service_providers (user_id, business_name, is_active, is_verified)
  VALUES (provider_user, 'Test refund confirmation provider', true, true) RETURNING id INTO provider_record;
  SELECT id, service_type_id INTO STRICT catalog_service, catalog_type
  FROM public.services WHERE slug = 'standard-house-cleaning';

  SET LOCAL ROLE service_role;
  FOR fixture_number IN 1..2 LOOP
    INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type,
      status, agreed_price, estimated_duration_minutes, pricing_snapshot, currency)
    VALUES (customer_user, provider_record, catalog_service, catalog_type, 'standard', 'submitted',
      1000, 60, '{"total":1000}', 'KES') RETURNING id INTO booking_record;
    UPDATE public.bookings SET status = 'confirmed' WHERE id = booking_record;
    UPDATE public.bookings SET status = 'in_progress' WHERE id = booking_record;
    UPDATE public.bookings SET actual_start = now() - interval '2 hours' WHERE id = booking_record;
    UPDATE public.bookings SET status = 'completed' WHERE id = booking_record;
    UPDATE public.bookings SET status = 'customer_confirmed' WHERE id = booking_record;
    UPDATE public.bookings SET status = 'payment_pending' WHERE id = booking_record;
    INSERT INTO public.booking_payments (booking_id, payer_id, provider_id, amount, platform_fee, provider_amount,
      status, payment_method, idempotency_key, mpesa_phone)
    VALUES (booking_record, customer_user, provider_record, 1000, 100, 900, 'pending', 'mpesa',
      'test-confirm-refund-' || fixture_number, '0712345678') RETURNING id INTO payment_record;
    PERFORM public.settle_booking_payment(payment_record, 'BCPAY0000' || fixture_number, 0, 'Synthetic settlement', 1000);

    dispute_record := gen_random_uuid();
    IF (SELECT outcome FROM public.file_booking_dispute(booking_record, customer_user, dispute_record, 'quality',
        'The service did not match the agreed work and the customer requested a refund.', 'partial_refund'))
      IS DISTINCT FROM 'filed' THEN RAISE EXCEPTION 'Test booking did not accept a dispute'; END IF;
    SELECT updated_at INTO pending_version FROM public.booking_disputes WHERE id = dispute_record;
    IF NOT public.review_booking_dispute(dispute_record, admin_user, pending_version, 'investigate') THEN
      RAISE EXCEPTION 'Test dispute did not enter review';
    END IF;
    SELECT updated_at INTO pending_version FROM public.booking_disputes WHERE id = dispute_record;
    IF public.record_dispute_refund_review(dispute_record, admin_user, pending_version, 'refer', 325.25, 'Check this amount')
      IS DISTINCT FROM 'referred' THEN RAISE EXCEPTION 'Test dispute did not record a referral'; END IF;
    booking_ids := array_append(booking_ids, booking_record);
    payment_ids := array_append(payment_ids, payment_record);
    dispute_ids := array_append(dispute_ids, dispute_record);
  END LOOP;

  dispute_record := dispute_ids[1];
  booking_record := booking_ids[1];
  payment_record := payment_ids[1];
  SELECT updated_at INTO pending_version FROM public.booking_disputes WHERE id = dispute_record;
  SELECT to_jsonb(payment) INTO saved_payment FROM public.booking_payments AS payment WHERE id = payment_record;
  SELECT to_jsonb(booking) INTO saved_booking FROM public.bookings AS booking WHERE id = booking_record;
  SELECT wallet_balance INTO saved_wallet FROM public.service_providers WHERE id = provider_record;
  SELECT jsonb_agg(to_jsonb(credit) ORDER BY credit.id) INTO saved_credits
  FROM public.provider_wallet_ledger AS credit WHERE provider_id = provider_record;

  BEGIN
    PERFORM public.record_booking_dispute_refund_outcome(dispute_record, customer_user, pending_version, 'approve',
      NULL, NULL, NULL, NULL, NULL);
    RAISE EXCEPTION 'A customer identity could approve a refund';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF public.record_booking_dispute_refund_outcome(dispute_record, admin_user, pending_version, 'confirm',
      325.25, 'RXTEST0001', 'BCPAY00001', '5678', clock_timestamp()) IS DISTINCT FROM 'conflict'
    OR public.record_booking_dispute_refund_outcome(dispute_record, admin_user, pending_version - interval '1 second', 'approve',
      NULL, NULL, NULL, NULL, NULL) IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Refund confirmation skipped approval or accepted an older case version';
  END IF;
  checks := checks + 1;

  INSERT INTO public.booking_disputes (booking_id, reported_by, reported_by_role, dispute_type, description, status,
    refund_status, refund_amount)
  VALUES (booking_record, customer_user, 'customer', 'quality', 'Historical approved case', 'investigating', 'approved', 80)
  RETURNING id, updated_at INTO old_referral, approval_version;
  IF public.record_booking_dispute_refund_outcome(old_referral, admin_user, approval_version, 'confirm',
      80, 'RXTEST0003', 'BCPAY00001', '5678', clock_timestamp()) IS DISTINCT FROM 'legacy_review_required' THEN
    RAISE EXCEPTION 'Historical approval was recorded as confirmed without durable approval';
  END IF;
  checks := checks + 1;

  -- The collected payment is the ceiling for every open refund on the booking
  -- together, not for each dispute on its own. 325.25 fits under 1000 alone and
  -- does not once another 900 is still open beside it.
  UPDATE public.booking_disputes SET refund_amount = 900 WHERE id = old_referral;
  IF public.record_booking_dispute_refund_outcome(dispute_record, admin_user, pending_version, 'approve',
      NULL, NULL, NULL, NULL, NULL) IS DISTINCT FROM 'payment_review_required' THEN
    RAISE EXCEPTION 'Approval ignored refunds already open on the same booking';
  END IF;
  UPDATE public.booking_disputes SET refund_amount = 80 WHERE id = old_referral;
  checks := checks + 1;


  IF public.record_booking_dispute_refund_outcome(dispute_record, admin_user, pending_version, 'approve',
      NULL, NULL, NULL, NULL, NULL) IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'Valid referral could not be approved'; END IF;
  SELECT updated_at INTO approval_version FROM public.booking_disputes WHERE id = dispute_record;
  IF approval_version <= pending_version
    OR public.record_booking_dispute_refund_outcome(dispute_record, admin_user, pending_version, 'approve',
      NULL, NULL, NULL, NULL, NULL) IS DISTINCT FROM 'approved'
    OR public.record_booking_dispute_refund_outcome(dispute_record, other_admin, pending_version, 'approve',
      NULL, NULL, NULL, NULL, NULL) IS DISTINCT FROM 'conflict'
    OR public.record_dispute_refund_review(dispute_record, admin_user, approval_version, 'decline', NULL, 'Too late')
      IS DISTINCT FROM 'conflict'
    OR NOT EXISTS (SELECT 1 FROM public.booking_disputes WHERE id = dispute_record AND refund_status = 'approved'
      AND refund_confirmed_at IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.booking_dispute_refund_outcomes WHERE dispute_id = dispute_record
      AND amount = 325.25 AND approved_by = admin_user AND approval_case_version = pending_version
      AND confirmed_at IS NULL AND proof_reference IS NULL) THEN
    RAISE EXCEPTION 'Approval was missing, repeatable by a different actor, or produced financial proof';
  END IF;
  BEGIN
    PERFORM public.review_booking_dispute(dispute_record, admin_user, approval_version, 'close', 'Wait for confirmation');
    RAISE EXCEPTION 'An approved case could close before payment confirmation';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM <> 'Address the refund referral before closing this dispute.' THEN RAISE; END IF;
  END;
  checks := checks + 1;

  UPDATE public.booking_payments SET amount_mismatch = true WHERE id = payment_record;
  IF public.record_booking_dispute_refund_outcome(dispute_record, admin_user, approval_version, 'confirm',
      325.25, 'RXTEST0001', 'BCPAY00001', '5678', clock_timestamp()) IS DISTINCT FROM 'payment_review_required' THEN
    RAISE EXCEPTION 'A changed source payment bypassed reconciliation';
  END IF;
  UPDATE public.booking_payments
  SET amount_mismatch = (saved_payment->>'amount_mismatch')::boolean, updated_at = clock_timestamp()
  WHERE id = payment_record;
  -- Preserve the post-test input including the payment trigger's revision stamp.
  SELECT to_jsonb(payment) INTO saved_payment FROM public.booking_payments AS payment WHERE id = payment_record;
  proof_time := date_trunc('minute', clock_timestamp());
  IF public.record_booking_dispute_refund_outcome(dispute_record, admin_user, approval_version, 'confirm',
      325.24, 'RXTEST0001', 'BCPAY00001', '5678', proof_time) IS DISTINCT FROM 'amount_mismatch'
    OR public.record_booking_dispute_refund_outcome(dispute_record, admin_user, approval_version, 'confirm',
      325.25, 'RXTEST0001', 'BCPAY00002', '5678', proof_time) IS DISTINCT FROM 'proof_mismatch'
    OR public.record_booking_dispute_refund_outcome(dispute_record, admin_user, approval_version, 'confirm',
      325.25, 'RXTEST0001', 'BCPAY00001', '0000', proof_time) IS DISTINCT FROM 'proof_mismatch'
    OR public.record_booking_dispute_refund_outcome(dispute_record, admin_user, approval_version, 'confirm',
      325.25, 'BCPAY00001', 'BCPAY00001', '5678', proof_time) IS DISTINCT FROM 'proof_mismatch'
    OR public.record_booking_dispute_refund_outcome(dispute_record, admin_user, approval_version, 'confirm',
      325.25, 'RXTEST0001', 'BCPAY00001', '5678', proof_time - interval '1 day') IS DISTINCT FROM 'proof_mismatch'
    OR public.record_booking_dispute_refund_outcome(dispute_record, admin_user, approval_version, 'confirm',
      325.25, 'RXTEST0001', 'BCPAY00001', '5678', clock_timestamp() + interval '1 hour') IS DISTINCT FROM 'proof_mismatch'
    OR public.record_booking_dispute_refund_outcome(dispute_record, admin_user, approval_version, 'confirm',
      325.25, 'BCPAY00002', 'BCPAY00001', '5678', proof_time) IS DISTINCT FROM 'reference_in_use' THEN
    RAISE EXCEPTION 'Mismatched amount, receipt, date, destination or another payment reference was accepted';
  END IF;
  checks := checks + 1;

  BEGIN
    PERFORM public.record_booking_dispute_refund_outcome(dispute_record, admin_user, approval_version, 'confirm',
      'NaN'::numeric, 'RXTEST0001', 'BCPAY00001', '5678', proof_time);
    RAISE EXCEPTION 'NaN proof amount was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF public.record_booking_dispute_refund_outcome(dispute_record, admin_user, approval_version, 'confirm',
      325.25, ' rxtest0001 ', 'bcpay00001', '5678', proof_time) IS DISTINCT FROM 'processed'
    OR public.record_booking_dispute_refund_outcome(dispute_record, admin_user, approval_version, 'confirm',
      325.25, 'RXTEST0001', 'BCPAY00001', '5678', proof_time) IS DISTINCT FROM 'processed'
    OR public.record_booking_dispute_refund_outcome(dispute_record, other_admin, approval_version, 'confirm',
      325.25, 'RXTEST0001', 'BCPAY00001', '5678', proof_time) IS DISTINCT FROM 'conflict'
    OR public.record_booking_dispute_refund_outcome(dispute_record, admin_user, approval_version, 'confirm',
      325.25, 'RXTEST0002', 'BCPAY00001', '5678', proof_time) IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'First confirmation and exact retry did not match their contract';
  END IF;
  SELECT updated_at INTO processed_version FROM public.booking_disputes WHERE id = dispute_record;
  IF processed_version <= approval_version
    OR NOT EXISTS (SELECT 1 FROM public.booking_disputes WHERE id = dispute_record AND refund_status = 'processed'
      AND refund_confirmed_at = proof_time AND status = 'investigating')
    OR NOT EXISTS (SELECT 1 FROM public.booking_dispute_refund_outcomes WHERE dispute_id = dispute_record
      AND confirmed_at = proof_time AND confirmed_by = admin_user AND proof_reference = 'RXTEST0001'
      AND confirmation_case_version = approval_version AND booking_payment_id = payment_record) THEN
    RAISE EXCEPTION 'Processed dispute and evidence did not advance atomically';
  END IF;
  checks := checks + 1;

  SELECT updated_at INTO pending_version FROM public.booking_disputes WHERE id = dispute_ids[2];
  IF public.record_booking_dispute_refund_outcome(dispute_ids[2], admin_user, pending_version, 'approve',
      NULL, NULL, NULL, NULL, NULL) IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'Second referral could not be approved'; END IF;
  SELECT updated_at INTO pending_version FROM public.booking_disputes WHERE id = dispute_ids[2];
  IF public.record_booking_dispute_refund_outcome(dispute_ids[2], admin_user, pending_version, 'confirm',
      325.25, ' rxtest0001 ', 'BCPAY00002', '5678', clock_timestamp()) IS DISTINCT FROM 'reference_in_use'
    OR EXISTS (SELECT 1 FROM public.booking_dispute_refund_outcomes WHERE dispute_id = dispute_ids[2] AND proof_reference IS NOT NULL) THEN
    RAISE EXCEPTION 'Another case reused normalized proof for a different booking';
  END IF;
  checks := checks + 1;

  IF saved_payment IS DISTINCT FROM (SELECT to_jsonb(payment) FROM public.booking_payments AS payment WHERE id = payment_record)
    OR saved_booking IS DISTINCT FROM (SELECT to_jsonb(booking) FROM public.bookings AS booking WHERE id = booking_record)
    OR saved_wallet IS DISTINCT FROM (SELECT wallet_balance FROM public.service_providers WHERE id = provider_record)
    OR saved_credits IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(credit) ORDER BY credit.id)
      FROM public.provider_wallet_ledger AS credit WHERE provider_id = provider_record) THEN
    RAISE EXCEPTION 'Recording evidence altered original collection, booking, wallet or ledger';
  END IF;
  IF (SELECT count(*) FROM public.audit_log WHERE entity_id = dispute_record AND entity_type = 'booking_dispute'
        AND action IN ('booking_dispute_refund_approved', 'booking_dispute_refund_processed')) <> 2
    OR (SELECT count(*) FROM public.notifications WHERE booking_id = booking_record AND metadata->>'refund_review'
        IN ('approved', 'processed')) <> 4
    OR EXISTS (SELECT 1 FROM public.notifications WHERE booking_id = booking_record AND metadata->>'refund_review'
      IN ('approved', 'processed') AND (message LIKE '%RXTEST0001%' OR metadata::text LIKE '%RXTEST0001%')) THEN
    RAISE EXCEPTION 'Repeated action duplicated signals or leaked proof in a notice';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.list_admin_audit_events(admin_user, 'disputes', 'booking_dispute_refund_processed',
      dispute_record) AS event WHERE event.previous_status = 'approved' AND event.new_status = 'processed'
      AND event.amount = 325.25 AND event.currency = 'KES') THEN
    RAISE EXCEPTION 'Admin audit projection omitted the confirmed refund outcome';
  END IF;
  checks := checks + 1;

  IF NOT public.review_booking_dispute(dispute_record, admin_user, processed_version, 'close', 'Refund confirmation recorded')
    OR (SELECT status FROM public.bookings WHERE id = booking_record) IS DISTINCT FROM 'disputed' THEN
    RAISE EXCEPTION 'Recorded refund blocked case closure or restored a refunded booking';
  END IF;
  UPDATE public.user_roles SET is_active = false WHERE role = 'admin' AND user_id = admin_user;
  BEGIN
    PERFORM public.record_booking_dispute_refund_outcome(dispute_record, admin_user, approval_version, 'confirm',
      325.25, 'RXTEST0001', 'BCPAY00001', '5678', proof_time);
    RAISE EXCEPTION 'A revoked admin could replay a confirmation';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  checks := checks + 1;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', customer_user::text, true);
  IF NOT EXISTS (SELECT 1 FROM public.booking_disputes WHERE id = dispute_record AND refund_confirmed_at = proof_time) THEN
    RAISE EXCEPTION 'Customer cannot read their own confirmation timestamp';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', other_admin::text, true);
  IF EXISTS (SELECT 1 FROM public.booking_disputes WHERE id = dispute_record) THEN
    RAISE EXCEPTION 'A nonparticipant could read the booking refund confirmation timestamp';
  END IF;
  RESET ROLE;
  checks := checks + 1;

  -- Confirmation is five columns or none of them. The function always writes
  -- the whole set, so only the table itself says what a half-written row
  -- means. This runs as the owner because no granted role may write here.
  BEGIN
    INSERT INTO public.booking_dispute_refund_outcomes
      (dispute_id, booking_payment_id, amount, approved_by, approved_at, approval_case_version,
       original_receipt, destination_last_four, confirmed_by)
    VALUES (old_referral, payment_record, 10, admin_user, clock_timestamp(), clock_timestamp(),
      'BCPAY00001', '5678', admin_user);
    RAISE EXCEPTION 'A confirmation stored an actor without its evidence';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  checks := checks + 1;

  -- The catalog check at the top says the two actor references exist. This
  -- says what they do. A refund that moved money has to keep naming the admin
  -- who approved it, so that account cannot be deleted out from under the
  -- record by either route: profiles directly, or auth.users, which cascades
  -- into profiles and so meets the same restriction one step later. The
  -- constraint name is checked because several other references to profiles
  -- also restrict, and any of them would otherwise make this pass for the
  -- wrong reason.
  BEGIN
    DELETE FROM public.profiles WHERE id = admin_user;
    RAISE EXCEPTION 'The approver of a recorded refund could be deleted';
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS blocking_constraint = CONSTRAINT_NAME;
    IF blocking_constraint IS DISTINCT FROM 'booking_dispute_refund_outcomes_approved_by_fkey' THEN
      RAISE EXCEPTION 'Approver deletion was held by % rather than the refund actor reference',
        blocking_constraint;
    END IF;
  END;
  BEGIN
    DELETE FROM auth.users WHERE id = admin_user;
    RAISE EXCEPTION 'Deleting the auth account erased a recorded refund approver';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  -- And it holds that account, not every account. Someone who never approved
  -- a refund still deletes, or the reference would quietly become a freeze on
  -- the whole profiles table.
  INSERT INTO auth.users (id, email)
  VALUES (unrelated_user, 'test-confirm-refund-unrelated@example.invalid');
  INSERT INTO public.profiles (id, email)
  VALUES (unrelated_user, 'test-confirm-refund-unrelated@example.invalid');
  DELETE FROM auth.users WHERE id = unrelated_user;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = unrelated_user) THEN
    RAISE EXCEPTION 'An account with no refund history survived its own deletion';
  END IF;
  checks := checks + 1;

  RAISE EXCEPTION 'BOOKING_DISPUTE_REFUND_OUTCOME_RESULT pass=% fail=0', checks;
END
$test$;
