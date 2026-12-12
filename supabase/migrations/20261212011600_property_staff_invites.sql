-- Codes are scoped to one revision of one pending staff assignment. The
-- private store contains only a digest and the state needed for redemption.
CREATE TABLE IF NOT EXISTS staff_access_private.property_staff_invites (
  staff_id uuid PRIMARY KEY REFERENCES public.property_staff(id) ON DELETE CASCADE,
  staff_updated_at timestamptz NOT NULL,
  code_digest bytea NOT NULL UNIQUE CHECK (octet_length(code_digest) = 32),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > issued_at),
  claimed boolean NOT NULL DEFAULT false
);

REVOKE ALL ON TABLE staff_access_private.property_staff_invites
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION staff_access_private.invalidate_staff_invite()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- An actual write invalidates the code even when several changes share
  -- updated_at inside one transaction. A claim records its receipt after this.
  DELETE FROM staff_access_private.property_staff_invites WHERE staff_id = OLD.id;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION staff_access_private.invalidate_staff_invite()
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER property_staff_invalidate_invite
AFTER UPDATE ON public.property_staff
FOR EACH ROW EXECUTE FUNCTION staff_access_private.invalidate_staff_invite();

CREATE OR REPLACE FUNCTION staff_access_private.lock_inviting_landlord(p_landlord_id uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  PERFORM 1
  FROM public.landlord_settings AS setting
  JOIN public.user_roles AS role ON role.user_id = setting.landlord_id
    AND role.role = 'landlord' AND role.is_active IS TRUE
  WHERE setting.landlord_id = p_landlord_id AND setting.enable_staff_access IS TRUE
    AND public.rent_notice_actor_active(p_landlord_id)
  FOR SHARE OF setting, role;
  RETURN FOUND;
END;
$$;

-- A phone-only account can reach the claim form before it has a profile.
-- Use Supabase's current confirmed phone and apply the existing profile-aware
-- verified_account check after the code authorizes creating that profile.
CREATE OR REPLACE FUNCTION staff_access_private.confirmed_auth_phone(p_actor_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH account_record AS (
    SELECT to_jsonb(account) AS value FROM auth.users AS account WHERE account.id = p_actor_id
  )
  SELECT staff_access_private.phone_key(value->>'phone') FROM account_record
  WHERE value->>'deleted_at' IS NULL
    AND coalesce((value->>'banned_until')::timestamptz <= statement_timestamp(), true)
    AND isfinite((value->>'phone_confirmed_at')::timestamptz)
    AND (value->>'phone_confirmed_at')::timestamptz <= statement_timestamp();
$$;

REVOKE ALL ON FUNCTION staff_access_private.lock_inviting_landlord(uuid),
  staff_access_private.confirmed_auth_phone(uuid)
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.issue_property_staff_invite(
  p_actor_id uuid, p_staff_id uuid, p_expected_expires_at timestamptz
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  member public.property_staff%ROWTYPE;
  previous staff_access_private.property_staff_invites%ROWTYPE;
  current_expiry timestamptz;
  code text;
  issued timestamptz;
  expires timestamptz;
BEGIN
  IF p_actor_id IS NULL
    OR NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_actor_id::text, 0)) THEN
    RETURN jsonb_build_object('status', 'unavailable');
  END IF;

  SELECT * INTO member FROM public.property_staff
  WHERE id = p_staff_id AND landlord_id = p_actor_id FOR UPDATE;
  IF NOT FOUND OR NOT staff_access_private.lock_inviting_landlord(p_actor_id) THEN
    RETURN jsonb_build_object('status', 'unavailable');
  END IF;
  IF member.status <> 'invited' OR member.user_id IS NOT NULL
    OR staff_access_private.phone_key(member.phone) IS NULL THEN
    RETURN jsonb_build_object('status', CASE WHEN p_expected_expires_at IS NULL THEN 'unavailable' ELSE 'stale' END);
  END IF;

  SELECT * INTO previous FROM staff_access_private.property_staff_invites WHERE staff_id = member.id FOR UPDATE;
  issued := clock_timestamp();
  IF NOT previous.claimed AND previous.staff_updated_at = member.updated_at AND previous.expires_at > issued THEN
    current_expiry := previous.expires_at;
  END IF;
  -- The database compares the exact expiry sent with the rendered roster.
  -- NULL means the owner saw no current invitation and wants to create one.
  IF p_expected_expires_at IS DISTINCT FROM current_expiry THEN
    RETURN jsonb_build_object('status', 'stale');
  END IF;
  IF previous.issued_at > issued - interval '5 seconds' THEN
    RETURN jsonb_build_object('status', 'too_soon');
  END IF;

  code := upper(encode(extensions.gen_random_bytes(16), 'hex') COLLATE "C");
  expires := issued + interval '48 hours';
  INSERT INTO staff_access_private.property_staff_invites
    (staff_id, staff_updated_at, code_digest, issued_at, expires_at)
  VALUES (member.id, member.updated_at, sha256(convert_to(code, 'UTF8')), issued, expires)
  ON CONFLICT (staff_id) DO UPDATE SET
    staff_updated_at = excluded.staff_updated_at,
    code_digest = excluded.code_digest,
    issued_at = excluded.issued_at,
    expires_at = excluded.expires_at,
    claimed = false;

  RETURN jsonb_build_object('status', 'issued', 'code', code, 'expires_at', expires);
END;
$$;

CREATE OR REPLACE FUNCTION public.list_property_staff_invites(p_actor_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('staff_id', member.id, 'expires_at', invite.expires_at)
    ORDER BY invite.expires_at DESC, member.id), '[]'::jsonb)
  FROM staff_access_private.property_staff_invites AS invite
  JOIN public.property_staff AS member ON member.id = invite.staff_id
  JOIN public.landlord_settings AS setting ON setting.landlord_id = member.landlord_id
  WHERE member.landlord_id = p_actor_id AND public.tenant_account_owner_active(p_actor_id)
    AND setting.enable_staff_access IS TRUE AND member.status = 'invited' AND member.user_id IS NULL
    AND invite.staff_updated_at = member.updated_at AND NOT invite.claimed
    AND invite.expires_at > statement_timestamp();
$$;

CREATE OR REPLACE FUNCTION public.revoke_property_staff_invite(
  p_actor_id uuid, p_staff_id uuid, p_expected_expires_at timestamptz
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  member public.property_staff%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL
    OR NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_actor_id::text, 0))
    OR NOT public.tenant_account_owner_active(p_actor_id) THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  SELECT * INTO member FROM public.property_staff WHERE id = p_staff_id AND landlord_id = p_actor_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  IF member.status <> 'invited' OR member.user_id IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'stale');
  END IF;

  DELETE FROM staff_access_private.property_staff_invites
  WHERE staff_id = member.id AND NOT claimed AND staff_updated_at = member.updated_at
    AND expires_at = p_expected_expires_at AND expires_at > clock_timestamp();
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'stale'); END IF;
  RETURN jsonb_build_object('status', 'revoked');
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_property_staff_invite(p_actor_id uuid, p_code text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  invalid constant jsonb := '{"status":"invalid"}';
  phone_required constant jsonb := '{"status":"phone_required"}';
  normalized_code text;
  digest bytea;
  verified_phone text;
  target_id uuid;
  member public.property_staff%ROWTYPE;
  invite staff_access_private.property_staff_invites%ROWTYPE;
BEGIN
  IF p_actor_id IS NULL OR p_code IS NULL OR char_length(p_code) > 80
    OR NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_actor_id::text, 0)) THEN
    RETURN invalid;
  END IF;
  normalized_code := regexp_replace(upper(p_code COLLATE "C"), '[[:space:]-]', '', 'g');
  IF normalized_code COLLATE "C" !~ '^[0-9A-F]{32}$' THEN RETURN invalid; END IF;

  verified_phone := staff_access_private.confirmed_auth_phone(p_actor_id);
  IF verified_phone IS NULL THEN RETURN phone_required; END IF;

  digest := sha256(convert_to(normalized_code, 'UTF8'));
  SELECT staff_id INTO target_id FROM staff_access_private.property_staff_invites
  WHERE code_digest = digest AND expires_at > clock_timestamp();
  IF NOT FOUND THEN RETURN invalid; END IF;

  -- Use the roster lock before locking or changing the invite. Issuing,
  -- revoking and ordinary roster updates all use the same order.
  SELECT * INTO member FROM public.property_staff WHERE id = target_id FOR UPDATE;
  IF NOT FOUND OR p_actor_id = member.landlord_id
    OR staff_access_private.phone_key(member.phone) IS DISTINCT FROM verified_phone
    OR NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || member.landlord_id::text, 0))
    OR NOT staff_access_private.lock_inviting_landlord(member.landlord_id) THEN
    RETURN invalid;
  END IF;

  SELECT * INTO invite FROM staff_access_private.property_staff_invites
  WHERE staff_id = member.id AND code_digest = digest FOR UPDATE;
  IF NOT FOUND OR invite.staff_updated_at IS DISTINCT FROM member.updated_at THEN RETURN invalid; END IF;

  -- Serialize with a profile-less account's first claim as well as phone
  -- changes. The roleless profile insert and current proof are atomic.
  PERFORM 1 FROM auth.users WHERE id = p_actor_id FOR NO KEY UPDATE;
  verified_phone := staff_access_private.confirmed_auth_phone(p_actor_id);
  IF verified_phone IS NULL THEN RETURN phone_required; END IF;
  IF staff_access_private.phone_key(member.phone) IS DISTINCT FROM verified_phone
    OR invite.expires_at <= clock_timestamp() THEN RETURN invalid; END IF;

  IF invite.claimed THEN
    IF member.status = 'active' AND member.user_id = p_actor_id
      AND staff_access_private.verified_account(verified_phone) = p_actor_id THEN
      RETURN jsonb_build_object('status', 'linked', 'staff_id', member.id);
    END IF;
    RETURN invalid;
  END IF;
  IF member.status <> 'invited' OR member.user_id IS NOT NULL THEN RETURN invalid; END IF;

  BEGIN
    INSERT INTO public.profiles (id, email, phone)
    VALUES (p_actor_id, 'staff-' || p_actor_id::text || '@accounts.mitasafi.invalid', verified_phone)
    ON CONFLICT (id) DO NOTHING;

    DELETE FROM staff_access_private.property_staff_invites
    WHERE staff_id = member.id AND expires_at > clock_timestamp();
    IF NOT FOUND THEN RAISE SQLSTATE 'PMS01'; END IF;

    -- Keep E16 as the only authority for a unique, verified phone binding.
    UPDATE public.property_staff SET user_id = p_actor_id WHERE id = member.id
    RETURNING * INTO member;
    IF member.user_id IS DISTINCT FROM p_actor_id OR member.status <> 'active' THEN
      RAISE SQLSTATE 'PMS01';
    END IF;

    -- A short-lived receipt permits a retry by the same still-linked actor
    -- after a lost response. It cannot create access or extend the expiry.
    INSERT INTO staff_access_private.property_staff_invites
      (staff_id, staff_updated_at, code_digest, issued_at, expires_at, claimed)
    VALUES (member.id, member.updated_at, invite.code_digest, invite.issued_at, invite.expires_at, true);
  EXCEPTION WHEN SQLSTATE 'PMS01' OR invalid_authorization_specification THEN
    RETURN invalid;
  END;

  RETURN jsonb_build_object('status', 'linked', 'staff_id', member.id);
END;
$$;

REVOKE ALL ON FUNCTION public.issue_property_staff_invite(uuid, uuid, timestamptz),
  public.list_property_staff_invites(uuid), public.revoke_property_staff_invite(uuid, uuid, timestamptz),
  public.claim_property_staff_invite(uuid, text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.issue_property_staff_invite(uuid, uuid, timestamptz),
  public.list_property_staff_invites(uuid), public.revoke_property_staff_invite(uuid, uuid, timestamptz),
  public.claim_property_staff_invite(uuid, text) TO service_role;
