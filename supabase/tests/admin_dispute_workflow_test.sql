DO $$
<<admin_dispute_workflow_test>>
DECLARE
  customer_id uuid := gen_random_uuid();
  provider_user_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  provider_id uuid;
  service_id uuid;
  service_type_id uuid;
  booking_id uuid;
  dispute_id uuid;
  payment_id uuid;
  initial_version timestamptz;
  current_version timestamptz;
  outcome record;
  cases integer := 0;
  original_wallet numeric;
  original_payments jsonb;
  case_details record;
BEGIN
  IF has_function_privilege('anon', 'public.review_booking_dispute(uuid,uuid,timestamptz,text,text)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.review_booking_dispute(uuid,uuid,timestamptz,text,text)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.review_booking_dispute(uuid,uuid,timestamptz,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Incorrect admin dispute RPC privileges';
  END IF;
  IF has_column_privilege('anon', 'public.booking_disputes', 'resolution', 'SELECT')
    OR has_column_privilege('authenticated', 'public.booking_disputes', 'resolved_by', 'SELECT')
    OR has_column_privilege('authenticated', 'public.booking_disputes', 'booking_status_before_dispute', 'SELECT')
    OR NOT has_column_privilege('authenticated', 'public.booking_disputes', 'resolution', 'SELECT')
    OR NOT has_column_privilege('service_role', 'public.booking_disputes', 'resolved_by', 'SELECT') THEN
    RAISE EXCEPTION 'Incorrect participant dispute visibility';
  END IF;

  INSERT INTO auth.users (id, email) VALUES
    (customer_id, 'dispute-wf-customer@test.invalid'), (provider_user_id, 'dispute-wf-provider@test.invalid'),
    (admin_id, 'dispute-wf-admin@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (customer_id, 'dispute-wf-customer@test.invalid'), (provider_user_id, 'dispute-wf-provider@test.invalid'),
    (admin_id, 'dispute-wf-admin@test.invalid');
  PERFORM public.grant_admin_role(admin_id, 'Admin dispute workflow test');
  INSERT INTO public.service_providers (user_id, business_name, is_active, is_verified)
  VALUES (provider_user_id, 'Dispute Workflow Provider', true, true) RETURNING id INTO provider_id;
  SELECT service.id, service.service_type_id INTO STRICT service_id, service_type_id
  FROM public.services AS service WHERE slug = 'standard-house-cleaning';

  SET LOCAL ROLE service_role;
  FOR case_details IN SELECT * FROM (VALUES
    ('completed', NULL, 'resolve', 'completed'),
    ('customer_confirmed', NULL, 'close', 'customer_confirmed'),
    ('payment_pending', NULL, 'close', 'payment_pending'),
    ('payment_pending', 'pending', 'resolve', 'disputed'),
    ('payment_failed', 'failed', 'resolve', 'payment_failed'),
    ('resolved', 'completed', 'close', 'resolved'),
    (NULL, NULL, 'resolve', 'disputed')
  ) cases(previous_state, payment_state, terminal_action, final_booking_state)
  LOOP
    INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type,
      status, agreed_price, estimated_duration_minutes, pricing_snapshot, currency)
    VALUES (customer_id, provider_id, service_id, service_type_id, 'standard', 'submitted', 1000, 60,
      '{"total":1000}', 'KES') RETURNING id INTO booking_id;
    UPDATE public.bookings SET status = 'confirmed' WHERE id = booking_id;
    UPDATE public.bookings SET status = 'in_progress' WHERE id = booking_id;
    UPDATE public.bookings SET actual_start = now() - interval '2 hours' WHERE id = booking_id;
    UPDATE public.bookings SET status = 'completed' WHERE id = booking_id;
    IF case_details.previous_state NOT IN ('completed') THEN
      UPDATE public.bookings SET status = 'customer_confirmed' WHERE id = booking_id;
    END IF;
    IF case_details.previous_state IN ('payment_pending', 'payment_failed', 'resolved') THEN
      UPDATE public.bookings SET status = 'payment_pending' WHERE id = booking_id;
    END IF;
    IF case_details.payment_state IS NOT NULL THEN
      INSERT INTO public.booking_payments (booking_id, payer_id, provider_id, amount, platform_fee, provider_amount,
        status, payment_method, idempotency_key)
      VALUES (booking_id, customer_id, provider_id, 1000, 100, 900,
        CASE WHEN case_details.payment_state = 'failed' THEN 'failed'::public.payment_transaction_status ELSE 'pending' END,
        'mpesa', 'dispute-wf-' || booking_id::text) RETURNING id INTO payment_id;
      IF case_details.payment_state = 'completed' THEN
        PERFORM public.settle_booking_payment(payment_id, NULL, 0, 'Synthetic settlement', 1000);
      ELSIF case_details.payment_state = 'failed' THEN
        UPDATE public.bookings SET status = 'payment_failed' WHERE id = booking_id;
      END IF;
    END IF;
    IF (SELECT status::text FROM public.bookings WHERE id = booking_id)
      IS DISTINCT FROM COALESCE(case_details.previous_state, 'completed') THEN
      RAISE EXCEPTION 'Test setup did not reach previous booking state %', case_details.previous_state;
    END IF;

    SELECT wallet_balance INTO original_wallet FROM public.service_providers AS p WHERE p.id = provider_id;
    SELECT jsonb_agg(to_jsonb(payment) ORDER BY payment.id) INTO original_payments
    FROM public.booking_payments AS payment WHERE payment.booking_id = admin_dispute_workflow_test.booking_id;
    INSERT INTO public.booking_disputes (booking_id, reported_by, reported_by_role, dispute_type, description, booking_status_before_dispute)
    VALUES (booking_id, customer_id, 'customer', 'quality', 'The work was described in this private fixture.',
      case_details.previous_state::public.booking_status) RETURNING id, updated_at INTO dispute_id, initial_version;
    UPDATE public.bookings SET status = 'disputed' WHERE id = booking_id;

    IF cases = 0 THEN
      BEGIN
        PERFORM public.review_booking_dispute(dispute_id, customer_id, initial_version, 'investigate');
        RAISE EXCEPTION 'Non-admin was allowed to review';
      EXCEPTION WHEN insufficient_privilege THEN NULL;
      END;
      IF public.review_booking_dispute(dispute_id, admin_id, initial_version, 'resolve', 'Decision before review') THEN
        RAISE EXCEPTION 'Open dispute bypassed investigation';
      END IF;
      BEGIN
        UPDATE public.bookings SET status = 'completed' WHERE id = booking_id;
        RAISE EXCEPTION 'Unscoped restoration was allowed';
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE 'Illegal transition:%' AND SQLERRM NOT LIKE 'Invalid transition%' THEN RAISE; END IF;
      END;
    END IF;

    IF NOT public.review_booking_dispute(dispute_id, admin_id, initial_version, 'investigate') THEN
      RAISE EXCEPTION 'Could not investigate case %', cases;
    END IF;
    SELECT updated_at INTO current_version FROM public.booking_disputes WHERE id = dispute_id;
    IF current_version <= initial_version OR
      public.review_booking_dispute(dispute_id, admin_id, initial_version, case_details.terminal_action, 'Stale version') THEN
      RAISE EXCEPTION 'Old decision version accepted for case %', cases;
    END IF;
    BEGIN
      PERFORM public.review_booking_dispute(dispute_id, admin_id, current_version, case_details.terminal_action, E'\t\n');
      RAISE EXCEPTION 'Blank resolution was accepted';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'Provide a resolution between 1 and 1000 characters.' THEN RAISE; END IF;
    END;
    IF NOT public.review_booking_dispute(dispute_id, admin_id, current_version, case_details.terminal_action, '  The review is complete.  ') THEN
      RAISE EXCEPTION 'Could not finish case %', cases;
    END IF;

    SELECT status, resolution, resolved_by, resolved_at, refund_status, refund_amount INTO outcome
    FROM public.booking_disputes WHERE id = dispute_id;
    IF outcome.status IS DISTINCT FROM (CASE WHEN case_details.terminal_action = 'resolve' THEN 'resolved' ELSE 'closed' END)
      OR outcome.resolution IS DISTINCT FROM 'The review is complete.' OR outcome.resolved_by IS DISTINCT FROM admin_id
      OR outcome.resolved_at IS NULL OR outcome.refund_status IS NOT NULL OR outcome.refund_amount IS NOT NULL THEN
      RAISE EXCEPTION 'Dispute decision was not recorded correctly for case %', cases;
    END IF;
    IF (SELECT status::text FROM public.bookings WHERE id = booking_id) IS DISTINCT FROM case_details.final_booking_state THEN
      RAISE EXCEPTION 'Unintended booking state after case %, expected %', cases, case_details.final_booking_state;
    END IF;
    IF (SELECT wallet_balance FROM public.service_providers AS p WHERE p.id = provider_id) IS DISTINCT FROM original_wallet
      OR (SELECT jsonb_agg(to_jsonb(payment) ORDER BY payment.id) FROM public.booking_payments AS payment
          WHERE payment.booking_id = admin_dispute_workflow_test.booking_id) IS DISTINCT FROM original_payments THEN
      RAISE EXCEPTION 'A review changed money data for case %', cases;
    END IF;
    IF (SELECT count(*) FROM public.audit_log WHERE entity_id = dispute_id AND entity_type = 'booking_dispute'
      AND user_id = admin_id AND NOT (details ? 'resolution')) <> 2
      OR NOT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_id = dispute_id AND entity_type = 'booking_dispute'
        AND action = 'booking_dispute_' || outcome.status
        AND (details->>'booking_follow_up_required')::boolean = (case_details.final_booking_state = 'disputed'))
      OR (SELECT count(*) FROM public.notifications AS notice WHERE notice.booking_id = admin_dispute_workflow_test.booking_id
        AND notice.metadata->>'event' = 'booking_dispute_status_updated'
        AND ((notice.user_id = customer_id AND notice.action_url = '/dashboard/bookings/' || admin_dispute_workflow_test.booking_id::text || '/dispute')
          OR (notice.user_id = provider_user_id AND notice.action_url = '/dashboard/provider/jobs/' || admin_dispute_workflow_test.booking_id::text))) <> 4 THEN
      RAISE EXCEPTION 'Missing or overbroad audit/notifications for case %', cases;
    END IF;
    cases := cases + 1;
  END LOOP;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', customer_id::text, true);
  IF NOT EXISTS (SELECT 1 FROM public.booking_disputes WHERE id = dispute_id AND resolution = 'The review is complete.') THEN
    RAISE EXCEPTION 'Customer cannot read the outcome on their own booking';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', admin_id::text, true);
  IF EXISTS (SELECT 1 FROM public.booking_disputes WHERE id = dispute_id) THEN
    RAISE EXCEPTION 'Nonparticipant can read the dispute through its participant policy';
  END IF;
  RESET ROLE;
  RAISE EXCEPTION 'ADMIN_DISPUTE_WORKFLOW_RESULT pass=% fail=0', cases;
END
$$;
