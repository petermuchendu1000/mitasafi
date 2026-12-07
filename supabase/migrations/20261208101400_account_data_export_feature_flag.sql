-- Start closed, preserving a saved decision when this migration is replayed.
INSERT INTO public.feature_flags (flag_key, flag_name, description, is_enabled, rollout_percentage)
VALUES (
  'account_data_export',
  'Account data',
  'Lets signed-in users download their account data from Settings.',
  false,
  100
)
ON CONFLICT (flag_key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.update_admin_feature_flag(
  p_admin_id uuid,
  p_flag_key text,
  p_expected_revision integer,
  p_enabled boolean,
  p_rollout_percentage integer,
  p_reason text
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  flag public.feature_flags%ROWTYPE;
  previous_enabled boolean;
  previous_rollout integer;
  reason_text text;
BEGIN
  -- Serialize the edit with revocation of the operator's admin access.
  PERFORM 1 FROM public.user_roles AS role
  JOIN public.profiles AS profile ON profile.id = role.user_id
  WHERE role.user_id = p_admin_id AND role.role = 'admin' AND role.is_active IS TRUE
    AND profile.metadata->>'erased_at' IS NULL AND profile.email NOT LIKE '%@erased.invalid'
  FOR SHARE OF role;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  IF p_flag_key IS NULL OR p_flag_key NOT IN ('provider_comparison', 'account_data_export') THEN
    RETURN 'not_found';
  END IF;

  reason_text := regexp_replace(p_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  IF p_expected_revision IS NULL OR p_expected_revision < 1 OR p_enabled IS NULL
    OR p_rollout_percentage IS NULL OR p_rollout_percentage NOT BETWEEN 0 AND 100
    OR reason_text IS NULL OR char_length(reason_text) NOT BETWEEN 1 AND 300
    OR reason_text ~ '[[:cntrl:]]' OR reason_text ~ U&'[\007F-\009F]' OR strpos(reason_text, U&'\2028') > 0
    OR strpos(reason_text, U&'\2029') > 0 THEN
    RAISE EXCEPTION 'Provide a rollout from 0 to 100 and a one-line reason of up to 300 characters.'
      USING ERRCODE = '22023';
  END IF;

  IF p_flag_key = 'account_data_export' AND p_rollout_percentage <> 100 THEN
    RAISE EXCEPTION 'Account data can only be enabled or disabled for all accounts.'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO flag FROM public.feature_flags WHERE flag_key = p_flag_key FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  -- Match the active state exposed by each consumer, including old nulls.
  IF p_flag_key = 'account_data_export' THEN
    previous_enabled := flag.is_enabled IS TRUE AND flag.rollout_percentage IS NOT DISTINCT FROM 100;
    previous_rollout := 100;
  ELSE
    previous_enabled := coalesce(flag.is_enabled, true);
    previous_rollout := coalesce(flag.rollout_percentage, 100);
  END IF;

  IF previous_enabled = p_enabled AND previous_rollout = p_rollout_percentage THEN
    RETURN 'unchanged';
  END IF;
  IF flag.revision <> p_expected_revision THEN
    RETURN 'stale';
  END IF;

  UPDATE public.feature_flags
  SET is_enabled = p_enabled, rollout_percentage = p_rollout_percentage, revision = revision + 1
  WHERE id = flag.id;

  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id, details, created_at)
  VALUES (p_admin_id, 'admin', 'feature_flag_updated', 'feature_flag', flag.id, jsonb_build_object(
    'previous_enabled', previous_enabled,
    'previous_rollout', previous_rollout,
    'enabled', p_enabled,
    'rollout', p_rollout_percentage,
    'reason', reason_text
  ), clock_timestamp());

  RETURN 'updated';
END;
$$;

REVOKE ALL ON FUNCTION public.update_admin_feature_flag(uuid, text, integer, boolean, integer, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_admin_feature_flag(uuid, text, integer, boolean, integer, text)
  TO service_role;
