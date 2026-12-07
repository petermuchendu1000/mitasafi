DO $$
DECLARE
  mutation constant text := 'public.update_admin_feature_flag(uuid,text,integer,boolean,integer,text)';
  admin_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  erased_id uuid := gen_random_uuid();
  old_user_targeting jsonb := jsonb_build_array(gen_random_uuid());
  old_provider_targeting jsonb := jsonb_build_array(gen_random_uuid());
  flag_id uuid;
  current_revision integer;
  event_details jsonb;
  audit_count integer;
  update_result text;
  pass integer := 0;
BEGIN
  IF has_function_privilege('anon', mutation, 'EXECUTE')
    OR has_function_privilege('authenticated', mutation, 'EXECUTE')
    OR NOT has_function_privilege('service_role', mutation, 'EXECUTE')
    OR has_table_privilege('authenticated', 'public.feature_flags', 'SELECT')
    OR has_column_privilege('authenticated', 'public.feature_flags', 'is_enabled', 'SELECT')
    OR has_table_privilege('service_role', 'public.feature_flags', 'UPDATE')
    OR has_column_privilege('service_role', 'public.feature_flags', 'is_enabled', 'UPDATE')
    OR has_column_privilege('service_role', 'public.feature_flags', 'enabled_for_user_ids', 'SELECT')
    OR has_column_privilege('service_role', 'public.feature_flags', 'enabled_for_provider_ids', 'SELECT')
    OR NOT has_column_privilege('service_role', 'public.feature_flags', 'rollout_percentage', 'SELECT')
    OR NOT has_column_privilege('service_role', 'public.feature_flags', 'revision', 'SELECT') THEN
    RAISE EXCEPTION 'Feature flags bypass the private read or authorized edit boundary';
  END IF;
  pass := pass + 1;

  SELECT id, revision INTO STRICT flag_id, current_revision FROM public.feature_flags
  WHERE flag_key = 'provider_comparison' AND is_enabled IS TRUE AND rollout_percentage = 100 AND revision = 1;
  INSERT INTO public.feature_flags (flag_key, flag_name, is_enabled, rollout_percentage, enabled_for_user_ids)
  VALUES ('feature_test_legacy', 'Legacy flag', false, 40, old_user_targeting);
  UPDATE public.feature_flags SET is_enabled = NULL, rollout_percentage = NULL,
    enabled_for_user_ids = old_user_targeting,
    enabled_for_provider_ids = old_provider_targeting WHERE id = flag_id;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES (admin_id, 'ff-admin@test.invalid'),
    (customer_id, 'ff-customer@test.invalid'), (erased_id, 'ff-erasure@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES (admin_id, 'ff-admin@test.invalid'),
    (customer_id, 'ff-customer@test.invalid'), (erased_id, 'ff-erasure@test.invalid');
  PERFORM public.grant_admin_role(admin_id, 'Flag test fixture');
  PERFORM public.grant_admin_role(erased_id, 'Flag test fixture');
  PERFORM public.erase_account(erased_id, 'Flag test fixture');

  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.update_admin_feature_flag(admin_id, 'provider_comparison', 1, false, 100, 'Attempt');
    RAISE EXCEPTION 'A client bypassed the service-only function by claiming an admin ID';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.update_admin_feature_flag(customer_id, 'provider_comparison', 1, false, 100, 'Attempt');
    RAISE EXCEPTION 'An ordinary user changed a rollout';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.update_admin_feature_flag(erased_id, 'provider_comparison', 1, false, 100, 'Attempt');
    RAISE EXCEPTION 'An erased admin changed a rollout';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.feature_flags SET rollout_percentage = 70 WHERE id = flag_id;
    RAISE EXCEPTION 'Service role wrote around the audited update';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM enabled_for_user_ids FROM public.feature_flags WHERE id = flag_id;
    RAISE EXCEPTION 'Legacy private targeting was exposed to the REST service role';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  pass := pass + 1;

  IF public.update_admin_feature_flag(admin_id, 'feature_test_legacy', 1, true, 100, 'Not registered')
      IS DISTINCT FROM 'not_found'
    OR public.update_admin_feature_flag(admin_id, NULL, current_revision, true, 75, 'Missing key')
      IS DISTINCT FROM 'not_found' THEN
    RAISE EXCEPTION 'An unregistered feature was editable';
  END IF;
  pass := pass + 1;

  BEGIN
    PERFORM public.update_admin_feature_flag(admin_id, 'provider_comparison', 1, true, 101, 'Invalid rollout');
    RAISE EXCEPTION 'An invalid percentage was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.update_admin_feature_flag(admin_id, 'provider_comparison', 1, NULL, 50, 'Missing status');
    RAISE EXCEPTION 'A missing enabled setting was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.update_admin_feature_flag(admin_id, 'provider_comparison', NULL, true, -1, 'No version');
    RAISE EXCEPTION 'Invalid percentage or revision was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.update_admin_feature_flag(admin_id, 'provider_comparison', 1, false, 100, '   ');
    RAISE EXCEPTION 'A blank reason was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.update_admin_feature_flag(admin_id, 'provider_comparison', 1, false, 100, repeat('a', 301));
    RAISE EXCEPTION 'A reason exceeding the length limit was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.update_admin_feature_flag(admin_id, 'provider_comparison', 1, false, 100, E'First\nsecond');
    RAISE EXCEPTION 'A multi-line reason was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.update_admin_feature_flag(admin_id, 'provider_comparison', 1, false, 100, U&'First\2028second');
    RAISE EXCEPTION 'A Unicode line separator was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.update_admin_feature_flag(admin_id, 'provider_comparison', 1, false, 100, U&'First\0085second');
    RAISE EXCEPTION 'A Unicode next-line control was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  pass := pass + 1;

  update_result := public.update_admin_feature_flag(admin_id, 'provider_comparison', 1, true, 100, 'Keep existing defaults');
  IF update_result IS DISTINCT FROM 'unchanged'
    OR NOT EXISTS (SELECT 1 FROM public.feature_flags WHERE id = flag_id AND is_enabled IS NULL
      AND rollout_percentage IS NULL AND revision = 1)
    OR EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'feature_flag' AND entity_id = flag_id) THEN
    RAISE EXCEPTION 'No change to the effective legacy defaults should leave the existing row and audit log intact';
  END IF;
  pass := pass + 1;

  IF public.update_admin_feature_flag(admin_id, 'provider_comparison', 1, true, 30, '  Trial rollout  ')
      IS DISTINCT FROM 'updated' THEN
    RAISE EXCEPTION 'An admin could not save a rollout';
  END IF;
  IF public.update_admin_feature_flag(admin_id, 'provider_comparison', 1, true, 30, 'Retry')
      IS DISTINCT FROM 'unchanged'
    OR public.update_admin_feature_flag(admin_id, 'provider_comparison', 1, false, 100, 'Stale edit')
      IS DISTINCT FROM 'stale'
    OR NOT EXISTS (SELECT 1 FROM public.feature_flags WHERE id = flag_id AND is_enabled IS TRUE
      AND rollout_percentage = 30 AND revision = 2) THEN
    RAISE EXCEPTION 'A retry or stale edit broke the saved rollout';
  END IF;
  SELECT count(*) INTO audit_count FROM public.audit_log
  WHERE entity_type = 'feature_flag' AND entity_id = flag_id AND action = 'feature_flag_updated';
  SELECT details INTO STRICT event_details FROM public.audit_log
  WHERE entity_type = 'feature_flag' AND entity_id = flag_id AND action = 'feature_flag_updated'
    AND user_id = admin_id AND user_role = 'admin';
  IF audit_count <> 1 OR event_details <> jsonb_build_object('previous_enabled', true, 'previous_rollout', 100,
    'enabled', true, 'rollout', 30, 'reason', 'Trial rollout') THEN
    RAISE EXCEPTION 'Rollout audit duplicated the edit or exposed extra data';
  END IF;
  pass := pass + 1;

  update_result := public.update_admin_feature_flag(admin_id, 'provider_comparison', 2, false, 30, 'Pause rollout');
  IF update_result IS DISTINCT FROM 'updated'
    OR NOT EXISTS (SELECT 1 FROM public.feature_flags WHERE id = flag_id AND is_enabled IS FALSE
      AND rollout_percentage = 30 AND revision = 3) THEN
    RAISE EXCEPTION 'Turning a release off replaced its configured rollout';
  END IF;
  update_result := public.update_admin_feature_flag(admin_id, 'provider_comparison', 3, true, 0, 'Enable with empty audience');
  IF update_result IS DISTINCT FROM 'updated'
    OR NOT EXISTS (SELECT 1 FROM public.feature_flags WHERE id = flag_id AND is_enabled IS TRUE
      AND rollout_percentage = 0 AND revision = 4) THEN
    RAISE EXCEPTION 'Zero rollout did not remain a valid saved threshold';
  END IF;
  pass := pass + 1;

  PERFORM public.revoke_admin_role(admin_id, 'Flag test fixture');
  BEGIN
    PERFORM public.update_admin_feature_flag(admin_id, 'provider_comparison', 4, true, 100, 'Revoked');
    RAISE EXCEPTION 'A revoked admin edited the rollout';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  IF NOT EXISTS (SELECT 1 FROM public.feature_flags WHERE id = flag_id
    AND enabled_for_user_ids = old_user_targeting AND enabled_for_provider_ids = old_provider_targeting
    AND is_enabled IS TRUE AND rollout_percentage = 0 AND revision = 4)
    OR NOT EXISTS (SELECT 1 FROM public.feature_flags WHERE flag_key = 'feature_test_legacy'
      AND is_enabled IS FALSE AND rollout_percentage = 40 AND enabled_for_user_ids = old_user_targeting
      AND revision = 1)
    OR (SELECT count(*) FROM public.audit_log WHERE entity_type = 'feature_flag'
      AND entity_id = flag_id AND action = 'feature_flag_updated') <> 3 THEN
    RAISE EXCEPTION 'Legacy targeting changed, unauthorized operation succeeded or expected audit events were lost';
  END IF;
  pass := pass + 1;

  RAISE EXCEPTION 'ADMIN_FEATURE_FLAGS_RESULT pass=% fail=0', pass;
END;
$$;
