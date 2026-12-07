DO $$
DECLARE
  queue_fn constant text := 'public.list_admin_privacy_requests(uuid,text,timestamptz,uuid,integer)';
  admin_id uuid := gen_random_uuid();
  malformed uuid := gen_random_uuid();
  first_pending uuid := gen_random_uuid();
  second_pending uuid := gen_random_uuid();
  latest_pending uuid := gen_random_uuid();
  completed_old uuid := gen_random_uuid();
  completed_new uuid := gen_random_uuid();
  no_request uuid := gen_random_uuid();
  requested constant timestamptz := '2026-07-01T06:00:00Z';
  finished constant timestamptz := '2026-07-02T06:30:00Z';
  page_ids uuid[];
  queue_detail jsonb;
  pass integer := 0;
BEGIN
  IF has_function_privilege('anon', queue_fn, 'EXECUTE')
    OR has_function_privilege('authenticated', queue_fn, 'EXECUTE')
    OR NOT has_function_privilege('service_role', queue_fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'The privacy queue is not service-role only';
  END IF;
  pass := pass + 1;

  INSERT INTO auth.users (id, email)
  SELECT fixture, fixture::text || '@queue.test.invalid'
  FROM unnest(ARRAY[admin_id, malformed, first_pending, second_pending, latest_pending,
    completed_old, completed_new, no_request]) AS fixture;
  INSERT INTO public.profiles (id, email, metadata)
  SELECT fixture, fixture::text || '@queue.test.invalid',
    CASE fixture
      WHEN admin_id THEN '{}'::jsonb
      WHEN no_request THEN jsonb_build_object('deletion_requested_at', NULL)
      WHEN malformed THEN jsonb_build_object('deletion_requested_at', 'bad date', 'other', 'private')
      WHEN latest_pending THEN jsonb_build_object('deletion_requested_at', requested + interval '2 hours')
      ELSE jsonb_build_object('deletion_requested_at', requested)
    END
  FROM unnest(ARRAY[admin_id, malformed, first_pending, second_pending, latest_pending,
    completed_old, completed_new, no_request]) AS fixture;
  PERFORM public.grant_admin_role(admin_id, 'Privacy queue fixture');
  PERFORM public.erase_account(completed_old, 'Privacy queue fixture');
  PERFORM public.erase_account(completed_new, 'Privacy queue fixture');
  UPDATE public.profiles SET metadata = jsonb_set(metadata, '{erased_at}', to_jsonb(finished))
    WHERE id = completed_old;
  UPDATE public.profiles SET metadata = jsonb_set(metadata, '{erased_at}', to_jsonb(finished + interval '1 hour'))
    WHERE id = completed_new;

  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.list_admin_privacy_requests(first_pending, 'pending');
    RAISE EXCEPTION 'The queue accepted an unprivileged operator';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.list_admin_privacy_requests(admin_id, 'all');
    RAISE EXCEPTION 'The queue accepted an unknown status';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.list_admin_privacy_requests(admin_id, 'pending', requested);
    RAISE EXCEPTION 'The queue accepted a partial cursor';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.list_admin_privacy_requests(admin_id, 'completed', p_limit => 27);
    RAISE EXCEPTION 'The queue accepted an unbounded page';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  pass := pass + 1;

  SELECT to_jsonb(queue) INTO queue_detail
  FROM public.list_admin_privacy_requests(admin_id, 'pending', p_limit => 1) AS queue;
  IF queue_detail IS DISTINCT FROM jsonb_build_object('id', malformed, 'requested_at', NULL, 'erased_at', NULL) THEN
    RAISE EXCEPTION 'An unreadable timestamp was lost, deprioritized or exposed';
  END IF;
  pass := pass + 1;

  SELECT array_agg(queue.id ORDER BY queue.ordinality) INTO page_ids
  FROM public.list_admin_privacy_requests(admin_id, 'pending', '0001-01-01T00:00:00Z', malformed, 2)
    WITH ORDINALITY AS queue;
  IF page_ids IS DISTINCT FROM ARRAY[least(first_pending, second_pending), greatest(first_pending, second_pending)] THEN
    RAISE EXCEPTION 'The pending cursor lost an equal-date request';
  END IF;
  SELECT array_agg(queue.id) INTO page_ids
  FROM public.list_admin_privacy_requests(admin_id, 'pending', requested, greatest(first_pending, second_pending)) AS queue;
  IF page_ids IS DISTINCT FROM ARRAY[latest_pending] THEN
    RAISE EXCEPTION 'Pending history included a missing or completed request';
  END IF;
  pass := pass + 1;

  SELECT array_agg(queue.id) INTO page_ids
  FROM public.list_admin_privacy_requests(admin_id, 'completed', p_limit => 1) AS queue;
  IF page_ids IS DISTINCT FROM ARRAY[completed_new] THEN
    RAISE EXCEPTION 'Completed requests were not sorted by completion';
  END IF;
  SELECT array_agg(queue.id) INTO page_ids
  FROM public.list_admin_privacy_requests(admin_id, 'completed', finished + interval '1 hour', completed_new) AS queue;
  IF page_ids IS DISTINCT FROM ARRAY[completed_old] THEN
    RAISE EXCEPTION 'The completed cursor did not use erasure time';
  END IF;
  pass := pass + 1;

  RAISE EXCEPTION 'ADMIN_PRIVACY_QUEUE_RESULT pass=% fail=0', pass;
END;
$$;
