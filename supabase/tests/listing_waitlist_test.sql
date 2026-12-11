DO $test$
DECLARE
  landlord uuid := gen_random_uuid();
  renter uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  home uuid := gen_random_uuid();
  other_home uuid := gen_random_uuid();
  hidden_home uuid := gen_random_uuid();
  direct_home uuid := gen_random_uuid();
  renter_email text := renter::text || '@test.invalid';
  guest_email text := gen_random_uuid()::text || '@test.invalid';
  unrelated_email text := gen_random_uuid()::text || '@test.invalid';
  legacy_id uuid := gen_random_uuid();
  renter_entry uuid;
  renter_cycle uuid;
  guest_entry uuid;
  guest_cycle uuid;
  renter_job uuid;
  app_job uuid;
  guest_job uuid;
  confirm_job uuid;
  renter_lease uuid;
  confirm_lease uuid;
  late_entry uuid;
  late_cycle uuid;
  late_job uuid;
  old_activation timestamptz := transaction_timestamp() - interval '30 minutes';
  first_snapshot jsonb;
  answer jsonb;
  jobs jsonb;
  receipt text := gen_random_uuid()::text;
  checks integer := 0;
BEGIN
  IF has_table_privilege('anon', 'public.listing_waitlist', 'SELECT,INSERT')
    OR has_table_privilege('authenticated', 'public.listing_waitlist', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role', 'public.listing_waitlist_delivery', 'SELECT')
    OR has_function_privilege('anon', 'public.join_listing_waitlist(uuid,text,uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.apply_listing_waitlist_link(uuid,uuid,text)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.begin_listing_waitlist_delivery(uuid,uuid)', 'EXECUTE')
  THEN RAISE EXCEPTION 'Waitlist contacts or unauthorized enrollment are exposed'; END IF;
  checks := checks + 1;

  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;
  INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
    (landlord, landlord::text || '@test.invalid', statement_timestamp()),
    (renter, renter_email, statement_timestamp()),
    (outsider, outsider::text || '@test.invalid', statement_timestamp());
  INSERT INTO public.profiles (id, email) SELECT id, email FROM auth.users WHERE id IN (landlord, renter, outsider);
  INSERT INTO public.listings (id, landlord_id, title, description, property_type, address, area, rent_amount, status)
  VALUES
    (home, landlord, 'North-facing flat', 'Test listing', 'apartment', 'Test address', 'Kisumu', 12000, 'paused'),
    (other_home, landlord, 'Rented villa', 'Test listing', 'house', 'Test address', 'Kisumu', 12500, 'rented'),
    (hidden_home, landlord, 'Private draft', 'Test listing', 'apartment', 'Test address', 'Kisumu', 13000, 'draft');
  INSERT INTO public.listing_waitlist (id, listing_id, user_id, email, phone, is_active)
  VALUES (legacy_id, home, outsider, unrelated_email, '+254712300011', true);
  INSERT INTO public.saved_listings (listing_id, user_id) VALUES (home, renter);

  SET LOCAL ROLE service_role;
  IF public.join_listing_waitlist(hidden_home, guest_email)->>'status' IS DISTINCT FROM 'unavailable'
    OR public.join_listing_waitlist(home, landlord::text || '@test.invalid', landlord)->>'status' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'Waitlist admitted a draft listing or its own landlord'; END IF;
  answer := public.join_listing_waitlist(home, ' ' || upper(guest_email) || ' ');
  IF answer IS DISTINCT FROM '{"status":"confirmation_needed"}'::jsonb
  THEN RAISE EXCEPTION 'Guest enrollment did not require mailbox confirmation: %', answer->>'status'; END IF;
  answer := public.join_listing_waitlist(home, guest_email);
  IF answer IS DISTINCT FROM '{"status":"confirmation_needed"}'::jsonb
  THEN RAISE EXCEPTION 'Guest re-enrollment disclosed the existing entry: %', answer->>'status'; END IF;
  answer := public.join_listing_waitlist(other_home, guest_email);
  IF answer->>'status' IS DISTINCT FROM 'confirmation_needed'
  THEN RAISE EXCEPTION 'Public rented listing cannot be waitlisted: %', answer->>'status'; END IF;
  answer := public.join_listing_waitlist(home, upper(renter_email), renter);
  IF answer->>'status' IS DISTINCT FROM 'waiting'
  THEN RAISE EXCEPTION 'Verified account email did not qualify immediately: %', answer->>'status'; END IF;
  answer := public.join_listing_waitlist(home, renter_email);
  IF answer IS DISTINCT FROM '{"status":"confirmation_needed"}'::jsonb
  THEN RAISE EXCEPTION 'Public enrollment disclosed an account subscriber: %', answer->>'status'; END IF;
  IF public.get_listing_waitlist_status(home, renter)->>'status' IS DISTINCT FROM 'waiting'
    OR public.get_listing_waitlist_status(home, outsider)->>'status' IS DISTINCT FROM 'none'
  THEN RAISE EXCEPTION 'Waitlist status did not restrict visibility to owner and current enrollment'; END IF;
  RESET ROLE;
  SELECT id, cycle_id INTO renter_entry, renter_cycle FROM public.listing_waitlist WHERE listing_id = home AND email = renter_email;
  SELECT id, cycle_id INTO guest_entry, guest_cycle FROM public.listing_waitlist WHERE listing_id = home AND email = guest_email;
  SELECT id INTO confirm_job FROM public.listing_waitlist_delivery WHERE entry_id = guest_entry AND kind = 'confirmation';
  IF renter_entry IS NULL OR renter_cycle IS NULL OR guest_entry IS NULL OR guest_cycle IS NULL OR confirm_job IS NULL
    OR (SELECT count(*) FROM public.listing_waitlist_delivery WHERE kind = 'confirmation'
      AND entry_id IN (SELECT id FROM public.listing_waitlist WHERE email = guest_email)) <> 1
    OR (SELECT user_id FROM public.listing_waitlist WHERE id = guest_entry) IS NOT NULL
    OR (SELECT email_confirmed_at FROM public.listing_waitlist WHERE id = renter_entry) IS NULL
  THEN RAISE EXCEPTION 'Identity, normalization or address-wide confirmation throttling failed'; END IF;
  checks := checks + 1;

  UPDATE public.listings SET status = 'active' WHERE id = home;
  IF (SELECT count(*) FROM public.listing_waitlist_delivery WHERE entry_id = renter_entry) <> 2
    OR EXISTS (SELECT 1 FROM public.listing_waitlist_delivery WHERE entry_id = guest_entry AND kind <> 'confirmation')
    OR EXISTS (SELECT 1 FROM public.listing_waitlist_delivery WHERE entry_id = legacy_id)
    OR NOT EXISTS (SELECT 1 FROM public.listing_waitlist WHERE id = legacy_id AND notified_at IS NULL AND is_active IS TRUE)
    OR (SELECT count(*) FROM public.notifications WHERE user_id = renter AND entity_id = home AND metadata->>'new_status' = 'active') <> 1
  THEN RAISE EXCEPTION 'Relisting did not queue only authorized channels or altered an untrusted legacy entry'; END IF;
  SELECT id INTO app_job FROM public.listing_waitlist_delivery WHERE entry_id = renter_entry AND kind = 'available_in_app';
  SELECT id INTO renter_job FROM public.listing_waitlist_delivery WHERE entry_id = renter_entry AND kind = 'available_email';
  checks := checks + 1;

  SET LOCAL ROLE service_role;
  jobs := public.claim_listing_waitlist_delivery(25, false)->'jobs';
  IF jsonb_array_length(jobs) <> 1 OR (jobs->0->>'id')::uuid IS DISTINCT FROM app_job
    OR (jobs->0) ? 'email'
  THEN RAISE EXCEPTION 'Mail-disabled dispatch claimed an email or exposed an address'; END IF;
  answer := public.begin_listing_waitlist_delivery(app_job, (jobs->0->>'lease_token')::uuid);
  IF answer->>'status' IS DISTINCT FROM 'sent'
  THEN RAISE EXCEPTION 'The authenticated in-app reminder did not complete: %', answer->>'status'; END IF;
  IF public.get_listing_waitlist_status(home, renter)->>'status' IS DISTINCT FROM 'notified'
    OR public.join_listing_waitlist(home, guest_email)->>'status' IS DISTINCT FROM 'available'
  THEN RAISE EXCEPTION 'Delivery or live listing availability was not reflected in the status'; END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.notifications WHERE user_id = renter AND entity_id = home AND metadata->>'new_status' = 'active') <> 1
    OR NOT EXISTS (SELECT 1 FROM public.listing_waitlist WHERE id = renter_entry AND notified_at IS NOT NULL AND is_active IS TRUE)
  THEN RAISE EXCEPTION 'An ordinary saved rental was notified twice or its email was prematurely cancelled'; END IF;
  checks := checks + 1;

  UPDATE public.listings SET status = 'paused' WHERE id = home;
  IF (SELECT status FROM public.listing_waitlist_delivery WHERE id = renter_job) IS DISTINCT FROM 'cancelled'
  THEN RAISE EXCEPTION 'Withdrawal did not cancel the never-started email after in-app delivery'; END IF;
  UPDATE public.listings SET status = 'active' WHERE id = home;
  SELECT id INTO renter_job FROM public.listing_waitlist_delivery
  WHERE entry_id = renter_entry AND cycle_id = renter_cycle AND kind = 'available_email' AND status = 'queued';
  IF renter_job IS NULL OR (SELECT count(*) FROM public.listing_waitlist_delivery
    WHERE entry_id = renter_entry AND cycle_id = renter_cycle AND kind = 'available_in_app') <> 1
  THEN RAISE EXCEPTION 'The missing email could not resume independently of the one-shot in-app reminder'; END IF;
  checks := checks + 1;

  SET LOCAL ROLE service_role;
  jobs := public.claim_listing_waitlist_delivery(25, true)->'jobs';
  SELECT (item->>'lease_token')::uuid INTO confirm_lease FROM jsonb_array_elements(jobs) AS items(item)
    WHERE (item->>'id')::uuid = confirm_job;
  SELECT (item->>'lease_token')::uuid INTO renter_lease FROM jsonb_array_elements(jobs) AS items(item)
    WHERE (item->>'id')::uuid = renter_job;
  IF confirm_lease IS NULL OR renter_lease IS NULL
    OR public.claim_listing_waitlist_delivery(25, true)->'jobs' IS DISTINCT FROM '[]'::jsonb
    OR public.finish_listing_waitlist_delivery(renter_job, renter_lease, 'accepted', receipt)->>'status' IS DISTINCT FROM 'stale'
  THEN RAISE EXCEPTION 'Claim did not assign exclusive leases or allowed a finish before sending'; END IF;
  answer := public.begin_listing_waitlist_delivery(confirm_job, confirm_lease);
  IF answer->>'kind' IS DISTINCT FROM 'confirmation' OR answer->>'email' IS DISTINCT FROM guest_email
    OR answer->>'entry_id' IS DISTINCT FROM guest_entry::text OR answer->>'cycle_id' IS DISTINCT FROM guest_cycle::text
    OR public.finish_listing_waitlist_delivery(confirm_job, confirm_lease, 'accepted', receipt)->>'status' IS DISTINCT FROM 'sent'
    OR public.apply_listing_waitlist_link(guest_entry, gen_random_uuid(), 'confirm')->>'status' IS DISTINCT FROM 'unavailable'
    OR public.apply_listing_waitlist_link(guest_entry, guest_cycle, 'confirm')->>'status' IS DISTINCT FROM 'confirmed'
    OR public.apply_listing_waitlist_link(guest_entry, guest_cycle, 'confirm')->>'status' IS DISTINCT FROM 'confirmed'
  THEN RAISE EXCEPTION 'Guest confirmation scope or the confirmed-after-relist path failed'; END IF;
  first_snapshot := public.begin_listing_waitlist_delivery(renter_job, renter_lease);
  IF first_snapshot->>'email' IS DISTINCT FROM renter_email
    OR public.finish_listing_waitlist_delivery(renter_job, renter_lease, 'accepted', 'unverified-receipt')->>'status' IS DISTINCT FROM 'stale'
    OR public.finish_listing_waitlist_delivery(renter_job, renter_lease, 'retry')->>'status' IS DISTINCT FROM 'queued'
  THEN RAISE EXCEPTION 'Availability retry did not require a valid provider acceptance'; END IF;
  RESET ROLE;
  SELECT id INTO guest_job FROM public.listing_waitlist_delivery WHERE entry_id = guest_entry AND kind = 'available_email';
  IF guest_job IS NULL
    OR (SELECT count(*) FROM public.listing_waitlist_delivery WHERE entry_id = guest_entry AND kind = 'available_email') <> 1
    OR (SELECT notified_at FROM public.listing_waitlist WHERE id = guest_entry) IS NOT NULL
  THEN RAISE EXCEPTION 'A confirmation was treated as delivery or duplicated the relist notice'; END IF;
  checks := checks + 1;

  UPDATE public.listing_waitlist_delivery SET due_at = clock_timestamp() - interval '1 second' WHERE id = renter_job;
  SET LOCAL ROLE service_role;
  jobs := public.claim_listing_waitlist_delivery(25, true)->'jobs';
  SELECT (item->>'lease_token')::uuid INTO renter_lease FROM jsonb_array_elements(jobs) AS items(item)
    WHERE (item->>'id')::uuid = renter_job;
  IF renter_lease IS NULL OR public.begin_listing_waitlist_delivery(renter_job, renter_lease) IS DISTINCT FROM first_snapshot
    OR public.finish_listing_waitlist_delivery(renter_job, renter_lease, 'accepted', receipt)->>'status' IS DISTINCT FROM 'sent'
    OR public.finish_listing_waitlist_delivery(renter_job, renter_lease, 'accepted', receipt)->>'status' IS DISTINCT FROM 'stale'
    OR public.apply_listing_waitlist_link(guest_entry, guest_cycle, 'unsubscribe')->>'status' IS DISTINCT FROM 'stopped'
  THEN RAISE EXCEPTION 'A retry changed the provider body, accepted twice, or ignored the confirmed contact opt-out'; END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.listing_waitlist WHERE id IN (renter_entry, guest_entry) AND is_active IS TRUE)
    OR (SELECT status FROM public.listing_waitlist_delivery WHERE id = guest_job) IS DISTINCT FROM 'cancelled'
    OR (SELECT notified_at FROM public.listing_waitlist WHERE id = guest_entry) IS NOT NULL
  THEN RAISE EXCEPTION 'One-shot delivery or opted-out guest cancellation was not preserved'; END IF;
  checks := checks + 1;

  UPDATE public.listings SET status = 'paused' WHERE id = home;
  SET LOCAL ROLE service_role;
  answer := public.join_listing_waitlist(home, renter_email, renter);
  IF answer->>'status' IS DISTINCT FROM 'waiting'
  THEN RAISE EXCEPTION 'A fresh waitlist cycle could not be enrolled: %', answer->>'status'; END IF;
  answer := public.apply_listing_waitlist_link(renter_entry, renter_cycle, 'unsubscribe');
  IF answer->>'status' IS DISTINCT FROM 'unavailable'
    OR public.leave_listing_waitlist(home, outsider)->>'status' IS DISTINCT FROM 'stopped'
    OR public.get_listing_waitlist_status(home, renter)->>'status' IS DISTINCT FROM 'waiting'
  THEN RAISE EXCEPTION 'A prior cycle or wrong owner can alter a new enrollment'; END IF;
  RESET ROLE;
  SELECT cycle_id INTO renter_cycle FROM public.listing_waitlist WHERE id = renter_entry;
  UPDATE public.listings SET status = 'active' WHERE id = home;
  UPDATE public.listings SET status = 'paused' WHERE id = home;
  IF (SELECT count(*) FROM public.listing_waitlist_delivery WHERE entry_id = renter_entry AND cycle_id = renter_cycle
      AND status = 'cancelled') <> 2
    OR (SELECT notified_at FROM public.listing_waitlist WHERE id = renter_entry) IS NOT NULL
  THEN RAISE EXCEPTION 'A paused listing kept an unsent notification or consumed legitimate consent'; END IF;
  UPDATE public.listings SET status = 'active' WHERE id = home;
  IF (SELECT count(*) FROM public.listing_waitlist_delivery WHERE entry_id = renter_entry AND cycle_id = renter_cycle
      AND status = 'queued') <> 2
  THEN RAISE EXCEPTION 'A later genuine relist cannot reuse still-valid consent'; END IF;
  checks := checks + 1;

  SELECT id INTO renter_job FROM public.listing_waitlist_delivery WHERE entry_id = renter_entry
    AND cycle_id = renter_cycle AND kind = 'available_email' AND status = 'queued';
  SET LOCAL ROLE service_role;
  jobs := public.claim_listing_waitlist_delivery(25, true)->'jobs';
  SELECT (item->>'lease_token')::uuid INTO renter_lease FROM jsonb_array_elements(jobs) AS items(item)
    WHERE (item->>'id')::uuid = renter_job;
  IF public.begin_listing_waitlist_delivery(renter_job, renter_lease)->>'status' IS DISTINCT FROM 'ready'
  THEN RAISE EXCEPTION 'Fresh relist message did not begin'; END IF;
  RESET ROLE;
  UPDATE public.listings SET status = 'paused' WHERE id = home;
  UPDATE public.listing_waitlist_delivery SET due_at = clock_timestamp() - interval '1 second' WHERE id = renter_job;
  SET LOCAL ROLE service_role;
  jobs := public.claim_listing_waitlist_delivery(25, true)->'jobs';
  SELECT (item->>'lease_token')::uuid INTO renter_lease FROM jsonb_array_elements(jobs) AS items(item)
    WHERE (item->>'id')::uuid = renter_job;
  answer := public.begin_listing_waitlist_delivery(renter_job, renter_lease);
  IF answer->>'status' IS DISTINCT FROM 'review'
    OR public.get_listing_waitlist_status(home, renter)->>'status' IS DISTINCT FROM 'delivery_unavailable'
  THEN RAISE EXCEPTION 'A withdrawn uncertain delivery was resent or could not be stopped'; END IF;
  answer := public.leave_listing_waitlist(home, renter);
  IF answer->>'status' IS DISTINCT FROM 'stopped'
    OR public.leave_listing_waitlist(home, renter)->>'status' IS DISTINCT FROM 'stopped'
    OR public.get_listing_waitlist_status(home, renter)->>'status' IS DISTINCT FROM 'none'
  THEN RAISE EXCEPTION 'Authenticated leaving was not idempotent'; END IF;
  RESET ROLE;
  checks := checks + 1;

  INSERT INTO public.saved_listings (listing_id, user_id) VALUES (other_home, outsider);
  SET LOCAL ROLE service_role;
  answer := public.join_listing_waitlist(other_home, unrelated_email, outsider);
  IF answer->>'status' IS DISTINCT FROM 'confirmation_needed'
  THEN RAISE EXCEPTION 'An account email change was treated as proved'; END IF;
  RESET ROLE;
  UPDATE public.listings SET status = 'active' WHERE id = other_home;
  SELECT id, cycle_id INTO late_entry, late_cycle FROM public.listing_waitlist
  WHERE listing_id = other_home AND user_id = outsider;
  IF (SELECT last_public_activation_at FROM public.listing_waitlist WHERE id = late_entry)
    IS DISTINCT FROM transaction_timestamp()
  THEN RAISE EXCEPTION 'The actual relist time was not captured for a pending enrollment'; END IF;

  -- Simulate separate transactions for the activation and a later edit in
  -- this rollback-only test. The real listing trigger sets updated_at to now().
  UPDATE public.listing_waitlist SET last_public_activation_at = old_activation WHERE id = late_entry;
  UPDATE public.notifications SET created_at = old_activation
  WHERE user_id = outsider AND entity_id = other_home AND metadata->>'new_status' = 'active';
  UPDATE public.listings SET title = 'Rented villa, updated headline' WHERE id = other_home;
  IF (SELECT updated_at FROM public.listings WHERE id = other_home) <= old_activation
  THEN RAISE EXCEPTION 'The unrelated listing edit did not move updated_at'; END IF;

  SET LOCAL ROLE service_role;
  answer := public.apply_listing_waitlist_link(late_entry, late_cycle, 'confirm');
  IF answer->>'status' IS DISTINCT FROM 'confirmed'
  THEN RAISE EXCEPTION 'Late confirmation with a subsequent listing edit failed'; END IF;
  RESET ROLE;
  SELECT id INTO late_job FROM public.listing_waitlist_delivery
  WHERE entry_id = late_entry AND kind = 'available_in_app' AND activation_at = old_activation;
  SET LOCAL ROLE service_role;
  jobs := public.claim_listing_waitlist_delivery(25, false)->'jobs';
  SELECT (item->>'lease_token')::uuid INTO renter_lease FROM jsonb_array_elements(jobs) AS items(item)
    WHERE (item->>'id')::uuid = late_job;
  answer := public.begin_listing_waitlist_delivery(late_job, renter_lease);
  IF answer->>'status' IS DISTINCT FROM 'sent'
  THEN RAISE EXCEPTION 'Exact relist-time notification recognition did not fulfill the in-app job'; END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.notifications WHERE user_id = outsider AND entity_id = other_home
    AND metadata->>'new_status' = 'active') <> 1
  THEN RAISE EXCEPTION 'The listing edit caused a duplicate saved-rental reminder after late confirmation'; END IF;
  checks := checks + 1;

  INSERT INTO public.listings (id, landlord_id, title, description, property_type, address, area, rent_amount, status)
  VALUES (direct_home, landlord, 'Standalone rental alert', 'Test listing', 'apartment', 'Test address', 'Kisumu', 13500, 'active');
  UPDATE public.listings SET status = 'paused' WHERE id = direct_home;
  SET LOCAL ROLE service_role;
  answer := public.join_listing_waitlist(direct_home, renter_email, renter);
  IF answer->>'status' IS DISTINCT FROM 'waiting'
  THEN RAISE EXCEPTION 'The standalone account notification fixture could not subscribe'; END IF;
  RESET ROLE;
  UPDATE public.listings SET status = 'active' WHERE id = direct_home;
  IF EXISTS (SELECT 1 FROM public.notifications WHERE entity_id = direct_home AND user_id = renter)
  THEN RAISE EXCEPTION 'The fixture was notified before the standalone in-app job ran'; END IF;
  SET LOCAL ROLE service_role;
  jobs := public.claim_listing_waitlist_delivery(25, false)->'jobs';
  IF jsonb_array_length(jobs) <> 1 THEN RAISE EXCEPTION 'Standalone in-app work was not claimed'; END IF;
  answer := public.begin_listing_waitlist_delivery((jobs->0->>'id')::uuid, (jobs->0->>'lease_token')::uuid);
  IF answer->>'status' IS DISTINCT FROM 'sent'
    OR public.get_listing_waitlist_status(direct_home, renter)->>'status' IS DISTINCT FROM 'notified'
  THEN RAISE EXCEPTION 'Standalone in-app work did not post a durable account notification'; END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.notifications
    WHERE user_id = renter AND user_role = 'customer' AND entity_type = 'listing' AND entity_id = direct_home
      AND type = 'listing_status_change' AND metadata->>'new_status' = 'active'
      AND title = 'Standalone rental alert is back on MitaSafi') <> 1
  THEN RAISE EXCEPTION 'Standalone waitlist delivery did not create the correct notification record'; END IF;
  checks := checks + 1;

  DELETE FROM public.listing_waitlist WHERE id = renter_entry;
  IF EXISTS (SELECT 1 FROM public.listing_waitlist_delivery WHERE entry_id = renter_entry)
  THEN RAISE EXCEPTION 'Account erasure does not cascade to delivery jobs'; END IF;
  checks := checks + 1;

  RAISE EXCEPTION 'LISTING_WAITLIST_RESULT pass=% fail=0', checks;
END;
$test$;
