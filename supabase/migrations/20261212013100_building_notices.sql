-- Walled off from general notifications: a notice is scoped to a building
-- and checked against a resident's current lease when it is opened.
BEGIN;

CREATE SCHEMA IF NOT EXISTS building_notices_private;
REVOKE ALL ON SCHEMA building_notices_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS building_notices_private.notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  building_id uuid NOT NULL REFERENCES public.buildings(id) ON DELETE CASCADE,
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  request_key uuid NOT NULL,
  request_digest bytea NOT NULL CHECK (octet_length(request_digest) = 32),
  title text CHECK (char_length(title) BETWEEN 1 AND 80 AND title !~ '[[:cntrl:]]'),
  body text CHECK (char_length(body) BETWEEN 1 AND 1000),
  published_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  withdrawn_at timestamptz,
  UNIQUE (landlord_id, request_key),
  CHECK (isfinite(published_at) AND expires_at = published_at + interval '720 hours'),
  CHECK ((title IS NULL) = (body IS NULL)),
  CHECK (withdrawn_at IS NULL OR (withdrawn_at >= published_at AND title IS NULL AND body IS NULL))
);

ALTER TABLE building_notices_private.notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON building_notices_private.notices FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS building_notices_scope_recent_idx
  ON building_notices_private.notices (building_id, landlord_id, published_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS building_notices_retention_idx
  ON building_notices_private.notices (published_at, id);
CREATE INDEX IF NOT EXISTS building_notices_unscrubbed_idx
  ON building_notices_private.notices (expires_at, id) WHERE title IS NOT NULL;

CREATE OR REPLACE FUNCTION building_notices_private.lock_owned_building(p_actor uuid, p_property_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $lock$
BEGIN
  -- Keep role revocation, privacy erasure and owner changes ordered with a write.
  PERFORM 1 FROM public.profiles p WHERE p.id = p_actor FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM public.user_roles r
    WHERE r.user_id = p_actor AND r.role = 'landlord' AND r.is_active IS TRUE FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM auth.users a WHERE a.id = p_actor FOR SHARE;
  IF NOT FOUND OR NOT public.tenant_account_owner_active(p_actor) THEN RETURN false; END IF;

  PERFORM 1 FROM public.buildings b WHERE b.id = p_property_id AND b.landlord_id = p_actor FOR SHARE;
  RETURN FOUND;
END;
$lock$;

CREATE OR REPLACE FUNCTION public.publish_building_notice(
  p_actor uuid, p_property_id uuid, p_request_key uuid, p_title text, p_body text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $publish$
DECLARE
  clean_title text := btrim(p_title, E' \t\n\r\f\013');
  clean_body text := btrim(replace(replace(p_body, E'\r\n', E'\n'), E'\r', E'\n'), E' \t\n\f\013');
  digest bytea;
  existing building_notices_private.notices%ROWTYPE;
  published timestamptz;
  new_id uuid;
BEGIN
  IF NOT building_notices_private.lock_owned_building(p_actor, p_property_id) THEN
    RETURN jsonb_build_object('outcome', 'not_available');
  END IF;
  IF p_request_key IS NULL THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;

  digest := sha256(convert_to(jsonb_build_array(p_property_id, clean_title, clean_body)::text, 'UTF8'));
  PERFORM pg_advisory_xact_lock(hashtext('mitasafi:building-notice'), hashtext(p_actor::text || ':' || p_request_key::text));
  SELECT * INTO existing FROM building_notices_private.notices n
    WHERE n.landlord_id = p_actor AND n.request_key = p_request_key FOR UPDATE;
  IF FOUND THEN
    IF existing.request_digest IS DISTINCT FROM digest THEN
      RETURN jsonb_build_object('outcome', 'conflict');
    END IF;
    RETURN jsonb_build_object('outcome', 'existing', 'notice_id', existing.id);
  END IF;

  IF clean_title IS NULL OR char_length(clean_title) NOT BETWEEN 1 AND 80 OR clean_title ~ '[[:cntrl:]]'
    OR clean_body IS NULL OR char_length(clean_body) NOT BETWEEN 1 AND 1000
    OR replace(replace(clean_body, E'\n', ''), E'\t', '') ~ '[[:cntrl:]]'
  THEN
    RETURN jsonb_build_object('outcome', 'invalid');
  END IF;

  published := clock_timestamp();
  INSERT INTO building_notices_private.notices (
    building_id, landlord_id, request_key, request_digest, title, body, published_at, expires_at
  ) VALUES (
    p_property_id, p_actor, p_request_key, digest, clean_title, clean_body,
    published, published + interval '720 hours'
  ) RETURNING id INTO new_id;
  RETURN jsonb_build_object('outcome', 'published', 'notice_id', new_id);
END;
$publish$;

CREATE OR REPLACE FUNCTION public.withdraw_building_notice(
  p_actor uuid, p_property_id uuid, p_notice_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $withdraw$
DECLARE
  previous_withdrawal timestamptz;
BEGIN
  IF NOT building_notices_private.lock_owned_building(p_actor, p_property_id) THEN
    RETURN jsonb_build_object('outcome', 'not_available');
  END IF;

  SELECT n.withdrawn_at INTO previous_withdrawal FROM building_notices_private.notices n
    WHERE n.id = p_notice_id AND n.building_id = p_property_id AND n.landlord_id = p_actor
    FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;
  IF previous_withdrawal IS NULL THEN
    UPDATE building_notices_private.notices SET title = NULL, body = NULL,
      withdrawn_at = greatest(clock_timestamp(), published_at)
      WHERE id = p_notice_id;
  END IF;
  RETURN jsonb_build_object('outcome', 'withdrawn', 'notice_id', p_notice_id);
END;
$withdraw$;

CREATE OR REPLACE FUNCTION public.list_building_notices_for_owner(
  p_actor uuid, p_property_id uuid, p_before_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $owner$
DECLARE
  as_of timestamptz := statement_timestamp();
  cursor_time timestamptz;
  next_id uuid;
  records jsonb;
BEGIN
  IF NOT public.tenant_account_owner_active(p_actor) OR NOT EXISTS (
    SELECT 1 FROM public.buildings b WHERE b.id = p_property_id AND b.landlord_id = p_actor
  ) THEN
    RETURN jsonb_build_object('outcome', 'not_available');
  END IF;

  SELECT n.published_at INTO cursor_time FROM building_notices_private.notices n
    WHERE n.id = p_before_id AND n.building_id = p_property_id AND n.landlord_id = p_actor;

  WITH windowed AS MATERIALIZED (
    SELECT n.id, n.title, n.body, n.published_at, n.expires_at, n.withdrawn_at
    FROM building_notices_private.notices n
    WHERE n.building_id = p_property_id AND n.landlord_id = p_actor
      AND n.published_at > as_of - interval '2160 hours'
      AND (cursor_time IS NULL OR (n.published_at, n.id) < (cursor_time, p_before_id))
    ORDER BY n.published_at DESC, n.id DESC
    LIMIT 51
  ), page AS MATERIALIZED (
    SELECT * FROM windowed ORDER BY published_at DESC, id DESC LIMIT 50
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', receipt.id,
    'title', CASE WHEN receipt.expires_at > as_of AND receipt.withdrawn_at IS NULL THEN receipt.title END,
    'body', CASE WHEN receipt.expires_at > as_of AND receipt.withdrawn_at IS NULL THEN receipt.body END,
    'published_at', receipt.published_at, 'expires_at', receipt.expires_at,
    'withdrawn_at', receipt.withdrawn_at
  ) ORDER BY receipt.published_at DESC, receipt.id DESC), '[]'::jsonb),
    CASE WHEN (SELECT count(*) FROM windowed) > 50 THEN
      (SELECT id FROM page ORDER BY published_at, id LIMIT 1)
    END
  INTO records, next_id
  FROM page AS receipt;

  RETURN jsonb_build_object('outcome', 'ok', 'notices', records, 'next_notice_id', next_id);
END;
$owner$;

CREATE OR REPLACE FUNCTION public.list_building_notices_for_resident(
  p_actor uuid, p_lease_id uuid, p_before_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $resident$
DECLARE
  as_of timestamptz := statement_timestamp();
  local_day date := (as_of AT TIME ZONE 'Africa/Nairobi')::date;
  property_id uuid;
  owner_id uuid;
  building_name text;
  unit_label text;
  cursor_time timestamptz;
  next_id uuid;
  records jsonb;
BEGIN
  -- Resolve the audience from one currently active linked lease and its exact
  -- unit/building. A lease for another home never widens this query.
  SELECT b.id, b.landlord_id, b.name, u.unit_number INTO property_id, owner_id, building_name, unit_label
  FROM public.leases l
  JOIN public.tenants t ON t.id = l.tenant_id AND t.created_by = l.landlord_id
    AND t.user_id = p_actor AND t.status IS DISTINCT FROM 'blacklisted'
  JOIN public.units u ON u.id = l.unit_id AND u.landlord_id = l.landlord_id
  JOIN public.buildings b ON b.id = u.building_id AND b.landlord_id = l.landlord_id
  WHERE l.id = p_lease_id AND l.status = 'active'
    AND l.start_date <= local_day AND (l.end_date IS NULL OR l.end_date >= local_day)
    AND public.rent_notice_actor_active(p_actor);
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_available'); END IF;

  -- An in-scope cursor can become inactive between requests. Use its position,
  -- but only include notices that are still visible in the response.
  SELECT n.published_at INTO cursor_time FROM building_notices_private.notices n
    WHERE n.id = p_before_id AND n.building_id = property_id AND n.landlord_id = owner_id;

  WITH windowed AS MATERIALIZED (
    SELECT n.id, n.title, n.body, n.published_at, n.expires_at, n.withdrawn_at
    FROM building_notices_private.notices n
    WHERE n.building_id = property_id AND n.landlord_id = owner_id
      AND n.withdrawn_at IS NULL AND n.title IS NOT NULL AND n.expires_at > as_of
      AND public.tenant_account_owner_active(owner_id)
      AND (cursor_time IS NULL OR (n.published_at, n.id) < (cursor_time, p_before_id))
    ORDER BY n.published_at DESC, n.id DESC
    LIMIT 51
  ), page AS MATERIALIZED (
    SELECT * FROM windowed ORDER BY published_at DESC, id DESC LIMIT 50
  )
  SELECT coalesce(jsonb_agg(to_jsonb(notice) ORDER BY notice.published_at DESC, notice.id DESC), '[]'::jsonb),
    CASE WHEN (SELECT count(*) FROM windowed) > 50 THEN
      (SELECT id FROM page ORDER BY published_at, id LIMIT 1)
    END
  INTO records, next_id
  FROM page AS notice;

  RETURN jsonb_build_object('outcome', 'ok', 'building_name', building_name,
    'unit_label', unit_label, 'notices', records, 'next_notice_id', next_id);
END;
$resident$;

CREATE OR REPLACE FUNCTION building_notices_private.scrub_on_owner_change()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $transfer$
BEGIN
  UPDATE building_notices_private.notices n SET title = NULL, body = NULL,
    withdrawn_at = greatest(clock_timestamp(), n.published_at)
    WHERE n.building_id = OLD.id AND n.landlord_id IS DISTINCT FROM NEW.landlord_id AND n.withdrawn_at IS NULL;
  RETURN NEW;
END;
$transfer$;

DROP TRIGGER IF EXISTS scrub_building_notices_on_owner_change ON public.buildings;
CREATE TRIGGER scrub_building_notices_on_owner_change
  AFTER UPDATE OF landlord_id ON public.buildings FOR EACH ROW
  WHEN (OLD.landlord_id IS DISTINCT FROM NEW.landlord_id)
  EXECUTE FUNCTION building_notices_private.scrub_on_owner_change();

CREATE OR REPLACE FUNCTION building_notices_private.scrub_on_landlord_erasure()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $erase$
BEGIN
  UPDATE building_notices_private.notices n SET title = NULL, body = NULL,
    withdrawn_at = greatest(clock_timestamp(), n.published_at)
    WHERE n.landlord_id = NEW.id AND n.withdrawn_at IS NULL;
  RETURN NEW;
END;
$erase$;

DROP TRIGGER IF EXISTS scrub_building_notices_on_landlord_erasure ON public.profiles;
CREATE TRIGGER scrub_building_notices_on_landlord_erasure
  AFTER UPDATE OF email, metadata ON public.profiles FOR EACH ROW
  WHEN (
    (NEW.metadata->>'erased_at' IS NOT NULL OR coalesce(NEW.email LIKE '%@erased.invalid', false))
    AND OLD.metadata->>'erased_at' IS NULL AND coalesce(OLD.email NOT LIKE '%@erased.invalid', true)
  )
  EXECUTE FUNCTION building_notices_private.scrub_on_landlord_erasure();

CREATE OR REPLACE FUNCTION public.prune_building_notices(p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $prune$
DECLARE
  as_of timestamptz := statement_timestamp();
  receipt_cutoff timestamptz := as_of - interval '2160 hours';
  candidate record;
  scrubbed integer := 0;
  deleted integer := 0;
  remaining boolean;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Choose between 1 and 500 building notices per prune.' USING ERRCODE = '22023';
  END IF;

  -- A shared batch bound covers both expired plaintext and old receipts.
  FOR candidate IN
    SELECT n.id, n.published_at FROM building_notices_private.notices n
    WHERE n.published_at <= receipt_cutoff OR (n.expires_at <= as_of AND n.title IS NOT NULL)
    ORDER BY (n.title IS NOT NULL) DESC, n.published_at, n.id
    LIMIT p_limit FOR UPDATE SKIP LOCKED
  LOOP
    IF candidate.published_at <= receipt_cutoff THEN
      DELETE FROM building_notices_private.notices n WHERE n.id = candidate.id;
      deleted := deleted + 1;
    ELSE
      UPDATE building_notices_private.notices n SET title = NULL, body = NULL WHERE n.id = candidate.id;
      scrubbed := scrubbed + 1;
    END IF;
  END LOOP;

  SELECT EXISTS (
    SELECT 1 FROM building_notices_private.notices n
    WHERE n.published_at <= receipt_cutoff OR (n.expires_at <= as_of AND n.title IS NOT NULL)
  ) INTO remaining;
  RETURN jsonb_build_object('processed', scrubbed + deleted, 'scrubbed', scrubbed,
    'deleted', deleted, 'remaining', remaining);
END;
$prune$;

REVOKE ALL ON FUNCTION
  building_notices_private.lock_owned_building(uuid, uuid),
  building_notices_private.scrub_on_owner_change(),
  building_notices_private.scrub_on_landlord_erasure()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION
  public.publish_building_notice(uuid, uuid, uuid, text, text),
  public.withdraw_building_notice(uuid, uuid, uuid),
  public.list_building_notices_for_owner(uuid, uuid, uuid),
  public.list_building_notices_for_resident(uuid, uuid, uuid),
  public.prune_building_notices(integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  public.publish_building_notice(uuid, uuid, uuid, text, text),
  public.withdraw_building_notice(uuid, uuid, uuid),
  public.list_building_notices_for_owner(uuid, uuid, uuid),
  public.list_building_notices_for_resident(uuid, uuid, uuid),
  public.prune_building_notices(integer)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
