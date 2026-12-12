-- A changed phone can leave an old roster link until its owner edits it.
-- Select the active match for the caller's locked, verified phone.
CREATE OR REPLACE FUNCTION staff_access_private.lock_repair_editor(
  p_actor_id uuid,
  p_assignment_id uuid,
  p_request public.maintenance_requests
)
RETURNS TABLE (building_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $scope$
DECLARE
  property_building uuid;
  verified_phone text;
BEGIN
  IF p_actor_id IS NULL OR p_actor_id = p_request.landlord_id THEN RETURN; END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_actor_id::text, 0))
    OR NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_request.landlord_id::text, 0))
  THEN RAISE lock_not_available; END IF;

  SELECT unit.building_id INTO property_building
  FROM public.units AS unit
  WHERE unit.id = p_request.unit_id AND unit.landlord_id = p_request.landlord_id
  FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  IF property_building IS NOT NULL THEN
    PERFORM 1 FROM public.buildings AS building
    WHERE building.id = property_building AND building.landlord_id = p_request.landlord_id
    FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN; END IF;
  END IF;

  PERFORM 1 FROM auth.users WHERE id = p_actor_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT verified.address INTO verified_phone
  FROM public.rent_notice_contact(p_actor_id, 'sms') AS verified;
  IF NOT FOUND THEN RETURN; END IF;

  PERFORM 1
  FROM public.property_staff AS member
  WHERE (p_assignment_id IS NULL OR member.id = p_assignment_id)
    AND member.user_id = p_actor_id AND member.landlord_id = p_request.landlord_id
    AND member.status = 'active' AND member.access_maintenance = 'all'
    AND staff_access_private.phone_key(member.phone) = verified_phone
    AND (member.all_properties OR property_building = ANY (member.building_ids))
    AND (member.maintenance_category_mode = 'all' OR p_request.category = ANY (member.maintenance_categories))
  ORDER BY member.id
  LIMIT 1 FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;

  PERFORM 1 FROM auth.users WHERE id = p_request.landlord_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM 1 FROM public.user_roles
  WHERE user_id = p_request.landlord_id AND role = 'landlord' AND is_active IS TRUE
  FOR SHARE NOWAIT;
  IF NOT FOUND OR NOT public.tenant_account_owner_active(p_request.landlord_id) THEN RETURN; END IF;

  RETURN QUERY SELECT property_building;
END;
$scope$;

REVOKE ALL ON FUNCTION staff_access_private.lock_repair_editor(uuid, uuid, public.maintenance_requests)
FROM PUBLIC, anon, authenticated, service_role;
