DO $$
DECLARE
  admin_user uuid := gen_random_uuid();
  provider_user uuid := gen_random_uuid();
  second_user uuid := gen_random_uuid();
  provider_record uuid;
  second_provider uuid;
  paid_payout uuid;
  returned_payout uuid;
  separate_payout uuid;
  erased_payout uuid;
  broken_payout uuid;
  booking_record uuid;
  booking_payment uuid;
  payout_version timestamptz;
  stale_version timestamptz;
  saved_paid public.provider_payouts%ROWTYPE;
  verdict text;
  pass integer := 0;
BEGIN
  IF has_function_privilege('anon', 'public.review_provider_payout(uuid,uuid,timestamptz,text,text,text,numeric,text,boolean)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.review_provider_payout(uuid,uuid,timestamptz,text,text,text,numeric,text,boolean)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.review_provider_payout(uuid,uuid,timestamptz,text,text,text,numeric,text,boolean)', 'EXECUTE')
    OR has_table_privilege('authenticated', 'public.provider_payout_review_evidence', 'SELECT')
    OR has_table_privilege('service_role', 'public.provider_payout_review_evidence', 'INSERT') THEN
    RAISE EXCEPTION 'Payout review grants bypass the operator check or expose protected evidence';
  END IF;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES (admin_user, 'payout-review-admin@test.invalid'),
    (provider_user, 'payout-review-provider@test.invalid'), (second_user, 'payout-review-second@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES (admin_user, 'payout-review-admin@test.invalid'),
    (provider_user, 'payout-review-provider@test.invalid'), (second_user, 'payout-review-second@test.invalid');
  PERFORM public.grant_admin_role(admin_user, 'Payout review fixture');
  INSERT INTO public.service_providers (user_id, business_name, is_active, is_verified, wallet_balance, total_earnings)
  VALUES (provider_user, 'Provider payout review test', true, true, 1200, 1200) RETURNING id INTO provider_record;
  INSERT INTO public.service_providers (user_id, business_name, is_active, is_verified, wallet_balance, total_earnings)
  VALUES (second_user, 'Second provider payout review test', true, true, 1200, 1200) RETURNING id INTO second_provider;

  SET LOCAL ROLE service_role;
  paid_payout := (public.request_provider_payout(provider_record, 450, 'mpesa', '254700004321', 'PO-PAYOUTTEST1')->>'payout_id')::uuid;
  SELECT updated_at INTO STRICT payout_version FROM public.provider_payouts WHERE id = paid_payout;

  BEGIN
    PERFORM public.review_provider_payout(paid_payout, provider_user, payout_version, 'add_note', 'Provider attempted a review');
    RAISE EXCEPTION 'Non-operator could review a payout';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.review_provider_payout(paid_payout, admin_user, payout_version, 'add_note', 'Contains contact 0700 004 321');
    RAISE EXCEPTION 'Contact number accepted in review notes';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.review_provider_payout(paid_payout, admin_user, payout_version, 'record_paid',
      'Operator did not attest', 'QA23P0Y001', 450, '4321');
    RAISE EXCEPTION 'Payout was recorded without evidence confirmation';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.review_provider_payout(paid_payout, admin_user, payout_version, 'record_no_transfer',
      'Operator used a phone number as evidence', 'R-0700-004-321', 450, '4321', true);
    RAISE EXCEPTION 'Phone-shaped evidence was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  pass := pass + 1;

  IF public.review_provider_payout(paid_payout, admin_user, payout_version, 'record_paid',
    'Compared statement amount and recipient', 'QA23P0Y001', 449.99, '4321', true) IS DISTINCT FROM 'evidence_mismatch'
    OR public.review_provider_payout(paid_payout, admin_user, payout_version, 'record_no_transfer',
      'Confirmed with the provider statement', 'SUPPORT-C101', 450, '0123', true) IS DISTINCT FROM 'evidence_mismatch' THEN
    RAISE EXCEPTION 'Payout review accepted an amount or recipient mismatch';
  END IF;
  pass := pass + 1;

  stale_version := payout_version;
  IF public.review_provider_payout(paid_payout, admin_user, payout_version, 'flag_for_review', 'Check the provider statement')
    IS DISTINCT FROM 'flag_for_review' THEN RAISE EXCEPTION 'Could not flag payout'; END IF;
  SELECT updated_at INTO STRICT payout_version FROM public.provider_payouts WHERE id = paid_payout AND review_required;
  IF payout_version <= stale_version OR public.review_provider_payout(paid_payout, admin_user, stale_version,
    'clear_flag', 'The operator refreshed another tab') IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Optimistic version was not advanced or a stale change was accepted';
  END IF;
  IF public.review_provider_payout(paid_payout, admin_user, payout_version, 'clear_flag', 'Follow-up is complete')
    IS DISTINCT FROM 'clear_flag' THEN RAISE EXCEPTION 'Could not clear manual payout flag'; END IF;
  SELECT updated_at INTO STRICT payout_version FROM public.provider_payouts WHERE id = paid_payout AND NOT review_required;
  pass := pass + 1;

  verdict := public.review_provider_payout(paid_payout, admin_user, payout_version, 'record_paid',
    'Matched a settled outward transfer in the business statement', ' qa23p0y001 ', 450, '4321', true);
  SELECT * INTO STRICT saved_paid FROM public.provider_payouts WHERE id = paid_payout;
  IF verdict IS DISTINCT FROM 'record_paid' OR saved_paid.status <> 'completed' OR saved_paid.mpesa_receipt_number <> 'QA23P0Y001'
    OR saved_paid.reviewed_at IS NULL OR saved_paid.processed_at IS NULL OR saved_paid.approved_by IS NOT NULL
    OR (SELECT wallet_balance FROM public.service_providers WHERE id = provider_record) <> 750
    OR (SELECT total_earnings FROM public.service_providers WHERE id = provider_record) <> 1200
    OR (SELECT count(*) FROM public.provider_wallet_ledger WHERE payout_id = paid_payout) <> 1 THEN
    RAISE EXCEPTION 'Paid payout changed balances or failed to record verified evidence: %', verdict;
  END IF;
  pass := pass + 1;

  IF NOT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'provider_payout' AND entity_id = paid_payout
    AND action = 'provider_payout_review_record_paid' AND user_id = admin_user AND details->>'evidence_reference' = 'QA23P0Y001'
    AND details->>'previous_status' = 'pending' AND details->>'outcome' = 'record_paid' AND NOT details ? 'destination')
    OR (SELECT count(*) FROM public.notifications WHERE user_id = provider_user AND metadata->>'payout_id' = paid_payout::text
      AND action_url = '/dashboard/provider/earnings?type=payout#activity' AND in_app AND NOT email AND NOT sms) <> 1 THEN
    RAISE EXCEPTION 'Missing safe provider notice or audit event';
  END IF;
  pass := pass + 1;

  IF public.review_provider_payout(paid_payout, admin_user, saved_paid.updated_at, 'record_no_transfer',
    'Closed requests cannot be reversed here', 'SUPPORT-C102', 450, '4321', true) IS DISTINCT FROM 'payout_review_required'
    OR public.review_provider_payout(paid_payout, admin_user, payout_version, 'record_paid',
      'Previously submitted evidence retried', 'QA23P0Y001', 450, '4321', true) IS DISTINCT FROM 'conflict'
    OR public.review_provider_payout(paid_payout, admin_user, saved_paid.updated_at, 'add_note', 'Reviewed a subsequent question')
      IS DISTINCT FROM 'add_note' THEN RAISE EXCEPTION 'Terminal payout allowed a money change or blocked a follow-up note'; END IF;
  pass := pass + 1;

  separate_payout := (public.request_provider_payout(second_provider, 450, 'mpesa', '+254701004321', 'PO-PAYOUTTEST2')->>'payout_id')::uuid;
  SELECT updated_at INTO STRICT payout_version FROM public.provider_payouts WHERE id = separate_payout;
  IF public.review_provider_payout(separate_payout, admin_user, payout_version, 'record_paid',
    'Duplicate receipt fixture', 'qa23p0y001', 450, '4321', true) IS DISTINCT FROM 'receipt_in_use' THEN
    RAISE EXCEPTION 'One M-Pesa receipt closed more than one provider payout';
  END IF;

  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status,
    agreed_price, estimated_duration_minutes, pricing_snapshot, currency)
  SELECT admin_user, provider_record, id, service_type_id, 'standard', 'submitted', 1000, 60, '{"total":1000}', 'KES'
  FROM public.services WHERE slug = 'standard-house-cleaning' RETURNING id INTO booking_record;
  INSERT INTO public.booking_payments (booking_id, payer_id, provider_id, amount, platform_fee, provider_amount, status,
    payment_method, idempotency_key, mpesa_checkout_request_id, mpesa_receipt_number)
  VALUES (booking_record, admin_user, provider_record, 1000, 100, 900, 'failed', 'mpesa', 'payout-cross-receipt',
    'payout-cross-receipt', 'QA23P0Y002') RETURNING id INTO booking_payment;
  IF public.review_provider_payout(separate_payout, admin_user, payout_version, 'record_paid',
    'Incoming receipt fixture', 'QA23P0Y002', 450, '4321', true) IS DISTINCT FROM 'receipt_in_use' THEN
    RAISE EXCEPTION 'Incoming receipt was accepted as an outgoing transfer';
  END IF;
  BEGIN
    UPDATE public.booking_payments SET mpesa_receipt_number = ' qa23p0y001 ' WHERE id = booking_payment;
    RAISE EXCEPTION 'Outgoing payout receipt was accepted as an incoming charge';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  pass := pass + 1;

  UPDATE public.provider_payouts SET status = 'processing', mpesa_originator_id = 'unresolved-b2c-reference' WHERE id = separate_payout;
  SELECT updated_at INTO STRICT payout_version FROM public.provider_payouts WHERE id = separate_payout;
  IF public.review_provider_payout(separate_payout, admin_user, payout_version, 'record_no_transfer',
    'Do not reverse an independently recorded gateway reference', 'SUPPORT-C103', 450, '4321', true)
    IS DISTINCT FROM 'payout_review_required' THEN RAISE EXCEPTION 'Unresolved gateway operation was reversed'; END IF;
  UPDATE public.provider_payouts SET mpesa_originator_id = NULL, mpesa_receipt_number = 'QA23P0Y003' WHERE id = separate_payout;
  SELECT updated_at INTO STRICT payout_version FROM public.provider_payouts WHERE id = separate_payout;
  IF public.review_provider_payout(separate_payout, admin_user, payout_version, 'record_no_transfer',
    'Do not reverse a recorded transfer', 'SUPPORT-C103', 450, '4321', true)
    IS DISTINCT FROM 'payout_review_required' THEN RAISE EXCEPTION 'A recorded outward receipt was reversed'; END IF;
  pass := pass + 1;

  returned_payout := (public.request_provider_payout(provider_record, 300, 'mpesa', '0700004321', 'PO-PAYOUTTEST3')->>'payout_id')::uuid;
  SELECT updated_at INTO STRICT payout_version FROM public.provider_payouts WHERE id = returned_payout;
  verdict := public.review_provider_payout(returned_payout, admin_user, payout_version, 'record_no_transfer',
    'M-Pesa provided definitive evidence that the identified transfer was never made', 'support-c104', 300, '4321', true);
  IF verdict IS DISTINCT FROM 'record_no_transfer' OR (SELECT wallet_balance FROM public.service_providers WHERE id = provider_record) <> 750
    OR (SELECT total_earnings FROM public.service_providers WHERE id = provider_record) <> 1200
    OR (SELECT count(*) FROM public.provider_wallet_ledger WHERE payout_id = returned_payout AND entry_type = 'reversal_payout'
      AND provider_id = provider_record AND amount = 300 AND balance_after = 750) <> 1
    OR NOT EXISTS (SELECT 1 FROM public.provider_payouts WHERE id = returned_payout AND status = 'failed' AND reviewed_at IS NOT NULL)
    OR public.review_provider_payout(returned_payout, admin_user, payout_version, 'record_no_transfer',
      'Provider outcome retried', 'SUPPORT-C104', 300, '4321', true) IS DISTINCT FROM 'conflict' THEN
    RAISE EXCEPTION 'Definitive failure did not return funds exactly once: %', verdict;
  END IF;
  pass := pass + 1;

  INSERT INTO public.provider_payouts (provider_id, amount, payout_method, mpesa_phone, status)
  VALUES (provider_record, 275, 'mpesa', '254700004321', 'pending') RETURNING id, updated_at INTO broken_payout, payout_version;
  IF public.review_provider_payout(broken_payout, admin_user, payout_version, 'record_no_transfer',
    'A historical payout has no matching debit', 'SUPPORT-C105', 275, '4321', true) IS DISTINCT FROM 'payout_review_required' THEN
    RAISE EXCEPTION 'A missing original debit was accepted';
  END IF;
  pass := pass + 1;
  DELETE FROM public.provider_payouts WHERE id = broken_payout;

  erased_payout := (public.request_provider_payout(provider_record, 200, 'mpesa', '254700004321', 'PO-PAYOUTTEST4')->>'payout_id')::uuid;
  RESET ROLE;
  PERFORM public.erase_account(provider_user, 'Exercise retained payout records');
  SET LOCAL ROLE service_role;
  SELECT updated_at INTO STRICT payout_version FROM public.provider_payouts WHERE id = erased_payout;
  IF public.review_provider_payout(erased_payout, admin_user, payout_version, 'record_no_transfer',
    'Wallet is inaccessible after erasure', 'SUPPORT-C106', 200, '4321', true) IS DISTINCT FROM 'payout_review_required'
    OR public.review_provider_payout(erased_payout, admin_user, payout_version, 'record_paid',
      'Matched a prior disbursement on the retained statement', 'QA23P0Y004', 200, '4321', true) IS DISTINCT FROM 'record_paid'
    OR EXISTS (SELECT 1 FROM public.notifications WHERE user_id = provider_user AND metadata->>'event' = 'provider_payout_reviewed') THEN
    RAISE EXCEPTION 'Review returned funds to an erased wallet or recreated erased notifications';
  END IF;
  pass := pass + 1;

  RESET ROLE;
  RAISE EXCEPTION 'ADMIN_PROVIDER_PAYOUT_REVIEW_RESULT pass=% fail=0', pass;
END
$$;
