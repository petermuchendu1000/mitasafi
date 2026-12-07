CREATE TABLE IF NOT EXISTS public.admin_system_announcements (
  id uuid PRIMARY KEY,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 1200),
  audience text NOT NULL CHECK (audience IN ('all', 'customer', 'provider', 'landlord', 'tenant')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  published_at timestamptz,
  archived_at timestamptz,
  recipient_count integer,
  CONSTRAINT system_announcement_recipient_count CHECK (
    (published_at IS NULL AND recipient_count IS NULL)
    OR (published_at IS NOT NULL AND recipient_count IS NOT NULL AND recipient_count > 0)
  ),
  CONSTRAINT system_announcement_lifecycle CHECK (
    (status = 'draft' AND published_at IS NULL AND archived_at IS NULL)
    OR (status = 'published' AND published_at IS NOT NULL AND archived_at IS NULL)
    OR (status = 'archived' AND archived_at IS NOT NULL)
  )
);

ALTER TABLE public.admin_system_announcements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_system_announcements FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.admin_system_announcements TO service_role;

CREATE INDEX IF NOT EXISTS system_announcements_updated_order
  ON public.admin_system_announcements (updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS system_announcements_status_order
  ON public.admin_system_announcements (status, updated_at DESC, id DESC);

-- Each account has one Notifications inbox. Use active roles and linked
-- tenancies to choose the audience; return at most one row per profile.
CREATE OR REPLACE FUNCTION public.system_announcement_recipients(p_audience text)
RETURNS TABLE (user_id uuid, user_role text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT profile.id,
    CASE
      WHEN p_audience <> 'all' THEN p_audience
      WHEN membership.provider THEN 'provider'
      WHEN membership.landlord THEN 'landlord'
      WHEN membership.tenant THEN 'tenant'
      ELSE 'customer'
    END
  FROM public.profiles AS profile
  CROSS JOIN LATERAL (
    SELECT COALESCE(bool_or(role.role = 'service_provider'), false) AS provider,
      COALESCE(bool_or(role.role = 'landlord'), false) AS landlord,
      COALESCE(bool_or(role.role = 'admin'), false) AS administrator,
      COALESCE(bool_or(role.role = 'tenant'), false) OR EXISTS (
        SELECT 1 FROM public.tenants AS tenant
        JOIN public.leases AS lease ON lease.tenant_id = tenant.id
        WHERE tenant.user_id = profile.id AND tenant.status = 'active'
          AND lease.status = 'active' AND lease.terminated_at IS NULL
          AND lease.start_date <= (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date
          AND (lease.end_date IS NULL OR lease.end_date >= (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date)
      ) AS tenant
    FROM public.user_roles AS role
    WHERE role.user_id = profile.id AND role.is_active IS TRUE
  ) AS membership
  WHERE profile.metadata->>'erased_at' IS NULL AND profile.email NOT LIKE '%@erased.invalid'
    AND CASE p_audience
      WHEN 'all' THEN NOT membership.administrator OR membership.provider OR membership.landlord OR membership.tenant
      WHEN 'provider' THEN membership.provider
      WHEN 'landlord' THEN membership.landlord
      WHEN 'tenant' THEN membership.tenant
      WHEN 'customer' THEN NOT (membership.provider OR membership.landlord OR membership.tenant OR membership.administrator)
      ELSE false
    END;
$$;

REVOKE ALL ON FUNCTION public.system_announcement_recipients(text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.preview_admin_announcement(p_admin_id uuid, p_audience text)
RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles AS role
    JOIN public.profiles AS profile ON profile.id = role.user_id
    WHERE role.user_id = p_admin_id AND role.role = 'admin' AND role.is_active IS TRUE
      AND profile.metadata->>'erased_at' IS NULL AND profile.email NOT LIKE '%@erased.invalid'
  ) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  IF p_audience IS NULL OR p_audience NOT IN ('all', 'customer', 'provider', 'landlord', 'tenant') THEN
    RAISE EXCEPTION 'Choose an announcement audience.' USING ERRCODE = '22023';
  END IF;

  RETURN (SELECT count(*)::integer FROM public.system_announcement_recipients(p_audience));
END;
$$;

CREATE OR REPLACE FUNCTION public.mutate_admin_announcement(
  p_admin_id uuid,
  p_action text,
  p_announcement_id uuid,
  p_title text DEFAULT NULL,
  p_message text DEFAULT NULL,
  p_audience text DEFAULT NULL,
  p_expected_updated_at timestamptz DEFAULT NULL,
  p_expected_recipient_count integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET plan_cache_mode = 'force_custom_plan'
AS $$
DECLARE
  announcement public.admin_system_announcements%ROWTYPE;
  title_text text;
  message_text text;
  actual_count integer;
  inserted_count integer;
  changed_at timestamptz;
  outcome text;
  edge_whitespace CONSTANT text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
BEGIN
  -- A concurrent admin revocation must happen entirely before or after this write.
  PERFORM 1 FROM public.user_roles AS role
    JOIN public.profiles AS profile ON profile.id = role.user_id
    WHERE role.user_id = p_admin_id AND role.role = 'admin' AND role.is_active IS TRUE
      AND profile.metadata->>'erased_at' IS NULL AND profile.email NOT LIKE '%@erased.invalid'
    FOR SHARE OF role;
  IF NOT FOUND THEN RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501'; END IF;

  IF p_announcement_id IS NULL OR p_action IS NULL OR p_action NOT IN ('create', 'edit', 'publish', 'archive')
    OR (p_action <> 'create' AND p_expected_updated_at IS NULL)
    OR (p_action = 'publish' AND (p_expected_recipient_count IS NULL OR p_expected_recipient_count < 0)) THEN
    RAISE EXCEPTION 'Choose an announcement and action.' USING ERRCODE = '22023';
  END IF;

  IF p_action IN ('create', 'edit') THEN
    title_text := btrim(p_title, edge_whitespace);
    message_text := btrim(replace(replace(p_message, E'\r\n', E'\n'), E'\r', E'\n'), edge_whitespace);
    IF title_text IS NULL OR message_text IS NULL OR char_length(title_text) NOT BETWEEN 1 AND 100
      OR char_length(message_text) NOT BETWEEN 1 AND 1200 OR title_text ~ U&'[\0001-\001F\007F-\009F\2028\2029]'
      OR translate(message_text, E'\n\t', '') ~ U&'[\0001-\001F\007F-\009F]'
      OR p_audience IS NULL OR p_audience NOT IN ('all', 'customer', 'provider', 'landlord', 'tenant') THEN
      RAISE EXCEPTION 'Enter a title, message and audience.' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_action = 'create' THEN
    changed_at := clock_timestamp();
    INSERT INTO public.admin_system_announcements (id, title, message, audience, created_at, updated_at)
    VALUES (p_announcement_id, title_text, message_text, p_audience, changed_at, changed_at)
    ON CONFLICT (id) DO NOTHING RETURNING * INTO announcement;
    IF FOUND THEN
      outcome := 'created';
    ELSE
      SELECT * INTO STRICT announcement FROM public.admin_system_announcements WHERE id = p_announcement_id;
      RETURN jsonb_build_object('outcome', CASE WHEN (announcement.title, announcement.message, announcement.audience)
        = (title_text, message_text, p_audience) THEN 'unchanged' ELSE 'stale' END, 'id', p_announcement_id);
    END IF;
  ELSE
    SELECT * INTO announcement FROM public.admin_system_announcements WHERE id = p_announcement_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found', 'id', p_announcement_id); END IF;

    -- A successful action whose response was lost can be retried safely.
    IF (p_action = 'publish' AND announcement.published_at IS NOT NULL)
      OR (p_action = 'archive' AND announcement.status = 'archived')
      OR (p_action = 'edit' AND announcement.status = 'draft'
        AND (announcement.title, announcement.message, announcement.audience) = (title_text, message_text, p_audience)) THEN
      RETURN jsonb_strip_nulls(jsonb_build_object('outcome', 'unchanged', 'id', p_announcement_id,
        'recipient_count', announcement.recipient_count));
    END IF;

    IF p_expected_updated_at IS DISTINCT FROM announcement.updated_at THEN
      RETURN jsonb_build_object('outcome', 'stale', 'id', p_announcement_id);
    END IF;

    IF p_action IN ('edit', 'publish') AND announcement.status <> 'draft' THEN
      RETURN jsonb_build_object('outcome', 'invalid_state', 'id', p_announcement_id);
    END IF;

    changed_at := GREATEST(clock_timestamp(), announcement.updated_at + interval '1 microsecond');
    IF p_action = 'edit' THEN
      UPDATE public.admin_system_announcements SET title = title_text, message = message_text,
        audience = p_audience, updated_at = changed_at WHERE id = p_announcement_id RETURNING * INTO announcement;
      outcome := 'updated';
    ELSIF p_action = 'archive' THEN
      -- Archiving organizes drafts and publication history. Delivered inbox rows remain intact.
      UPDATE public.admin_system_announcements SET status = 'archived', archived_at = changed_at,
        updated_at = changed_at WHERE id = p_announcement_id RETURNING * INTO announcement;
      outcome := 'archived';
    ELSE
      -- Count and insert from one snapshot. Recipient profile locks pair with
      -- erasure cleanup so the last writer cannot leave a notice on an erased account.
      WITH recipients AS MATERIALIZED (
        SELECT member.user_id, member.user_role FROM public.system_announcement_recipients(announcement.audience) AS member
        JOIN public.profiles AS profile ON profile.id = member.user_id
        WHERE profile.metadata->>'erased_at' IS NULL AND profile.email NOT LIKE '%@erased.invalid'
        ORDER BY profile.id FOR SHARE OF profile
      ), recipient_total AS (
        SELECT count(*)::integer AS count FROM recipients
      ), inserted AS (
        INSERT INTO public.notifications (user_id, user_role, type, title, message, in_app, email, sms, created_at, metadata)
        SELECT member.user_id, member.user_role, 'system_announcement', announcement.title,
          announcement.message, true, false, false, changed_at, jsonb_build_object('announcement_id', announcement.id)
        FROM recipients AS member CROSS JOIN recipient_total AS total
        WHERE total.count > 0 AND total.count = p_expected_recipient_count
        RETURNING id
      ) SELECT (SELECT count FROM recipient_total), (SELECT count(*)::integer FROM inserted)
        INTO actual_count, inserted_count;

      IF actual_count = 0 THEN
        RETURN jsonb_build_object('outcome', 'no_recipients', 'id', p_announcement_id, 'recipient_count', 0);
      ELSIF actual_count <> p_expected_recipient_count THEN
        RETURN jsonb_build_object('outcome', 'audience_changed', 'id', p_announcement_id, 'recipient_count', actual_count);
      ELSIF actual_count <> inserted_count THEN
        RAISE EXCEPTION 'The announcement could not be delivered.';
      END IF;

      UPDATE public.admin_system_announcements SET status = 'published', published_at = changed_at,
        recipient_count = inserted_count, updated_at = changed_at WHERE id = p_announcement_id RETURNING * INTO announcement;
      outcome := 'published';
    END IF;
  END IF;

  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id, details, created_at)
  VALUES (p_admin_id, 'admin', 'system_announcement_' || outcome, 'system_announcement', p_announcement_id,
    jsonb_strip_nulls(jsonb_build_object('audience', announcement.audience, 'recipient_count', announcement.recipient_count)), changed_at);

  RETURN jsonb_strip_nulls(jsonb_build_object('outcome', outcome, 'id', p_announcement_id,
    'recipient_count', announcement.recipient_count));
END;
$$;

REVOKE ALL ON FUNCTION public.preview_admin_announcement(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.preview_admin_announcement(uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.mutate_admin_announcement(uuid, text, uuid, text, text, text, timestamptz, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mutate_admin_announcement(uuid, text, uuid, text, text, text, timestamptz, integer) TO service_role;

-- Account erasure deletes notifications before tombstoning the profile. This
-- second, narrow pass catches announcements inserted in that interval.
CREATE OR REPLACE FUNCTION public.remove_erased_announcement_notifications()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.notifications WHERE user_id = NEW.id AND type = 'system_announcement'
    AND metadata ? 'announcement_id';
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_erased_announcement_notifications() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS remove_erased_announcement_notifications ON public.profiles;
CREATE TRIGGER remove_erased_announcement_notifications
  AFTER UPDATE OF email, metadata ON public.profiles FOR EACH ROW WHEN (
    NEW.metadata->>'erased_at' IS NOT NULL
    AND NEW.email = ('erased-' || replace(NEW.id::text, '-', '') || '@erased.invalid')
    AND (OLD.metadata->>'erased_at' IS NULL OR OLD.email IS DISTINCT FROM NEW.email)
  ) EXECUTE FUNCTION public.remove_erased_announcement_notifications();
