DO $$
DECLARE
  account_key constant text := 'account_data_export';
  admin_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  flag_id uuid;
  pass integer := 0;
BEGIN
  SELECT id INTO STRICT flag_id FROM public.feature_flags
  WHERE flag_key = account_key AND is_enabled IS FALSE AND rollout_percentage = 100 AND revision = 1;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES (admin_id, 'account-flag-admin@test.invalid'),
    (customer_id, 'account-flag-customer@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES (admin_id, 'account-flag-admin@test.invalid'),
    (customer_id, 'account-flag-customer@test.invalid');
  PERFORM public.grant_admin_role(admin_id, 'Account data flag fixture');

  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.update_admin_feature_flag(admin_id, account_key, 1, true, 100, 'Client attempt');
    RAISE EXCEPTION 'An authenticated client directly enabled Account data';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.update_admin_feature_flag(customer_id, account_key, 1, true, 100, 'Customer attempt');
    RAISE EXCEPTION 'An ordinary account enabled Account data';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  pass := pass + 1;

  BEGIN
    PERFORM public.update_admin_feature_flag(admin_id, account_key, 1, true, 50, 'Partial enable');
    RAISE EXCEPTION 'Partial rollout was accepted for the Account data switch';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.update_admin_feature_flag(admin_id, account_key, 1, false, 0, 'Partial pause');
    RAISE EXCEPTION 'A zero rollout replaced the Account data switch';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  pass := pass + 1;

  IF public.update_admin_feature_flag(admin_id, account_key, 1, true, 100, '  Open Account data  ')
    IS DISTINCT FROM 'updated' THEN
    RAISE EXCEPTION 'Admin could not enable Account data';
  END IF;
  IF public.update_admin_feature_flag(admin_id, account_key, 1, true, 100, 'Retry') IS DISTINCT FROM 'unchanged'
    OR public.update_admin_feature_flag(admin_id, account_key, 1, false, 100, 'Stale save') IS DISTINCT FROM 'stale'
    OR NOT EXISTS (SELECT 1 FROM public.feature_flags WHERE id = flag_id AND is_enabled IS TRUE
      AND rollout_percentage = 100 AND revision = 2) THEN
    RAISE EXCEPTION 'Retry, stale handling or the saved enabled state regressed';
  END IF;
  pass := pass + 1;

  IF public.update_admin_feature_flag(admin_id, account_key, 2, false, 100, 'Close Account data')
    IS DISTINCT FROM 'updated' THEN
    RAISE EXCEPTION 'Admin could not switch Account data back off';
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.feature_flags WHERE id = flag_id AND is_enabled IS FALSE
    AND rollout_percentage = 100 AND revision = 3)
    OR (SELECT count(*) FROM public.audit_log WHERE entity_type = 'feature_flag' AND entity_id = flag_id
      AND action = 'feature_flag_updated') <> 2
    OR NOT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'feature_flag' AND entity_id = flag_id
      AND action = 'feature_flag_updated' AND user_id = admin_id AND user_role = 'admin'
      AND details = jsonb_build_object('previous_enabled', false, 'previous_rollout', 100,
        'enabled', true, 'rollout', 100, 'reason', 'Open Account data'))
    OR NOT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'feature_flag' AND entity_id = flag_id
      AND action = 'feature_flag_updated' AND user_id = admin_id AND user_role = 'admin'
      AND details = jsonb_build_object('previous_enabled', true, 'previous_rollout', 100,
        'enabled', false, 'rollout', 100, 'reason', 'Close Account data')) THEN
    RAISE EXCEPTION 'The switch or its attributed audit history did not record both real changes';
  END IF;
  pass := pass + 1;

  UPDATE public.feature_flags SET is_enabled = true, rollout_percentage = NULL WHERE id = flag_id;
  SET LOCAL ROLE service_role;
  IF public.update_admin_feature_flag(admin_id, account_key, 3, true, 100, 'Restore full setting')
    IS DISTINCT FROM 'updated' THEN
    RAISE EXCEPTION 'An incomplete setting was treated as already enabled';
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.feature_flags WHERE id = flag_id AND is_enabled IS TRUE
    AND rollout_percentage = 100 AND revision = 4)
    OR NOT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'feature_flag' AND entity_id = flag_id
      AND action = 'feature_flag_updated' AND details->>'reason' = 'Restore full setting'
      AND details->>'previous_enabled' = 'false')
    OR NOT EXISTS (SELECT 1 FROM public.feature_flags WHERE flag_key = 'provider_comparison'
      AND is_enabled IS TRUE AND rollout_percentage = 100 AND revision = 1) THEN
    RAISE EXCEPTION 'Incomplete setting did not recover or the unrelated feature changed';
  END IF;
  pass := pass + 1;

  RAISE EXCEPTION 'ACCOUNT_DATA_EXPORT_FLAG_RESULT pass=% fail=0', pass;
END;
$$;
