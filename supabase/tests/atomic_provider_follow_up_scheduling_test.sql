
DO $test$
DECLARE
  owner_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  target_provider uuid;
  catalog_service uuid;
  catalog_type uuid;
  visit_booking uuid;
  booked_blocker uuid;
  commitment_blocker uuid;
  original_commitment uuid;
  replacement_commitment uuid;
  old_version timestamptz;
  base_time timestamptz := date_trunc('hour', now() + interval '2 days');
  visit_time timestamptz := base_time + interval '1 day';
  next_visit timestamptz := base_time + interval '4 days';
  outcome_row record;
  action_outcome text;
  status_history_count integer;
  notice_count integer;
  pass integer := 0;
  privileged_function text;
BEGIN
  FOREACH privileged_function IN ARRAY ARRAY[
    'public.schedule_provider_booking_visit(uuid,uuid,timestamptz,timestamptz,timestamptz)',
    'public.complete_commitment(uuid)',
    'public.release_commitment(uuid,text)'
  ] LOOP
    IF has_function_privilege('anon', privileged_function, 'EXECUTE')
      OR has_function_privilege('authenticated', privileged_function, 'EXECUTE')
      OR NOT has_function_privilege('service_role', privileged_function, 'EXECUTE')
    THEN RAISE EXCEPTION 'FAIL incorrect scheduling function permissions: %', privileged_function;
    END IF;
  END LOOP;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES
    (owner_id, 'follow-up-provider@test.invalid'), (customer_id, 'follow-up-customer@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES
    (owner_id, 'follow-up-provider@test.invalid'), (customer_id, 'follow-up-customer@test.invalid');

  SELECT id, service_type_id INTO STRICT catalog_service, catalog_type
    FROM public.services WHERE slug = 'standard-house-cleaning';
  INSERT INTO public.service_providers (user_id, business_name, is_active, is_verified)
    VALUES (owner_id, 'Follow-up technician', true, true) RETURNING id INTO target_provider;
  INSERT INTO public.provider_services (provider_id, service_id, capacity_scope, concurrent_units)
    VALUES (target_provider, catalog_service, 'per_service', 1);

  SET LOCAL ROLE service_role;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
      estimated_duration_minutes, booking_flow_type, status, scheduled_start)
    VALUES (customer_id, target_provider, catalog_service, catalog_type, 45,
      'standard', 'submitted', base_time) RETURNING id INTO visit_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
      estimated_duration_minutes, booking_flow_type, status)
    VALUES (customer_id, target_provider, catalog_service, catalog_type, 45,
      'standard', 'submitted') RETURNING id INTO booked_blocker;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id,
      estimated_duration_minutes, booking_flow_type, status)
    VALUES (customer_id, target_provider, catalog_service, catalog_type, 45,
      'standard', 'submitted') RETURNING id INTO commitment_blocker;

  UPDATE public.bookings b SET status = 'confirmed',
    agreed_price = 4500, pricing_snapshot = '{"total":4500,"currency":"KES"}'
    WHERE b.id IN (visit_booking, booked_blocker, commitment_blocker);
  SELECT updated_at INTO old_version FROM public.bookings WHERE id = visit_booking;

  SELECT result.outcome INTO action_outcome FROM public.schedule_provider_booking_visit(
    customer_id, visit_booking, visit_time, old_version
  ) AS result;
  IF action_outcome IS DISTINCT FROM 'not_found'
    OR EXISTS (SELECT 1 FROM public.booking_commitments WHERE booking_id = visit_booking)
  THEN RAISE EXCEPTION 'FAIL non-owner could schedule or discover an assigned booking';
  END IF;
  pass := pass + 1;

  SELECT result.outcome INTO action_outcome FROM public.schedule_provider_booking_visit(
    owner_id, visit_booking, visit_time, old_version - interval '1 microsecond'
  ) AS result;
  IF action_outcome IS DISTINCT FROM 'stale' THEN
    RAISE EXCEPTION 'FAIL a stale version was accepted';
  END IF;
  SELECT result.outcome INTO action_outcome FROM public.schedule_provider_booking_visit(
    owner_id, visit_booking, now() - interval '1 minute', old_version
  ) AS result;
  IF action_outcome IS DISTINCT FROM 'invalid_window' THEN
    RAISE EXCEPTION 'FAIL scheduling allowed a past window';
  END IF;
  SELECT result.outcome INTO action_outcome FROM public.schedule_provider_booking_visit(
    owner_id, visit_booking, visit_time, old_version, visit_time - interval '1 second'
  ) AS result;
  IF action_outcome IS DISTINCT FROM 'invalid_window' THEN
    RAISE EXCEPTION 'FAIL scheduling allowed an end before its start';
  END IF;
  pass := pass + 1;

  UPDATE public.provider_services ps SET is_active = false
    WHERE ps.provider_id = target_provider AND ps.service_id = catalog_service;
  SELECT result.outcome INTO action_outcome FROM public.schedule_provider_booking_visit(
    owner_id, visit_booking, visit_time, old_version
  ) AS result;
  IF action_outcome IS DISTINCT FROM 'unavailable'
    OR EXISTS (SELECT 1 FROM public.booking_commitments WHERE booking_id = visit_booking)
    OR EXISTS (SELECT 1 FROM public.notifications WHERE booking_id = visit_booking AND type = 'job_scheduled')
  THEN RAISE EXCEPTION 'FAIL a disabled offer produced a reservation or a receipt';
  END IF;
  UPDATE public.provider_services ps SET is_active = true
    WHERE ps.provider_id = target_provider AND ps.service_id = catalog_service;
  pass := pass + 1;

  SELECT * INTO STRICT outcome_row FROM public.schedule_provider_booking_visit(
    owner_id, visit_booking, visit_time, old_version
  );
  IF outcome_row.outcome IS DISTINCT FROM 'scheduled'
    OR outcome_row.customer_id IS DISTINCT FROM customer_id
    OR outcome_row.service_id IS DISTINCT FROM catalog_service
    OR outcome_row.provider_name IS DISTINCT FROM 'Follow-up technician'
    OR outcome_row.scheduled_start IS DISTINCT FROM visit_time
    OR outcome_row.email_enabled IS DISTINCT FROM true
    OR NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.id = outcome_row.notification_id
      AND n.booking_id = visit_booking AND n.user_id = customer_id AND n.user_role = 'customer'
      AND n.type = 'job_scheduled' AND n.title = 'Job scheduled'
      AND n.action_url = '/dashboard/bookings/' || visit_booking::text AND n.in_app AND n.email
      AND n.message LIKE 'Follow-up technician scheduled your % EAT.')
    OR NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = visit_booking
      AND b.status = 'scheduled' AND b.scheduled_start = visit_time AND b.scheduled_end IS NULL
      AND b.estimated_busy_from = visit_time AND b.estimated_busy_to = visit_time + interval '2 hours'
      AND b.agreed_price = 4500 AND b.pricing_snapshot = '{"total":4500,"currency":"KES"}')
    OR NOT EXISTS (SELECT 1 FROM public.booking_status_history h WHERE h.booking_id = visit_booking
      AND h.to_status = 'scheduled' AND h.changed_by = owner_id AND h.changed_by_role = 'provider')
  THEN RAISE EXCEPTION 'FAIL first visit did not persist the selected window, price, or actor: %', outcome_row;
  END IF;
  SELECT c.id INTO STRICT original_commitment FROM public.booking_commitments c
    WHERE c.booking_id = visit_booking AND c.status = 'active'
      AND c.committed_from = visit_time AND c.committed_to = visit_time + interval '2 hours'
      AND c.created_by = owner_id;
  pass := pass + 1;

  SELECT * INTO STRICT outcome_row FROM public.schedule_provider_booking_visit(
    owner_id, visit_booking, visit_time, old_version - interval '1 second'
  );
  IF outcome_row.outcome IS DISTINCT FROM 'already_scheduled'
    OR outcome_row.customer_id IS NOT NULL
    OR outcome_row.notification_id IS NOT NULL OR outcome_row.email_enabled
    OR (SELECT count(*) FROM public.notifications
      WHERE booking_id = visit_booking AND type = 'job_scheduled') <> 1
    OR (SELECT count(*) FROM public.booking_commitments WHERE booking_id = visit_booking) <> 1
    OR (SELECT count(*) FROM public.booking_status_history
      WHERE booking_id = visit_booking AND to_status = 'scheduled') <> 1
  THEN RAISE EXCEPTION 'FAIL exact acknowledgement retry wrote a duplicate or returned a notice recipient';
  END IF;

  BEGIN
    INSERT INTO public.booking_commitments (booking_id, provider_id, service_id, committed_from,
      committed_to, capacity_scope, concurrent_units_reserved)
    VALUES (visit_booking, target_provider, catalog_service, visit_time,
      visit_time + interval '2 hours', 'per_service', 1);
    RAISE EXCEPTION 'FAIL created another active commitment for the booking';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  pass := pass + 1;

  -- An actual scheduled booking without a historical commitment tests the trigger
  -- that counts overlapping booking rows. The other blocker tests commitments
  -- after the booking write and old reservation release have both happened.
  UPDATE public.bookings SET status = 'scheduled', scheduled_start = base_time + interval '2 days'
    WHERE id = booked_blocker;
  SELECT result.outcome INTO action_outcome FROM public.schedule_provider_booking_visit(
    owner_id, commitment_blocker, base_time + interval '3 days', old_version
  ) AS result;
  IF action_outcome IS DISTINCT FROM 'scheduled' THEN
    RAISE EXCEPTION 'FAIL capacity commitment fixture was not scheduled: %', action_outcome;
  END IF;
  UPDATE public.bookings SET status = 'in_progress', actual_start = now() - interval '1 hour'
    WHERE id IN (visit_booking, commitment_blocker);
  UPDATE public.bookings SET status = 'partially_completed', actual_end = now()
    WHERE id IN (visit_booking, commitment_blocker);
  UPDATE public.bookings SET status = 'requires_followup'
    WHERE id IN (visit_booking, commitment_blocker);
  BEGIN
    UPDATE public.bookings SET status = 'scheduled', scheduled_start = next_visit,
      estimated_busy_from = next_visit, estimated_busy_to = next_visit + interval '2 hours'
      WHERE id = visit_booking;
    RAISE EXCEPTION 'FAIL an ordinary write changed irreversible timing without a matching reservation';
  EXCEPTION WHEN integrity_constraint_violation THEN NULL;
  END;
  SELECT b.updated_at INTO old_version FROM public.bookings b WHERE b.id = visit_booking;
  SELECT count(*) INTO status_history_count FROM public.booking_status_history WHERE booking_id = visit_booking;
  SELECT count(*) INTO notice_count FROM public.notifications WHERE booking_id = visit_booking;

  SELECT result.outcome INTO action_outcome FROM public.schedule_provider_booking_visit(
    owner_id, visit_booking, base_time + interval '2 days', old_version
  ) AS result;
  IF action_outcome IS DISTINCT FROM 'capacity_unavailable' THEN
    RAISE EXCEPTION 'FAIL did not check the new window against the booking conflict: %', action_outcome;
  END IF;
  SELECT result.outcome INTO action_outcome FROM public.schedule_provider_booking_visit(
    owner_id, visit_booking, base_time + interval '3 days', old_version
  ) AS result;
  IF action_outcome IS DISTINCT FROM 'capacity_unavailable'
    OR NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = visit_booking
      AND b.status = 'requires_followup' AND b.scheduled_start = visit_time AND b.estimated_busy_from = visit_time)
    OR NOT EXISTS (SELECT 1 FROM public.booking_commitments c
      WHERE c.id = original_commitment AND c.status = 'active' AND c.committed_from = visit_time
        AND c.released_at IS NULL)
    OR (SELECT count(*) FROM public.booking_status_history WHERE booking_id = visit_booking) <> status_history_count
    OR (SELECT count(*) FROM public.notifications WHERE booking_id = visit_booking) <> notice_count
  THEN RAISE EXCEPTION 'FAIL a rejected attempt changed booking, prior reservation, audit history or notices: %', action_outcome;
  END IF;
  pass := pass + 1;

  UPDATE public.service_providers SET account_status = 'suspended' WHERE id = target_provider;
  INSERT INTO public.user_preferences (user_id, email_notifications) VALUES (customer_id, false)
    ON CONFLICT (user_id) DO UPDATE SET email_notifications = false;
  SELECT * INTO STRICT outcome_row FROM public.schedule_provider_booking_visit(
    owner_id, visit_booking, next_visit, old_version, next_visit + interval '90 minutes'
  );
  IF outcome_row.outcome IS DISTINCT FROM 'scheduled' OR outcome_row.email_enabled
    OR NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.id = outcome_row.notification_id
      AND n.booking_id = visit_booking AND n.user_id = customer_id AND n.type = 'job_scheduled'
      AND n.in_app AND n.email IS FALSE)
    OR (SELECT count(*) FROM public.notifications
      WHERE booking_id = visit_booking AND type = 'job_scheduled') <> 2
    OR NOT EXISTS (SELECT 1 FROM public.booking_commitments c WHERE c.id = original_commitment
      AND c.status = 'released' AND c.released_reason = 'rescheduled'
      AND c.committed_from = visit_time AND c.committed_to = visit_time + interval '2 hours')
  THEN RAISE EXCEPTION 'FAIL assigned suspended provider rescheduling or email opt-out: %', outcome_row;
  END IF;
  SELECT c.id INTO STRICT replacement_commitment FROM public.booking_commitments c
    WHERE c.booking_id = visit_booking AND c.status = 'active'
      AND c.committed_from = next_visit AND c.committed_to = next_visit + interval '90 minutes';

  IF public.release_commitment(visit_booking, 'delayed cancellation')
    OR public.complete_commitment(visit_booking)
    OR NOT EXISTS (SELECT 1 FROM public.booking_commitments
      WHERE id = replacement_commitment AND status = 'active')
  THEN RAISE EXCEPTION 'FAIL delayed earlier visit finalizer affected the active visit';
  END IF;
  pass := pass + 1;

  UPDATE public.bookings SET status = 'in_progress' WHERE id = visit_booking;
  -- The transition catalog lacks an incoming edge for legacy no-show rows.
  -- Seed that state for this test and restore the real guards before scheduling.
  RESET ROLE;
  ALTER TABLE public.bookings DISABLE TRIGGER enforce_booking_state_machine;
  UPDATE public.bookings SET status = 'customer_no_show' WHERE id = visit_booking;
  ALTER TABLE public.bookings ENABLE TRIGGER enforce_booking_state_machine;
  SET LOCAL ROLE service_role;
  SELECT updated_at INTO old_version FROM public.bookings WHERE id = visit_booking;
  SELECT result.outcome INTO action_outcome FROM public.schedule_provider_booking_visit(
    owner_id, visit_booking, next_visit, old_version, next_visit + interval '90 minutes'
  ) AS result;
  IF action_outcome IS DISTINCT FROM 'scheduled'
    OR NOT EXISTS (SELECT 1 FROM public.booking_commitments
      WHERE id = replacement_commitment AND status = 'released')
  THEN RAISE EXCEPTION 'FAIL no-show reschedule could not reuse the same slot without self-conflict: %', action_outcome;
  END IF;
  SELECT id INTO STRICT replacement_commitment FROM public.booking_commitments
    WHERE booking_id = visit_booking AND status = 'active';

  UPDATE public.bookings SET status = 'in_progress' WHERE id = visit_booking;
  UPDATE public.bookings SET status = 'completed' WHERE id = visit_booking;
  IF public.complete_commitment(visit_booking) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL completion did not find the active visit';
  END IF;
  IF public.complete_commitment(visit_booking) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL completion retry was not idempotent';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.booking_commitments
      WHERE id = replacement_commitment AND status = 'completed')
  THEN RAISE EXCEPTION 'FAIL completion did not target the latest active visit idempotently';
  END IF;
  pass := pass + 1;

  UPDATE public.bookings SET status = 'disputed' WHERE id = visit_booking;
  UPDATE public.bookings SET status = 'rework_required' WHERE id = visit_booking;
  SELECT updated_at INTO old_version FROM public.bookings WHERE id = visit_booking;
  SELECT result.outcome INTO action_outcome FROM public.schedule_provider_booking_visit(
    owner_id, visit_booking, next_visit + interval '1 day', old_version
  ) AS result;
  IF action_outcome IS DISTINCT FROM 'scheduled'
    OR NOT EXISTS (SELECT 1 FROM public.booking_commitments
      WHERE id = replacement_commitment AND status = 'completed')
  THEN RAISE EXCEPTION 'FAIL rework could not schedule over completed history: %', action_outcome;
  END IF;

  UPDATE public.bookings SET status = 'cancelled_provider' WHERE id = visit_booking;
  IF public.release_commitment(visit_booking, 'provider cancelled') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL cancellation did not find the active visit';
  END IF;
  IF public.release_commitment(visit_booking, 'retry') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FAIL cancellation retry was not idempotent';
  END IF;
  IF EXISTS (SELECT 1 FROM public.booking_commitments
      WHERE booking_id = visit_booking AND status = 'active')
    OR NOT EXISTS (SELECT 1 FROM public.booking_commitments WHERE booking_id = visit_booking
      AND committed_from = next_visit + interval '1 day' AND released_reason = 'provider cancelled')
  THEN RAISE EXCEPTION 'FAIL cancellation did not target the latest active visit idempotently';
  END IF;
  SELECT b.updated_at INTO old_version FROM public.bookings b WHERE b.id = visit_booking;
  SELECT result.outcome INTO action_outcome FROM public.schedule_provider_booking_visit(
    owner_id, visit_booking, next_visit + interval '2 days', old_version
  ) AS result;
  IF action_outcome IS DISTINCT FROM 'invalid_state' THEN
    RAISE EXCEPTION 'FAIL a cancelled booking was schedulable';
  END IF;
  pass := pass + 1;

  RESET ROLE;
  RAISE EXCEPTION 'ATOMIC_PROVIDER_FOLLOW_UP_SCHEDULING_RESULT pass=% fail=0', pass;
END
$test$;
