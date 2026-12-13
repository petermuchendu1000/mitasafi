-- Service-only account directory. Auth-only identities can use these controls
-- before profile setup. These tables live outside the public application schema
-- and can cascade when Supabase deletes the Auth account.
CREATE SCHEMA IF NOT EXISTS admin_account_private;
REVOKE ALL ON SCHEMA admin_account_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS admin_account_private.admin_managed_sign_in_blocks (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  banned_until timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_account_private.admin_user_case_text (
  audit_id uuid PRIMARY KEY REFERENCES public.audit_log(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  note text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 500)
);
CREATE INDEX IF NOT EXISTS admin_user_case_text_user ON admin_account_private.admin_user_case_text (user_id);
ALTER TABLE admin_account_private.admin_managed_sign_in_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_account_private.admin_user_case_text ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON admin_account_private.admin_managed_sign_in_blocks, admin_account_private.admin_user_case_text
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_user_directory_allowed(p_admin uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT p_admin IS NOT NULL AND public.rent_notice_actor_active(p_admin) AND EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_admin AND role = 'admin' AND is_active IS TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_user_account_rows(p_user_id uuid)
RETURNS TABLE (
  id uuid, name text, email text, phone text, created_at timestamptz, status text,
  is_anonymous boolean, auth_present boolean, banned_until timestamptz, auth_can_ban boolean
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT COALESCE(account.id, profile.id),
    CASE WHEN NOT lifecycle.redact THEN NULLIF(btrim(profile.full_name), '') END,
    CASE WHEN NOT lifecycle.redact THEN COALESCE(
      CASE WHEN profile.email NOT ILIKE '%@accounts.mitasafi.invalid' THEN NULLIF(profile.email, '') END,
      NULLIF(account.email, '')
    ) END,
    CASE WHEN NOT lifecycle.redact THEN COALESCE(NULLIF(profile.phone, ''), NULLIF(auth_fields.data->>'phone', '')) END,
    COALESCE(account.created_at, profile.created_at),
    CASE
      WHEN lifecycle.erased THEN 'erased'
      WHEN NOT lifecycle.auth_present THEN 'auth_missing'
      WHEN profile.metadata->>'deletion_requested_at' IS NOT NULL THEN 'deletion_requested'
      WHEN auth_fields.banned_until > statement_timestamp() THEN 'sign_in_blocked'
      ELSE 'active'
    END,
    CASE WHEN lifecycle.redact THEN false ELSE COALESCE((auth_fields.data->>'is_anonymous')::boolean, false) END,
    lifecycle.auth_present,
    CASE WHEN NOT lifecycle.redact THEN auth_fields.banned_until END,
    auth_fields.data ? 'banned_until'
  FROM (SELECT * FROM auth.users WHERE p_user_id IS NULL OR id = p_user_id) AS account
  FULL JOIN (SELECT * FROM public.profiles WHERE p_user_id IS NULL OR id = p_user_id) AS profile
    ON profile.id = account.id
  CROSS JOIN LATERAL (
    SELECT to_jsonb(account) AS data, (to_jsonb(account)->>'banned_until')::timestamptz AS banned_until
  ) AS auth_fields
  CROSS JOIN LATERAL (
    SELECT flags.erased, flags.auth_present, flags.erased OR NOT flags.auth_present AS redact
    FROM (SELECT
      profile.metadata->>'erased_at' IS NOT NULL
        OR COALESCE(profile.email ILIKE '%@erased.invalid', false)
        OR COALESCE(account.email ILIKE '%@erased.invalid', false) AS erased,
      account.id IS NOT NULL AND auth_fields.data->>'deleted_at' IS NULL AS auth_present
    ) AS flags
  ) AS lifecycle
  WHERE COALESCE(account.id, profile.id) <> '00000000-0000-0000-0000-000000000000';
$$;

CREATE OR REPLACE FUNCTION public.admin_user_categories(p_user_id uuid)
RETURNS text[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN EXISTS (SELECT 1 FROM public.bookings WHERE customer_id = p_user_id)
      OR EXISTS (SELECT 1 FROM public.rental_applications WHERE applicant_id = p_user_id)
      OR EXISTS (SELECT 1 FROM public.saved_listings WHERE user_id = p_user_id)
      OR EXISTS (SELECT 1 FROM public.saved_providers WHERE user_id = p_user_id)
      OR EXISTS (SELECT 1 FROM public.search_alerts WHERE user_id = p_user_id) THEN 'customer' END,
    CASE WHEN linked.renter OR 'tenant' = ANY(roles.active) THEN 'renter' END,
    CASE WHEN 'landlord' = ANY(roles.active)
      OR EXISTS (SELECT 1 FROM public.buildings WHERE landlord_id = p_user_id) THEN 'landlord' END,
    CASE WHEN 'service_provider' = ANY(roles.active)
      OR EXISTS (SELECT 1 FROM public.service_providers WHERE user_id = p_user_id) THEN 'provider' END,
    CASE WHEN linked.staff THEN 'staff' END,
    CASE WHEN roles.admin THEN 'admin' END,
    CASE WHEN cardinality(roles.active) = 0 AND NOT linked.renter AND NOT linked.staff THEN 'unassigned' END
  ], NULL)
  FROM (SELECT
    COALESCE(array_agg(role) FILTER (WHERE is_active IS TRUE), ARRAY[]::text[]) AS active,
    COALESCE(bool_or(role = 'admin'), false) AS admin
    FROM public.user_roles WHERE user_id = p_user_id
  ) AS roles
  CROSS JOIN LATERAL (SELECT
    EXISTS (SELECT 1 FROM public.tenants WHERE user_id = p_user_id) AS renter,
    EXISTS (SELECT 1 FROM public.property_staff WHERE user_id = p_user_id) AS staff
  ) AS linked;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_users(
  p_admin uuid, p_query text, p_category text, p_status text, p_page integer
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  query text := lower(btrim(COALESCE(p_query, '')));
  category text := COALESCE(p_category, 'all');
  account_status text := COALESCE(p_status, 'all');
  page_number integer := COALESCE(p_page, 1);
  exact_id uuid;
  result jsonb;
BEGIN
  IF NOT public.admin_user_directory_allowed(p_admin)
    OR char_length(query) > 100 OR page_number NOT BETWEEN 1 AND 10000
    OR category NOT IN ('all', 'customer', 'renter', 'landlord', 'provider', 'staff', 'admin', 'unassigned')
    OR account_status NOT IN ('all', 'active', 'sign_in_blocked', 'deletion_requested', 'erased', 'auth_missing')
  THEN
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;
  IF query ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    exact_id := query::uuid;
  END IF;

  WITH matches AS (
    SELECT account.id, account.name, account.email, account.phone, account.created_at, account.status,
      classification.categories
    FROM public.admin_user_account_rows(exact_id) AS account
    CROSS JOIN LATERAL (SELECT public.admin_user_categories(account.id) AS categories) AS classification
    WHERE (account_status = 'all' OR account.status = account_status)
      AND (category = 'all' OR category = ANY(classification.categories))
      AND (query = '' OR query = account.id::text OR strpos(lower(account.name), query) > 0
        OR strpos(lower(account.email), query) > 0 OR strpos(lower(account.phone), query) > 0)
    ORDER BY account.created_at DESC NULLS LAST, account.id DESC
    LIMIT 26 OFFSET (page_number - 1) * 25
  ), numbered AS (
    SELECT *, row_number() OVER (ORDER BY created_at DESC NULLS LAST, id DESC) AS position FROM matches
  )
  SELECT jsonb_build_object('outcome', 'ok',
    'users', COALESCE(jsonb_agg(to_jsonb(numbered) - 'position' ORDER BY position)
      FILTER (WHERE position <= 25), '[]'::jsonb),
    'has_more', count(*) = 26) INTO result
  FROM numbered;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_get_user(p_admin uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  account record;
  managed boolean;
  restricted boolean;
  redact boolean;
  details jsonb;
BEGIN
  IF NOT public.admin_user_directory_allowed(p_admin) THEN
    RETURN jsonb_build_object('outcome', 'unavailable');
  END IF;
  IF p_user_id IS NULL THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  SELECT * INTO account FROM public.admin_user_account_rows(p_user_id);
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;

  managed := EXISTS (SELECT 1 FROM admin_account_private.admin_managed_sign_in_blocks AS block
    WHERE block.user_id = account.id AND block.banned_until = account.banned_until
      AND block.banned_until > statement_timestamp());
  restricted := COALESCE(account.banned_until > statement_timestamp(), false);
  redact := account.status IN ('erased', 'auth_missing');
  SELECT jsonb_build_object(
    'id', account.id, 'name', account.name, 'email', account.email, 'phone', account.phone,
    'created_at', account.created_at, 'status', account.status,
    'categories', public.admin_user_categories(account.id),
    'roles', (SELECT COALESCE(jsonb_agg(jsonb_build_object('name', role, 'active', is_active IS TRUE)
      ORDER BY role), '[]'::jsonb) FROM public.user_roles WHERE user_id = account.id),
    'is_anonymous', account.is_anonymous, 'auth_present', account.auth_present,
    'active_lease_count', (SELECT count(*) FROM public.tenants AS tenant
      JOIN public.leases AS lease ON lease.tenant_id = tenant.id AND lease.landlord_id = tenant.created_by
      WHERE tenant.user_id = account.id AND lease.status = 'active'
        AND lease.start_date <= (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date
        AND (lease.end_date IS NULL OR lease.end_date >= (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date)),
    'staff_assignment_count', (SELECT count(*) FROM public.property_staff WHERE user_id = account.id),
    'owned_building_count', (SELECT count(*) FROM public.buildings WHERE landlord_id = account.id),
    'provider', (SELECT jsonb_build_object('id', provider.id,
      'name', provider.business_name,
      'status', provider.account_status, 'status_version', provider.account_status_changed_at)
      FROM public.service_providers AS provider WHERE provider.user_id = account.id AND NOT redact),
    'ban_version', account.banned_until, 'ban_managed', managed,
    'can_change_sign_in', account.auth_can_ban AND account.id <> p_admin
      AND account.status IN ('active', 'sign_in_blocked') AND (NOT restricted OR managed)
      AND NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = account.id AND role = 'admin'),
    'history', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'kind', history.kind, 'at', history.created_at, 'note', history.note)
      ORDER BY history.created_at DESC, history.id DESC), '[]'::jsonb) FROM (
      SELECT log.id, log.created_at,
        CASE log.action WHEN 'admin_user_note' THEN 'note'
          WHEN 'admin_user_sign_in_blocked' THEN 'sign_in_blocked'
          WHEN 'admin_user_sign_in_restored' THEN 'sign_in_restored' END AS kind,
        CASE WHEN NOT redact THEN entry.note END AS note
      FROM public.audit_log AS log
      LEFT JOIN admin_account_private.admin_user_case_text AS entry ON entry.audit_id = log.id
      WHERE log.entity_type = 'admin_user' AND log.entity_id = account.id
        AND log.action IN ('admin_user_note', 'admin_user_sign_in_blocked', 'admin_user_sign_in_restored')
      ORDER BY log.created_at DESC, log.id DESC LIMIT 20
    ) AS history)
  ) INTO details;
  RETURN jsonb_build_object('outcome', 'ok', 'user', details);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_user_directory_allowed(uuid),
  public.admin_user_account_rows(uuid), public.admin_user_categories(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_list_users(uuid, text, text, text, integer),
  public.admin_get_user(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_users(uuid, text, text, text, integer),
  public.admin_get_user(uuid, uuid) TO service_role;
