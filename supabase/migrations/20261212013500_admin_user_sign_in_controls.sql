-- Directory restrictions change only the target Auth row's banned_until field.
-- Current JWTs retain the lifetime enforced by the services accepting them.
CREATE OR REPLACE FUNCTION public.guard_admin_grant_sign_in_state()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  -- Share a per-account lock with sign-in controls without changing the role and
  -- profile row-lock order used by the privacy workflow.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 78741621));
  IF EXISTS (SELECT 1 FROM admin_account_private.admin_managed_sign_in_blocks AS block
    JOIN public.admin_user_account_rows(NEW.user_id) AS account ON account.id = block.user_id
    WHERE block.banned_until = account.banned_until AND block.banned_until > statement_timestamp())
  THEN
    RAISE EXCEPTION 'Restore the directory sign-in restriction before assigning an admin role'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_admin_grant_sign_in_state ON public.user_roles;
CREATE TRIGGER guard_admin_grant_sign_in_state
  BEFORE INSERT OR UPDATE OF role, is_active ON public.user_roles
  FOR EACH ROW WHEN (NEW.role = 'admin' AND NEW.is_active IS TRUE)
  EXECUTE FUNCTION public.guard_admin_grant_sign_in_state();

CREATE OR REPLACE FUNCTION public.purge_admin_user_case_text()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  DELETE FROM admin_account_private.admin_user_case_text WHERE user_id = NEW.id;
  DELETE FROM admin_account_private.admin_managed_sign_in_blocks WHERE user_id = NEW.id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS purge_admin_user_case_text ON public.profiles;
CREATE TRIGGER purge_admin_user_case_text
  AFTER UPDATE OF metadata, email ON public.profiles
  FOR EACH ROW WHEN (
    NEW.metadata->>'erased_at' IS NOT NULL OR NEW.email ILIKE '%@erased.invalid'
  )
  EXECUTE FUNCTION public.purge_admin_user_case_text();

CREATE OR REPLACE FUNCTION public.admin_record_user_case(
  p_admin uuid, p_user_id uuid, p_event text, p_note text, p_until timestamptz
) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  audit_id uuid;
BEGIN
  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id, details)
  VALUES (p_admin, 'admin', p_event, 'admin_user', p_user_id,
    jsonb_strip_nulls(jsonb_build_object('banned_until', p_until)))
  RETURNING id INTO audit_id;

  -- Keep free text outside retained audit records so erasure can remove it.
  INSERT INTO admin_account_private.admin_user_case_text (audit_id, user_id, note)
  VALUES (audit_id, p_user_id, p_note);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_manage_user_sign_in(
  p_admin uuid, p_user_id uuid, p_action text, p_days integer,
  p_expected_version timestamptz, p_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  target record;
  reason text := btrim(p_reason, E' \t\n');
  managed boolean;
  next_version timestamptz;
  affected bigint;
BEGIN
  IF NOT public.admin_user_directory_allowed(p_admin) THEN
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;
  IF p_user_id IS NULL OR p_action IS NULL OR p_action NOT IN ('block', 'restore')
    OR (p_action = 'block' AND (p_days IS NULL OR p_days NOT IN (1, 7, 30)))
    OR (p_action = 'restore' AND p_days IS NOT NULL)
    OR reason IS NULL OR reason !~ '[^[:space:]]' OR char_length(reason) > 500
    OR translate(reason, E'\t\n', '') ~ '[[:cntrl:]]'
  THEN
    RETURN jsonb_build_object('outcome', 'invalid');
  END IF;
  IF p_user_id = p_admin OR EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_user_id AND role = 'admin'
  ) THEN
    RETURN jsonb_build_object('outcome', 'protected');
  END IF;

  -- Take the locks in the same order as the privacy erasure transaction.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 78741621));
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  PERFORM 1 FROM auth.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR NOT public.admin_user_directory_allowed(p_admin) THEN
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;

  SELECT * INTO target FROM public.admin_user_account_rows(p_user_id);
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unavailable'); END IF;
  IF target.status IN ('erased', 'deletion_requested') OR EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_user_id AND role = 'admin'
  ) THEN
    RETURN jsonb_build_object('outcome', 'protected');
  END IF;
  IF NOT target.auth_present OR NOT target.auth_can_ban THEN
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;
  IF target.banned_until IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('outcome', 'stale');
  END IF;

  IF target.banned_until > clock_timestamp() THEN
    managed := EXISTS (
      SELECT 1 FROM admin_account_private.admin_managed_sign_in_blocks
      WHERE user_id = p_user_id AND banned_until = target.banned_until
    );
    IF NOT managed THEN RETURN jsonb_build_object('outcome', 'unmanaged'); END IF;
    IF p_action = 'block' THEN RETURN jsonb_build_object('outcome', 'stale'); END IF;
  ELSIF p_action = 'restore' THEN
    RETURN jsonb_build_object('outcome', 'stale');
  END IF;

  -- Expiring the ban keeps a new version after restore, so old forms remain stale.
  next_version := CASE WHEN p_action = 'block' THEN clock_timestamp() + make_interval(days => p_days)
    ELSE statement_timestamp() END;
  -- The Auth schema is vendor-managed. The minimal SQL fixture can omit this column.
  EXECUTE 'UPDATE auth.users SET banned_until = $1 WHERE id = $2 AND banned_until IS NOT DISTINCT FROM $3'
    USING next_version, p_user_id, p_expected_version;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RETURN jsonb_build_object('outcome', 'stale'); END IF;

  IF p_action = 'block' THEN
    INSERT INTO admin_account_private.admin_managed_sign_in_blocks (user_id, banned_until)
    VALUES (p_user_id, next_version)
    ON CONFLICT (user_id) DO UPDATE SET banned_until = EXCLUDED.banned_until;
  ELSE
    DELETE FROM admin_account_private.admin_managed_sign_in_blocks WHERE user_id = p_user_id;
  END IF;
  PERFORM public.admin_record_user_case(p_admin, p_user_id,
    CASE p_action WHEN 'block' THEN 'admin_user_sign_in_blocked' ELSE 'admin_user_sign_in_restored' END,
    reason, CASE p_action WHEN 'block' THEN next_version END);
  RETURN jsonb_build_object('outcome', 'ok');
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_note_user(p_admin uuid, p_user_id uuid, p_note text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  target record;
  note text := btrim(p_note, E' \t\n');
BEGIN
  IF NOT public.admin_user_directory_allowed(p_admin) THEN
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;
  IF p_user_id IS NULL OR note IS NULL OR note !~ '[^[:space:]]' OR char_length(note) > 500
    OR translate(note, E'\t\n', '') ~ '[[:cntrl:]]'
  THEN
    RETURN jsonb_build_object('outcome', 'invalid');
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  PERFORM 1 FROM auth.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR NOT public.admin_user_directory_allowed(p_admin) THEN
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;
  SELECT * INTO target FROM public.admin_user_account_rows(p_user_id);
  IF NOT FOUND OR NOT target.auth_present OR target.status NOT IN ('active', 'sign_in_blocked') THEN
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;
  PERFORM public.admin_record_user_case(p_admin, p_user_id, 'admin_user_note', note, NULL);
  RETURN jsonb_build_object('outcome', 'ok');
END;
$$;

REVOKE ALL ON FUNCTION public.guard_admin_grant_sign_in_state(),
  public.purge_admin_user_case_text(), public.admin_record_user_case(uuid, uuid, text, text, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_manage_user_sign_in(uuid, uuid, text, integer, timestamptz, text),
  public.admin_note_user(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_manage_user_sign_in(uuid, uuid, text, integer, timestamptz, text),
  public.admin_note_user(uuid, uuid, text) TO service_role;
