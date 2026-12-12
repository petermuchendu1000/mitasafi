CREATE SCHEMA IF NOT EXISTS repair_media_private;
REVOKE ALL ON SCHEMA repair_media_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS repair_media_private.photos (
  request_id uuid NOT NULL REFERENCES public.maintenance_requests(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  uploader_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  payload_digest bytea NOT NULL CHECK (octet_length(payload_digest) = 32),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 1280),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 1280),
  jpeg bytea CHECK (octet_length(jpeg) BETWEEN 5 AND 393216),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  PRIMARY KEY (request_id, id),
  CHECK ((jpeg IS NULL) = (removed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS repair_photos_by_uploader ON repair_media_private.photos (uploader_id);
ALTER TABLE repair_media_private.photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON repair_media_private.photos FROM PUBLIC, anon, authenticated, service_role;

-- Check the same property/category and verified staff membership used by the
-- team workspace. A reporting renter must still have the exact lease link,
-- and a new account linked to the same lease cannot inherit private photos.
CREATE OR REPLACE FUNCTION repair_media_private.read_scope(p_actor_id uuid, p_request_id uuid)
RETURNS TABLE (renter_linked boolean, can_attach boolean, management_reader boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $scope$
  SELECT renter.linked,
         renter.linked
           AND lease.status = 'active'
           AND lease.start_date <= clock.today
           AND (lease.end_date IS NULL OR lease.end_date >= clock.today)
           AND coalesce(request.status, 'open') IN ('open', 'acknowledged', 'assigned', 'in_progress'),
         management.allowed
  FROM public.maintenance_requests AS request
  JOIN public.units AS unit ON unit.id = request.unit_id AND unit.landlord_id = request.landlord_id
  LEFT JOIN public.leases AS lease ON lease.id = request.lease_id
    AND lease.tenant_id = request.tenant_id AND lease.unit_id = request.unit_id
    AND lease.landlord_id = request.landlord_id AND lease.building_id IS NOT DISTINCT FROM unit.building_id
  CROSS JOIN LATERAL (
    SELECT (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date AS today
  ) AS clock
  CROSS JOIN LATERAL (
    SELECT lease.id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.tenants AS tenant
      WHERE tenant.id = request.tenant_id AND tenant.user_id = p_actor_id
        AND tenant.created_by = request.landlord_id AND tenant.status IS DISTINCT FROM 'blacklisted'
    ) AS linked
  ) AS renter
  CROSS JOIN LATERAL (
    SELECT (request.landlord_id = p_actor_id AND public.tenant_account_owner_active(p_actor_id))
      OR EXISTS (
        SELECT 1 FROM public.property_staff AS member
        JOIN LATERAL public.rent_notice_contact(p_actor_id, 'sms') AS verified
          ON verified.address = staff_access_private.phone_key(member.phone)
        WHERE member.user_id = p_actor_id AND member.status = 'active'
          AND member.landlord_id = request.landlord_id AND member.landlord_id <> p_actor_id
          AND member.access_maintenance IN ('all', 'view')
          AND (member.all_properties OR unit.building_id = ANY (member.building_ids))
          AND (member.maintenance_category_mode = 'all' OR request.category = ANY (member.maintenance_categories))
      ) AS allowed
  ) AS management
  WHERE request.id = p_request_id AND public.rent_notice_actor_active(p_actor_id)
    AND (unit.building_id IS NULL OR EXISTS (
      SELECT 1 FROM public.buildings AS building
      WHERE building.id = unit.building_id AND building.landlord_id = request.landlord_id
    ))
    AND (renter.linked OR management.allowed);
$scope$;
REVOKE ALL ON FUNCTION repair_media_private.read_scope(uuid,uuid)
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.list_repair_photos(p_actor_id uuid, p_request_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $list$
  SELECT coalesce((
    SELECT jsonb_build_object(
      'status', 'ok',
      'can_attach', scope.can_attach,
      'slots_remaining', CASE WHEN scope.can_attach THEN greatest(0, 3 - (
        SELECT count(*) FROM repair_media_private.photos AS photo
        WHERE photo.request_id = p_request_id AND photo.removed_at IS NULL
      )) ELSE 0 END,
      'photos', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', photo.id, 'width', photo.width, 'height', photo.height,
          'created_at', photo.created_at, 'can_remove', scope.renter_linked AND photo.uploader_id = p_actor_id
        ) ORDER BY photo.created_at, photo.id)
        FROM repair_media_private.photos AS photo
        WHERE photo.request_id = p_request_id AND photo.removed_at IS NULL
          AND (scope.management_reader OR photo.uploader_id = p_actor_id)
      ), '[]'::jsonb)
    )
    FROM repair_media_private.read_scope(p_actor_id,p_request_id) AS scope
  ), '{"status":"not_eligible"}'::jsonb);
$list$;

CREATE OR REPLACE FUNCTION public.get_repair_photo(p_actor_id uuid, p_request_id uuid, p_photo_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $read$
  SELECT replace(encode(photo.jpeg, 'base64'), E'\n', '')
  FROM repair_media_private.photos AS photo
  WHERE photo.request_id = p_request_id AND photo.id = p_photo_id
    AND photo.removed_at IS NULL
    AND EXISTS (
      SELECT 1 FROM repair_media_private.read_scope(p_actor_id,p_request_id) AS scope
      WHERE scope.management_reader OR photo.uploader_id = p_actor_id
    );
$read$;

CREATE OR REPLACE FUNCTION repair_media_private.lock_renter_scope(p_actor_id uuid, p_request_id uuid)
RETURNS TABLE (can_attach boolean)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $write_scope$
DECLARE
  request public.maintenance_requests%ROWTYPE;
  current_lease record;
  today date;
BEGIN
  IF p_actor_id IS NULL OR p_request_id IS NULL THEN RETURN; END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_actor_id::text, 0)) THEN
    RAISE lock_not_available;
  END IF;
  IF NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN; END IF;
  SELECT repair.* INTO request FROM public.maintenance_requests AS repair
  WHERE repair.id = p_request_id AND repair.lease_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM repair_media_private.read_scope(p_actor_id, p_request_id) AS scope WHERE scope.renter_linked)
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  -- The E21 helper locks the unit, lease and linked tenant. Keep the repair
  -- lock until the mutation finishes, including when the active count is zero.
  SELECT * INTO current_lease FROM repair_intake_private.lock_repair_scope(p_actor_id, request.lease_id);
  IF NOT FOUND OR current_lease.tenant_id IS DISTINCT FROM request.tenant_id
    OR current_lease.unit_id IS DISTINCT FROM request.unit_id
    OR current_lease.landlord_id IS DISTINCT FROM request.landlord_id
    OR NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN; END IF;
  today := (clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  RETURN QUERY SELECT (current_lease.status IS NOT DISTINCT FROM 'active'
    AND current_lease.start_date <= today AND (current_lease.end_date IS NULL OR current_lease.end_date >= today)
    AND coalesce(request.status, 'open') IN ('open', 'acknowledged', 'assigned', 'in_progress'));
END;
$write_scope$;
REVOKE ALL ON FUNCTION repair_media_private.lock_renter_scope(uuid,uuid)
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.add_repair_photo(
  p_actor_id uuid, p_request_id uuid, p_photo_id uuid, p_bytes_base64 text, p_width integer, p_height integer
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $write$
DECLARE
  can_attach boolean;
  body bytea;
  digest bytea;
  existing repair_media_private.photos%ROWTYPE;
BEGIN
  IF p_photo_id IS NULL OR p_width IS NULL OR p_width NOT BETWEEN 1 AND 1280
    OR p_height IS NULL OR p_height NOT BETWEEN 1 AND 1280
    OR p_bytes_base64 IS NULL OR char_length(p_bytes_base64) NOT BETWEEN 8 AND 524288
    OR p_bytes_base64 COLLATE "C" !~ '^[A-Za-z0-9+/]+={0,2}$'
  THEN RETURN '{"status":"invalid"}'::jsonb; END IF;

  BEGIN
    body := decode(p_bytes_base64, 'base64');
  EXCEPTION WHEN invalid_parameter_value THEN
    RETURN '{"status":"invalid"}'::jsonb;
  END;
  -- The application decodes and re-encodes the image. This check also keeps
  -- unexpected bytes and excess sizes out of the database at the write boundary.
  IF octet_length(body) NOT BETWEEN 5 AND 393216
    OR substring(body FROM 1 FOR 3) <> decode('ffd8ff', 'hex')
    OR substring(body FROM octet_length(body) - 1 FOR 2) <> decode('ffd9', 'hex')
  THEN RETURN '{"status":"invalid"}'::jsonb; END IF;
  digest := sha256(body);

  SELECT scope.can_attach INTO can_attach FROM repair_media_private.lock_renter_scope(p_actor_id,p_request_id) AS scope;
  IF NOT FOUND THEN RETURN '{"status":"not_eligible"}'::jsonb; END IF;

  SELECT photo.* INTO existing FROM repair_media_private.photos AS photo
    WHERE photo.request_id = p_request_id AND photo.id = p_photo_id;
  IF FOUND THEN
    IF existing.uploader_id <> p_actor_id THEN RETURN '{"status":"not_eligible"}'::jsonb; END IF;
    IF existing.removed_at IS NULL
      AND existing.payload_digest = digest AND existing.width = p_width AND existing.height = p_height
    THEN RETURN '{"status":"existing"}'::jsonb; END IF;
    RETURN '{"status":"conflict"}'::jsonb;
  END IF;
  IF can_attach IS DISTINCT FROM true THEN RETURN '{"status":"not_eligible"}'::jsonb; END IF;

  IF (SELECT count(*) FROM repair_media_private.photos AS photo
      WHERE photo.request_id = p_request_id AND photo.removed_at IS NULL) >= 3
  THEN RETURN '{"status":"limit"}'::jsonb; END IF;

  INSERT INTO repair_media_private.photos (request_id, id, uploader_id, payload_digest, width, height, jpeg)
    VALUES (p_request_id, p_photo_id, p_actor_id, digest, p_width, p_height, body);
  RETURN '{"status":"created"}'::jsonb;
EXCEPTION WHEN lock_not_available THEN
  RETURN '{"status":"unavailable"}'::jsonb;
END;
$write$;

CREATE OR REPLACE FUNCTION public.remove_repair_photo(p_actor_id uuid, p_request_id uuid, p_photo_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $remove$
BEGIN
  IF p_photo_id IS NULL THEN RETURN '{"status":"not_eligible"}'::jsonb; END IF;
  PERFORM 1 FROM repair_media_private.lock_renter_scope(p_actor_id,p_request_id);
  IF NOT FOUND THEN RETURN '{"status":"not_eligible"}'::jsonb; END IF;
  PERFORM 1 FROM repair_media_private.photos AS photo
  WHERE photo.request_id = p_request_id AND photo.id = p_photo_id AND photo.uploader_id = p_actor_id;
  IF NOT FOUND THEN RETURN '{"status":"not_eligible"}'::jsonb; END IF;

  -- Keep the small ID/digest tombstone so a delayed copy of the same upload
  -- cannot restore the removed bytes. An exact retry of DELETE is harmless.
  UPDATE repair_media_private.photos AS photo
    SET jpeg = NULL, removed_at = clock_timestamp()
    WHERE photo.request_id = p_request_id AND photo.id = p_photo_id AND photo.removed_at IS NULL;
  RETURN '{"status":"removed"}'::jsonb;
EXCEPTION WHEN lock_not_available THEN
  RETURN '{"status":"unavailable"}'::jsonb;
END;
$remove$;

REVOKE ALL ON FUNCTION public.list_repair_photos(uuid,uuid),
  public.get_repair_photo(uuid,uuid,uuid), public.add_repair_photo(uuid,uuid,uuid,text,integer,integer),
  public.remove_repair_photo(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_repair_photos(uuid,uuid),
  public.get_repair_photo(uuid,uuid,uuid), public.add_repair_photo(uuid,uuid,uuid,text,integer,integer),
  public.remove_repair_photo(uuid,uuid,uuid) TO service_role;

-- Account erasure preserves a tombstoned profile for financial records.
-- Clear both uploaded photos and their retry tombstones in that transaction.
CREATE OR REPLACE FUNCTION repair_media_private.purge_erased_uploader()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $purge$
BEGIN
  DELETE FROM repair_media_private.photos WHERE uploader_id = NEW.id;
  RETURN NEW;
END;
$purge$;
REVOKE ALL ON FUNCTION repair_media_private.purge_erased_uploader() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER purge_erased_repair_photo_uploader
  AFTER UPDATE OF metadata ON public.profiles FOR EACH ROW
  WHEN (NEW.metadata->>'erased_at' IS NOT NULL)
  EXECUTE FUNCTION repair_media_private.purge_erased_uploader();
