BEGIN;

CREATE INDEX IF NOT EXISTS lease_messages_sent_export_idx
  ON lease_conversations_private.messages (sender_id, sent_at DESC, id);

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
    ) entry),
    'resident_message_preferences', (SELECT jsonb_build_object('lease_messaging_enabled', lease_messaging_enabled)
      FROM public.landlord_settings WHERE landlord_id = p_user_id),
    'sent_lease_messages', (SELECT public.account_export_checked(jsonb_agg(jsonb_build_object(
      'sent_at', entry.sent_at, 'sender_role', entry.sender
    ) ORDER BY entry.sent_at DESC, entry.id)) FROM (
      SELECT id, sent_at, sender FROM lease_conversations_private.messages
      WHERE sender_id = p_user_id
        AND sent_at > statement_timestamp() - interval '4320 hours'
        AND (p_start IS NULL OR sent_at >= p_start) AND (p_until IS NULL OR sent_at < p_until)
      ORDER BY sent_at DESC, id LIMIT 2001
    ) entry)
  );
$$;

REVOKE ALL ON FUNCTION public.account_export_profile(uuid, timestamptz, timestamptz)
FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
