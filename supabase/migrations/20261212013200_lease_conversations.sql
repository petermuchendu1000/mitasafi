BEGIN;

ALTER TABLE public.landlord_settings
  ADD COLUMN IF NOT EXISTS lease_messaging_enabled boolean NOT NULL DEFAULT false;
-- INSERT is already granted on the table. UPDATE is granted per writable column.
GRANT UPDATE (lease_messaging_enabled) ON public.landlord_settings TO authenticated;

CREATE SCHEMA IF NOT EXISTS lease_conversations_private;
REVOKE ALL ON SCHEMA lease_conversations_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS lease_conversations_private.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES public.leases(id) ON DELETE CASCADE,
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  renter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  building_id uuid,
  sender text NOT NULL CHECK (sender IN ('owner', 'resident')),
  sender_id uuid GENERATED ALWAYS AS (CASE WHEN sender = 'owner' THEN landlord_id ELSE renter_id END) STORED,
  request_key uuid NOT NULL,
  request_digest bytea CHECK (octet_length(request_digest) = 32),
  body text CHECK (char_length(body) BETWEEN 1 AND 2000),
  sent_at timestamptz NOT NULL CHECK (isfinite(sent_at)),
  UNIQUE (sender_id, request_key),
  CHECK (landlord_id <> renter_id),
  CHECK (body IS NULL OR request_digest IS NOT NULL)
);

ALTER TABLE lease_conversations_private.messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON lease_conversations_private.messages FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS lease_messages_scope_recent_idx
  ON lease_conversations_private.messages (lease_id, sent_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS lease_messages_landlord_idx
  ON lease_conversations_private.messages (landlord_id);
CREATE INDEX IF NOT EXISTS lease_messages_renter_idx
  ON lease_conversations_private.messages (renter_id);
CREATE INDEX IF NOT EXISTS lease_messages_tenant_idx
  ON lease_conversations_private.messages (tenant_id) WHERE request_digest IS NOT NULL;
CREATE INDEX IF NOT EXISTS lease_messages_unit_idx
  ON lease_conversations_private.messages (unit_id) WHERE request_digest IS NOT NULL;
CREATE INDEX IF NOT EXISTS lease_messages_building_idx
  ON lease_conversations_private.messages (building_id) WHERE request_digest IS NOT NULL AND building_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS lease_messages_retention_idx
  ON lease_conversations_private.messages (sent_at, id) WHERE body IS NULL;
CREATE INDEX IF NOT EXISTS lease_messages_unscrubbed_idx
  ON lease_conversations_private.messages (sent_at, id) WHERE body IS NOT NULL;

CREATE OR REPLACE FUNCTION lease_conversations_private.current_scope(p_actor uuid, p_lease_id uuid)
RETURNS TABLE (
  landlord_id uuid, renter_id uuid, tenant_id uuid, unit_id uuid, building_id uuid,
  participant text, building_name text, unit_label text, can_send boolean
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $scope$
  SELECT lease.landlord_id, tenant.user_id, lease.tenant_id, lease.unit_id, unit.building_id,
    CASE WHEN p_actor = lease.landlord_id THEN 'owner' ELSE 'resident' END,
    building.name, unit.unit_number, coalesce(settings.lease_messaging_enabled, false)
  FROM public.leases AS lease
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = lease.landlord_id
  JOIN public.units AS unit ON unit.id = lease.unit_id AND unit.landlord_id = lease.landlord_id
    AND unit.building_id IS NOT DISTINCT FROM lease.building_id
  LEFT JOIN public.buildings AS building ON building.id = unit.building_id AND building.landlord_id = lease.landlord_id
  LEFT JOIN public.landlord_settings AS settings ON settings.landlord_id = lease.landlord_id
  WHERE lease.id = p_lease_id AND lease.status = 'active' AND lease.terminated_at IS NULL
    AND (unit.building_id IS NULL OR building.id IS NOT NULL)
    AND lease.start_date <= (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date
    AND (lease.end_date IS NULL OR lease.end_date >= (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date)
    AND tenant.status IS DISTINCT FROM 'blacklisted'
    AND tenant.user_id <> lease.landlord_id
    AND p_actor IN (lease.landlord_id, tenant.user_id)
    AND public.tenant_account_owner_active(lease.landlord_id)
    AND public.rent_notice_actor_active(tenant.user_id);
$scope$;

CREATE OR REPLACE FUNCTION public.read_lease_conversation(
  p_actor uuid, p_lease_id uuid, p_before_id uuid DEFAULT NULL, p_summary_only boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $read$
DECLARE
  scope record;
  cutoff timestamptz := statement_timestamp() - interval '2160 hours';
  before_time timestamptz;
  records jsonb := '[]'::jsonb;
  next_id uuid;
  has_messages boolean;
BEGIN
  SELECT * INTO scope FROM lease_conversations_private.current_scope(p_actor, p_lease_id);
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;

  IF p_before_id IS NOT NULL AND p_summary_only IS NOT TRUE THEN
    SELECT m.sent_at INTO before_time FROM lease_conversations_private.messages AS m
    WHERE m.id = p_before_id AND m.lease_id = p_lease_id
      AND (m.landlord_id, m.renter_id, m.tenant_id, m.unit_id) =
          (scope.landlord_id, scope.renter_id, scope.tenant_id, scope.unit_id)
      AND m.building_id IS NOT DISTINCT FROM scope.building_id
      AND m.body IS NOT NULL AND m.sent_at > cutoff;
  END IF;

  IF p_summary_only IS TRUE OR before_time IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM lease_conversations_private.messages AS m
      WHERE m.lease_id = p_lease_id
        AND (m.landlord_id, m.renter_id, m.tenant_id, m.unit_id) =
            (scope.landlord_id, scope.renter_id, scope.tenant_id, scope.unit_id)
        AND m.building_id IS NOT DISTINCT FROM scope.building_id
        AND m.body IS NOT NULL AND m.sent_at > cutoff
    ) INTO has_messages;
  END IF;

  IF p_summary_only IS NOT TRUE THEN
    WITH recent AS MATERIALIZED (
      SELECT m.id, m.body, m.sender, m.sent_at
      FROM lease_conversations_private.messages AS m
      WHERE m.lease_id = p_lease_id
        AND (m.landlord_id, m.renter_id, m.tenant_id, m.unit_id) =
            (scope.landlord_id, scope.renter_id, scope.tenant_id, scope.unit_id)
        AND m.building_id IS NOT DISTINCT FROM scope.building_id
        AND m.body IS NOT NULL AND m.sent_at > cutoff
        AND (before_time IS NULL OR (m.sent_at, m.id) < (before_time, p_before_id))
      ORDER BY m.sent_at DESC, m.id DESC
      LIMIT 51
    ), page AS (
      SELECT * FROM recent ORDER BY sent_at DESC, id DESC LIMIT 50
    )
    SELECT coalesce(
      jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body, 'sender', m.sender, 'sent_at', m.sent_at)
        ORDER BY m.sent_at DESC, m.id DESC), '[]'::jsonb),
      CASE WHEN (SELECT count(*) FROM recent) > 50
        THEN (SELECT id FROM page ORDER BY sent_at, id LIMIT 1)
      END
    INTO records, next_id
    FROM page AS m;
  END IF;

  RETURN jsonb_build_object('outcome', 'ok', 'participant', scope.participant,
    'building_name', scope.building_name, 'unit_label', scope.unit_label,
    'can_send', scope.can_send, 'has_messages', coalesce(has_messages, jsonb_array_length(records) > 0),
    'messages', records, 'next_message_id', next_id);
END;
$read$;

CREATE OR REPLACE FUNCTION public.send_lease_message(p_actor uuid, p_lease_id uuid, p_request_key uuid, p_body text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $send$
DECLARE
  initial_scope record;
  scope record;
  clean_body text;
  digest bytea;
  existing lease_conversations_private.messages%ROWTYPE;
  new_id uuid;
  recipient uuid;
  recipient_role text;
  action_url text;
  sent timestamptz;
  locked_accounts integer;
  messaging_enabled boolean;
BEGIN
  SELECT * INTO initial_scope FROM lease_conversations_private.current_scope(p_actor, p_lease_id);
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || initial_scope.landlord_id::text, 0))
    OR NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || initial_scope.renter_id::text, 0))
  THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
  IF p_request_key IS NULL THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;

  -- Keep each authorization row stable through the message and notification commit.
  -- A contending claim, unlink or property change can retry after its edit.
  BEGIN
    PERFORM 1 FROM public.leases WHERE id = p_lease_id FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
    PERFORM 1 FROM public.tenants WHERE id = initial_scope.tenant_id FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
    PERFORM 1 FROM public.units WHERE id = initial_scope.unit_id FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
    IF initial_scope.building_id IS NOT NULL THEN
      PERFORM 1 FROM public.buildings WHERE id = initial_scope.building_id FOR SHARE NOWAIT;
      IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
    END IF;
    PERFORM 1 FROM public.user_roles
      WHERE user_id = initial_scope.landlord_id AND role = 'landlord' AND is_active IS TRUE FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
    PERFORM 1 FROM public.profiles WHERE id IN (initial_scope.landlord_id, initial_scope.renter_id)
      ORDER BY id FOR SHARE NOWAIT;
    GET DIAGNOSTICS locked_accounts = ROW_COUNT;
    IF locked_accounts <> 2 THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
    PERFORM 1 FROM auth.users WHERE id IN (initial_scope.landlord_id, initial_scope.renter_id)
      ORDER BY id FOR SHARE NOWAIT;
    GET DIAGNOSTICS locked_accounts = ROW_COUNT;
    IF locked_accounts <> 2 THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
  EXCEPTION WHEN lock_not_available THEN
    RETURN jsonb_build_object('outcome', 'not_available');
  END;

  SELECT settings.lease_messaging_enabled INTO messaging_enabled
  FROM public.landlord_settings AS settings
  WHERE settings.landlord_id = initial_scope.landlord_id FOR SHARE;
  SELECT * INTO scope FROM lease_conversations_private.current_scope(p_actor, p_lease_id);
  IF NOT FOUND OR (scope.landlord_id, scope.renter_id, scope.tenant_id, scope.unit_id, scope.building_id)
    IS DISTINCT FROM (initial_scope.landlord_id, initial_scope.renter_id,
      initial_scope.tenant_id, initial_scope.unit_id, initial_scope.building_id)
  THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;

  clean_body := btrim(replace(replace(p_body, E'\r\n', E'\n'), E'\r', E'\n'), E' \t\n\f\013');
  digest := sha256(convert_to(jsonb_build_array(p_request_key, p_lease_id, scope.landlord_id,
    scope.renter_id, scope.tenant_id, scope.unit_id, scope.building_id, clean_body)::text, 'UTF8'));

  PERFORM pg_advisory_xact_lock(hashtext('mitasafi:lease-message'), hashtext(p_actor::text || ':' || p_request_key::text));
  SELECT * INTO existing FROM lease_conversations_private.messages AS m
    WHERE m.sender_id = p_actor AND m.request_key = p_request_key FOR UPDATE;
  IF FOUND THEN
    IF existing.request_digest IS DISTINCT FROM digest THEN RETURN jsonb_build_object('outcome', 'conflict'); END IF;
    RETURN jsonb_build_object('outcome', 'existing', 'message_id', existing.id);
  END IF;

  IF messaging_enabled IS NOT TRUE THEN RETURN jsonb_build_object('outcome', 'disabled'); END IF;
  IF clean_body IS NULL OR char_length(clean_body) NOT BETWEEN 1 AND 2000
    OR replace(replace(clean_body, E'\n', ''), E'\t', '') ~ '[[:cntrl:]]'
  THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;

  sent := clock_timestamp();
  INSERT INTO lease_conversations_private.messages (
    lease_id, landlord_id, renter_id, tenant_id, unit_id, building_id, sender, request_key, request_digest, body, sent_at
  ) VALUES (p_lease_id, scope.landlord_id, scope.renter_id, scope.tenant_id, scope.unit_id, scope.building_id,
    scope.participant, p_request_key, digest, clean_body, sent)
  RETURNING id INTO new_id;

  IF scope.participant = 'owner' THEN
    recipient := scope.renter_id;
    recipient_role := 'customer';
    action_url := '/dashboard/rent/messages/' || p_lease_id::text;
  ELSE
    recipient := scope.landlord_id;
    recipient_role := 'landlord';
    action_url := '/dashboard/landlord/leases/' || p_lease_id::text || '/messages';
  END IF;
  INSERT INTO public.notifications (
    user_id, user_role, type, title, message, entity_type, entity_id, action_url, in_app, email, sms, metadata
  ) VALUES (recipient, recipient_role, 'new_message', 'New lease message',
    'Open your lease conversation to read the message.', 'lease', p_lease_id, action_url, true, false, false,
    jsonb_build_object('event', 'lease_message'));

  RETURN jsonb_build_object('outcome', 'sent', 'message_id', new_id);
END;
$send$;

CREATE OR REPLACE FUNCTION lease_conversations_private.scrub_on_binding_change()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $change$
BEGIN
  -- Keep only a receipt when a lease or its counterparties are reassigned.
  CASE TG_TABLE_NAME
    WHEN 'leases' THEN
      UPDATE lease_conversations_private.messages SET body = NULL, request_digest = NULL
      WHERE lease_id = OLD.id AND request_digest IS NOT NULL;
    WHEN 'tenants' THEN
      UPDATE lease_conversations_private.messages SET body = NULL, request_digest = NULL
      WHERE tenant_id = OLD.id AND request_digest IS NOT NULL;
    WHEN 'units' THEN
      UPDATE lease_conversations_private.messages SET body = NULL, request_digest = NULL
      WHERE unit_id = OLD.id AND request_digest IS NOT NULL;
    WHEN 'buildings' THEN
      UPDATE lease_conversations_private.messages SET body = NULL, request_digest = NULL
      WHERE building_id = OLD.id AND request_digest IS NOT NULL;
  END CASE;
  RETURN NEW;
END;
$change$;

CREATE OR REPLACE TRIGGER scrub_lease_messages_on_lease_change
  AFTER UPDATE OF landlord_id, unit_id, tenant_id, building_id ON public.leases FOR EACH ROW
  WHEN ((OLD.landlord_id, OLD.unit_id, OLD.tenant_id, OLD.building_id)
    IS DISTINCT FROM (NEW.landlord_id, NEW.unit_id, NEW.tenant_id, NEW.building_id))
  EXECUTE FUNCTION lease_conversations_private.scrub_on_binding_change();
CREATE OR REPLACE TRIGGER scrub_lease_messages_on_tenant_relink
  AFTER UPDATE OF user_id, created_by ON public.tenants FOR EACH ROW
  WHEN ((OLD.user_id, OLD.created_by) IS DISTINCT FROM (NEW.user_id, NEW.created_by))
  EXECUTE FUNCTION lease_conversations_private.scrub_on_binding_change();
CREATE OR REPLACE TRIGGER scrub_lease_messages_on_unit_change
  AFTER UPDATE OF landlord_id, building_id ON public.units FOR EACH ROW
  WHEN ((OLD.landlord_id, OLD.building_id) IS DISTINCT FROM (NEW.landlord_id, NEW.building_id))
  EXECUTE FUNCTION lease_conversations_private.scrub_on_binding_change();
CREATE OR REPLACE TRIGGER scrub_lease_messages_on_building_transfer
  AFTER UPDATE OF landlord_id ON public.buildings FOR EACH ROW
  WHEN (OLD.landlord_id IS DISTINCT FROM NEW.landlord_id)
  EXECUTE FUNCTION lease_conversations_private.scrub_on_binding_change();

CREATE OR REPLACE FUNCTION lease_conversations_private.scrub_on_account_erasure()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $erase$
BEGIN
  UPDATE lease_conversations_private.messages SET body = NULL, request_digest = NULL
  WHERE (landlord_id = NEW.id OR renter_id = NEW.id) AND request_digest IS NOT NULL;
  RETURN NEW;
END;
$erase$;

CREATE OR REPLACE TRIGGER scrub_lease_messages_on_account_erasure
  AFTER UPDATE OF email, metadata ON public.profiles FOR EACH ROW
  WHEN (
    (NEW.metadata->>'erased_at' IS NOT NULL OR coalesce(NEW.email LIKE '%@erased.invalid', false))
    AND OLD.metadata->>'erased_at' IS NULL AND coalesce(OLD.email NOT LIKE '%@erased.invalid', true)
  )
  EXECUTE FUNCTION lease_conversations_private.scrub_on_account_erasure();

CREATE OR REPLACE FUNCTION public.prune_lease_messages(p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $prune$
DECLARE
  visible_cutoff timestamptz := statement_timestamp() - interval '2160 hours';
  receipt_cutoff timestamptz := statement_timestamp() - interval '4320 hours';
  candidate record;
  scrubbed integer := 0;
  deleted integer := 0;
  remaining boolean;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Choose between 1 and 500 lease messages per prune.' USING ERRCODE = '22023';
  END IF;
  FOR candidate IN
    WITH expired_content AS MATERIALIZED (
      SELECT m.id, m.sent_at FROM lease_conversations_private.messages AS m
      WHERE m.body IS NOT NULL AND m.sent_at <= visible_cutoff
      ORDER BY m.sent_at, m.id LIMIT p_limit FOR UPDATE SKIP LOCKED
    ), expired_receipts AS MATERIALIZED (
      SELECT m.id, m.sent_at FROM lease_conversations_private.messages AS m
      WHERE m.body IS NULL AND m.sent_at <= receipt_cutoff
      ORDER BY m.sent_at, m.id
      LIMIT (p_limit - (SELECT count(*) FROM expired_content)) FOR UPDATE SKIP LOCKED
    )
    SELECT * FROM expired_content
    UNION ALL
    SELECT * FROM expired_receipts
  LOOP
    IF candidate.sent_at <= receipt_cutoff THEN
      DELETE FROM lease_conversations_private.messages WHERE id = candidate.id;
      deleted := deleted + 1;
    ELSE
      UPDATE lease_conversations_private.messages SET body = NULL WHERE id = candidate.id;
      scrubbed := scrubbed + 1;
    END IF;
  END LOOP;
  remaining := EXISTS (
    SELECT 1 FROM lease_conversations_private.messages AS m
    WHERE m.body IS NOT NULL AND m.sent_at <= visible_cutoff
  ) OR EXISTS (
    SELECT 1 FROM lease_conversations_private.messages AS m
    WHERE m.body IS NULL AND m.sent_at <= receipt_cutoff
  );
  RETURN jsonb_build_object('processed', scrubbed + deleted, 'scrubbed', scrubbed,
    'deleted', deleted, 'remaining', remaining);
END;
$prune$;

REVOKE ALL ON FUNCTION
  lease_conversations_private.current_scope(uuid, uuid),
  lease_conversations_private.scrub_on_binding_change(),
  lease_conversations_private.scrub_on_account_erasure(),
  public.read_lease_conversation(uuid, uuid, uuid, boolean),
  public.send_lease_message(uuid, uuid, uuid, text),
  public.prune_lease_messages(integer)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.read_lease_conversation(uuid, uuid, uuid, boolean),
  public.send_lease_message(uuid, uuid, uuid, text),
  public.prune_lease_messages(integer)
TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
