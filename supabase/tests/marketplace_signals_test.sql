DO $test$
DECLARE
  admin_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  provider_user_id uuid := gen_random_uuid();
  provider_id uuid;
  listing_id uuid;
  service_id uuid;
  service_type_id uuid;
  booking_id uuid;
  application_id uuid;
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  edge timestamptz := (today - 6)::timestamp AT TIME ZONE 'Africa/Nairobi';
  result jsonb;
  day_totals jsonb;
  passes integer := 0;
BEGIN
  IF NOT has_function_privilege('service_role', 'public.record_marketplace_signal(text,text)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.get_admin_marketplace_signals(uuid,integer)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.record_marketplace_signal(text,text)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.record_marketplace_signal(text,text)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.get_admin_marketplace_signals(uuid,integer)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.get_admin_marketplace_signals(uuid,integer)', 'EXECUTE')
    OR has_table_privilege('service_role', 'public.marketplace_signal_daily', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
    OR has_table_privilege('anon', 'public.marketplace_signal_daily', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
    OR has_table_privilege('authenticated', 'public.marketplace_signal_daily', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') THEN
    RAISE EXCEPTION 'Daily counter storage and RPC permissions must stay private';
  END IF;
  passes := passes + 1;

  IF has_table_privilege('anon', 'public.analytics_events', 'INSERT, UPDATE, DELETE, TRUNCATE')
    OR has_table_privilege('authenticated', 'public.analytics_events', 'INSERT, UPDATE, DELETE, TRUNCATE')
    OR has_table_privilege('anon', 'public.search_queries', 'INSERT, UPDATE, DELETE, TRUNCATE')
    OR has_table_privilege('authenticated', 'public.search_queries', 'INSERT, UPDATE, DELETE, TRUNCATE')
    OR NOT has_table_privilege('service_role', 'public.analytics_events', 'SELECT')
    OR NOT has_table_privilege('service_role', 'public.search_queries', 'SELECT') THEN
    RAISE EXCEPTION 'Legacy analytics grants permit raw client writes or remove approved historical access';
  END IF;
  passes := passes + 1;

  INSERT INTO auth.users (id, email) VALUES (admin_id, 'signals-admin@test.invalid'),
    (customer_id, 'signals-customer@test.invalid'), (provider_user_id, 'signals-provider@test.invalid');
  INSERT INTO public.profiles (id, email, created_at) VALUES
    (admin_id, 'signals-admin@test.invalid', edge - interval '1 day'),
    (customer_id, 'signals-customer@test.invalid', edge),
    (provider_user_id, 'signals-provider@test.invalid', edge - interval '1 day');
  PERFORM public.grant_admin_role(admin_id, 'Marketplace signal test admin');

  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.get_admin_marketplace_signals(customer_id, 7);
    RAISE EXCEPTION 'A non-admin cannot see aggregate operating data';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.revoke_admin_role(admin_id, 'Marketplace signal revoked admin');
  BEGIN
    PERFORM public.get_admin_marketplace_signals(admin_id, 7);
    RAISE EXCEPTION 'Revoked admin cannot see aggregate operating data';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM public.grant_admin_role(admin_id, 'Marketplace signal restore admin');
  BEGIN
    PERFORM public.get_admin_marketplace_signals(admin_id, 366);
    RAISE EXCEPTION 'Unbounded report period accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  passes := passes + 1;

  PERFORM public.record_marketplace_signal('home', 'page_view');
  PERFORM public.record_marketplace_signal('home', 'page_view');
  PERFORM public.record_marketplace_signal('home', 'listing_open');
  PERFORM public.record_marketplace_signal('service_browse', 'search_empty');
  PERFORM public.record_marketplace_signal('rentals', 'filter_use');
  PERFORM public.record_marketplace_signal('service_request', 'request_open');
  BEGIN
    PERFORM public.record_marketplace_signal('provider_detail', 'request_open');
    RAISE EXCEPTION 'Request opens must only count the actual form display';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.record_marketplace_signal('home', 'search_results');
    RAISE EXCEPTION 'Wrong surface accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.record_marketplace_signal('rental_detail', 'typed search term');
    RAISE EXCEPTION 'Free-form event name accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.record_marketplace_signal(NULL, 'page_view');
    RAISE EXCEPTION 'Null surface accepted';
  EXCEPTION WHEN not_null_violation THEN NULL;
  END;
  RESET ROLE;
  IF (SELECT event_count FROM public.marketplace_signal_daily WHERE day = today AND surface = 'home' AND event_name = 'page_view') <> 2
    OR (SELECT count(*) FROM public.marketplace_signal_daily WHERE day = today) <> 5 THEN
    RAISE EXCEPTION 'Counters must increment by day and fixed pair';
  END IF;
  INSERT INTO public.marketplace_signal_daily (day, surface, event_name, event_count) VALUES
    (today - 6, 'rentals', 'page_view', 8), (today - 7, 'rentals', 'page_view', 12), (today + 1, 'rentals', 'page_view', 30);
  passes := passes + 1;

  INSERT INTO public.service_providers (user_id, business_name, is_active, account_status, created_at)
    VALUES (provider_user_id, 'Synthetic service provider display', true, 'active', edge) RETURNING id INTO provider_id;
  SELECT s.id, s.service_type_id INTO STRICT service_id, service_type_id FROM public.services s WHERE slug = 'standard-house-cleaning';
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status, requested_at, completed_at)
    VALUES (customer_id, provider_id, service_id, service_type_id, 'standard', 'submitted', edge, edge) RETURNING id INTO booking_id;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status, requested_at, completed_at)
    VALUES (customer_id, provider_id, service_id, service_type_id, 'standard', 'submitted', edge - interval '1 microsecond', statement_timestamp() + interval '1 second');
  INSERT INTO public.booking_quotes (booking_id, provider_id, quoted_price, sent_at, created_at)
    VALUES (booking_id, provider_id, 2000, edge, edge);
  INSERT INTO public.booking_disputes (booking_id, reported_by, reported_by_role, dispute_type, description, created_at)
    VALUES (booking_id, customer_id, 'customer', 'quality', 'Private synthetic dispute reason', edge);
  INSERT INTO public.reviews (booking_id, reviewer_id, provider_id, service_id, rating, review_text, created_at)
    VALUES (booking_id, customer_id, provider_id, service_id, '5', 'Private synthetic review text', edge);
  INSERT INTO public.listings (landlord_id, title, description, property_type, address, area, rent_amount, status, published_at)
    VALUES (admin_id, 'Signal listing', 'Synthetic listing fixture', 'apartment', 'Private synthetic address', 'Nairobi', 20000, 'active', edge)
    RETURNING id INTO listing_id;
  INSERT INTO public.inquiries (user_id, landlord_id, listing_id, name, phone, message, created_at)
    VALUES (customer_id, admin_id, listing_id, 'Synthetic customer', '+254700000010', 'Private synthetic inquiry', edge);
  INSERT INTO public.listing_inquiries (user_id, listing_id, name, phone, message, created_at)
    VALUES (customer_id, listing_id, 'Synthetic customer', '+254700000011', 'Private synthetic viewing inquiry', edge);
  PERFORM set_config('request.jwt.claim.sub', customer_id::text, true);
  INSERT INTO public.rental_applications (listing_id, full_name, phone)
    VALUES (listing_id, 'Synthetic customer', '+254700000012') RETURNING id INTO application_id;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  UPDATE public.rental_applications AS application SET created_at = edge WHERE application.id = application_id;
  INSERT INTO public.provider_payouts (provider_id, amount, status, requested_at, processed_at) VALUES
    (provider_id, 800, 'completed', edge, edge),
    (provider_id, 2300, 'failed', edge, edge);

  SET LOCAL ROLE service_role;
  result := public.get_admin_marketplace_signals(admin_id, 7);
  SELECT jsonb_object_agg(r->>'event', r->'count') INTO day_totals
    FROM jsonb_array_elements(result->'operations') AS r WHERE r->>'day' = (today - 6)::text;
  IF day_totals IS DISTINCT FROM '{"account_created":1,"provider_created":1,"booking_requested":1,"booking_completed":1,"quote_sent":1,"booking_disputed":1,"review_submitted":1,"rental_inquiry":2,"rental_application":1,"listing_published":1,"payout_requested":2,"payout_paid":1}'::jsonb THEN
    RAISE EXCEPTION 'Daily operational totals or Nairobi start boundary changed: %', day_totals;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(result->'operations') AS r WHERE r->>'event' = 'booking_completed' AND r->>'day' = today::text)
    OR result::text ~ 'Private synthetic|test.invalid|Synthetic customer' OR result::text ~ admin_id::text THEN
    RAISE EXCEPTION 'Report counted a future completion or exposed the underlying records';
  END IF;
  passes := passes + 1;

  IF jsonb_array_length(result->'daily') <> 6
    OR (result->'daily'->0->>'day') IS DISTINCT FROM (today - 6)::text
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(result->'daily') r WHERE r->>'day' IN ((today - 7)::text, (today + 1)::text))
    OR jsonb_array_length(public.get_admin_marketplace_signals(admin_id, 30)->'daily') <> 7
    OR jsonb_array_length(public.get_admin_marketplace_signals(admin_id, 90)->'daily') <> 7 THEN
    RAISE EXCEPTION 'Activity report periods or oldest-first order are incorrect';
  END IF;
  RESET ROLE;
  passes := passes + 1;

  RAISE EXCEPTION 'MARKETPLACE_SIGNALS_RESULT pass=% fail=0', passes;
END;
$test$;
