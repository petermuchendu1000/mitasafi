-- These functions are reached only through authenticated, same-account server
-- routes. The roles used by browser clients cannot execute them directly.
CREATE INDEX IF NOT EXISTS idx_booking_messages_sender_export
  ON public.booking_messages (sender_id, created_at DESC NULLS LAST, id);

CREATE OR REPLACE FUNCTION public.account_data_export_sections(p_user_id uuid)
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT ARRAY['account','customer'] ||
    CASE WHEN EXISTS (SELECT 1 FROM public.service_providers WHERE user_id = p_user_id)
      THEN ARRAY['provider'] ELSE '{}'::text[] END ||
    CASE WHEN EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = p_user_id AND role = 'landlord')
      OR EXISTS (SELECT 1 FROM public.buildings WHERE landlord_id = p_user_id)
      OR EXISTS (SELECT 1 FROM public.units WHERE landlord_id = p_user_id)
      OR EXISTS (SELECT 1 FROM public.listings WHERE landlord_id = p_user_id)
      OR EXISTS (SELECT 1 FROM public.landlord_settings WHERE landlord_id = p_user_id)
      THEN ARRAY['landlord'] ELSE '{}'::text[] END
  WHERE public.admin_audit_live_profile(p_user_id);
$$;

CREATE OR REPLACE FUNCTION public.account_export_profile(
  p_user_id uuid, p_start timestamptz, p_until timestamptz
) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'profile', (SELECT jsonb_build_object(
      'account_id', id, 'name', full_name, 'email', email, 'phone', phone,
      'created_at', created_at, 'updated_at', updated_at
    ) FROM public.profiles WHERE id = p_user_id),
    'roles', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'role', role, 'active', is_active, 'created_at', created_at
    ) ORDER BY role, created_at, id), '[]'::jsonb)
      FROM public.user_roles WHERE user_id = p_user_id AND role IN ('tenant','landlord','service_provider')),
    'preferences', (SELECT jsonb_build_object(
      'language', preferred_language, 'email_notifications', email_notifications,
      'sms_notifications', sms_notifications, 'push_notifications', push_notifications,
      'booking_updates', notify_booking_updates, 'messages', notify_messages,
      'promotions', notify_promotions, 'reviews', notify_reviews,
      'profile_public', show_profile_publicly, 'reviews_public', allow_reviews_publicly
    ) FROM public.user_preferences WHERE user_id = p_user_id),
    'notifications', (SELECT public.account_export_checked(jsonb_agg(jsonb_build_object(
      'received_at', entry.created_at, 'read_at', entry.read_at, 'is_read', entry.is_read
    ) ORDER BY entry.created_at DESC NULLS LAST, entry.id)) FROM (
      SELECT id, created_at, read_at, is_read FROM public.notifications WHERE user_id = p_user_id
        AND (p_start IS NULL OR created_at >= p_start) AND (p_until IS NULL OR created_at < p_until)
      ORDER BY created_at DESC NULLS LAST, id LIMIT 2001
    ) entry),
    'sent_messages', (SELECT public.account_export_checked(jsonb_agg(jsonb_build_object(
      'sent_at', entry.created_at, 'delivered_at', entry.delivered_at,
      'read_at', entry.read_at, 'has_attachment', entry.has_attachment
    ) ORDER BY entry.created_at DESC NULLS LAST, entry.id)) FROM (
      SELECT id, created_at, delivered_at, read_at, attachment_path IS NOT NULL AS has_attachment
      FROM public.booking_messages WHERE sender_id = p_user_id
        AND (p_start IS NULL OR created_at >= p_start) AND (p_until IS NULL OR created_at < p_until)
      ORDER BY created_at DESC NULLS LAST, id LIMIT 2001
    ) entry)
  );
$$;

CREATE OR REPLACE FUNCTION public.build_account_data_export(
  p_user_id uuid, p_sections text[], p_from date DEFAULT NULL, p_to date DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  available text[];
  start_at timestamptz;
  until_at timestamptz;
  data jsonb := '{}'::jsonb;
  result jsonb;
BEGIN
  IF p_sections IS NULL OR cardinality(p_sections) NOT BETWEEN 1 AND 4
    OR array_ndims(p_sections) <> 1 OR EXISTS (SELECT 1 FROM unnest(p_sections) AS value WHERE value IS NULL)
    OR cardinality(p_sections) <> (SELECT count(DISTINCT value) FROM unnest(p_sections) AS value)
    OR NOT (p_sections <@ ARRAY['account','customer','provider','landlord'])
    OR (p_from IS NOT NULL AND (NOT isfinite(p_from) OR p_from < DATE '0001-01-01'))
    OR (p_to IS NOT NULL AND (NOT isfinite(p_to) OR p_to > (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date))
    OR (p_from IS NOT NULL AND p_from > (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date)
    OR (p_to IS NOT NULL AND p_to < DATE '0001-01-01')
    OR p_from > p_to THEN
    RAISE EXCEPTION 'Invalid export sections or dates.' USING ERRCODE = '22023';
  END IF;

  available := public.account_data_export_sections(p_user_id);
  IF available IS NULL THEN RETURN NULL; END IF;
  IF NOT (p_sections <@ available) THEN
    RAISE EXCEPTION 'One or more export sections are unavailable.' USING ERRCODE = '22023';
  END IF;

  start_at := p_from::timestamp AT TIME ZONE 'Africa/Nairobi';
  until_at := (p_to + 1)::timestamp AT TIME ZONE 'Africa/Nairobi';

  IF 'account' = ANY(p_sections) THEN data := data || jsonb_build_object('account', public.account_export_profile(p_user_id, start_at, until_at)); END IF;
  IF 'customer' = ANY(p_sections) THEN data := data || jsonb_build_object('customer', public.account_export_customer(p_user_id, start_at, until_at)); END IF;
  IF 'provider' = ANY(p_sections) THEN data := data || jsonb_build_object('provider', public.account_export_provider(p_user_id, start_at, until_at)); END IF;
  IF 'landlord' = ANY(p_sections) THEN data := data || jsonb_build_object('landlord', public.account_export_landlord(p_user_id, start_at, until_at)); END IF;

  result := jsonb_build_object('format_version', 1, 'generated_at', statement_timestamp(),
    'activity_dates', jsonb_build_object('from', p_from, 'to', p_to, 'time_zone', 'Africa/Nairobi'),
    'sections', data);
  IF octet_length(result::text) > 5242880 THEN
    RAISE EXCEPTION 'The selected export is too large.' USING ERRCODE = '54000';
  END IF;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.account_data_export_sections(uuid),
  public.account_export_profile(uuid, timestamptz, timestamptz),
  public.build_account_data_export(uuid, text[], date, date)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.account_data_export_sections(uuid),
  public.build_account_data_export(uuid, text[], date, date) TO service_role;
