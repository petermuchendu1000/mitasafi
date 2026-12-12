-- Commit a repair progress change and its renter inbox notice together.
CREATE OR REPLACE FUNCTION staff_access_private.can_advance_repair_progress(p_from text, p_to text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = '' AS $transition$
  SELECT CASE p_to
    WHEN 'in_progress' THEN coalesce(p_from, 'open') IN ('open', 'acknowledged', 'assigned')
    WHEN 'completed' THEN coalesce(p_from, 'open') IN ('open', 'acknowledged', 'assigned', 'in_progress')
    ELSE false
  END;
$transition$;

-- The caller holds the repair row. Lock the exact current scope and fail fast
-- if an account or assignment change is already in progress.
CREATE OR REPLACE FUNCTION staff_access_private.lock_repair_editor(
  p_actor_id uuid,
  p_assignment_id uuid,
  p_request public.maintenance_requests
)
RETURNS TABLE (building_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $scope$
DECLARE
  property_building uuid;
  roster_phone text;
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

  SELECT member.phone INTO roster_phone
  FROM public.property_staff AS member
  WHERE (p_assignment_id IS NULL OR member.id = p_assignment_id)
    AND member.user_id = p_actor_id AND member.landlord_id = p_request.landlord_id
    AND member.status = 'active' AND member.access_maintenance = 'all'
    AND (member.all_properties OR property_building = ANY (member.building_ids))
    AND (member.maintenance_category_mode = 'all' OR p_request.category = ANY (member.maintenance_categories))
  ORDER BY member.id
  LIMIT 1 FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;

  PERFORM 1 FROM auth.users WHERE id = p_actor_id FOR SHARE NOWAIT;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.rent_notice_contact(p_actor_id, 'sms') AS verified
    WHERE verified.address = staff_access_private.phone_key(roster_phone)
  ) THEN RETURN; END IF;

  PERFORM 1 FROM auth.users WHERE id = p_request.landlord_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM 1 FROM public.user_roles
  WHERE user_id = p_request.landlord_id AND role = 'landlord' AND is_active IS TRUE
  FOR SHARE NOWAIT;
  IF NOT FOUND OR NOT public.tenant_account_owner_active(p_request.landlord_id) THEN RETURN; END IF;

  RETURN QUERY SELECT property_building;
END;
$scope$;

CREATE OR REPLACE FUNCTION staff_access_private.notify_repair_progress(
  p_request public.maintenance_requests,
  p_building_id uuid,
  p_actor_id uuid
)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $notice$
DECLARE
  today date := (clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  renter_id uuid;
BEGIN
  -- A legacy repair has no known reporting lease. Its status is still
  -- actionable and no notice is sent using an inferred recipient.
  IF p_request.lease_id IS NULL THEN RETURN false; END IF;
  SELECT tenant.user_id INTO renter_id
  FROM public.leases AS lease
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
  WHERE lease.id = p_request.lease_id AND lease.tenant_id = p_request.tenant_id
    AND lease.unit_id = p_request.unit_id AND lease.landlord_id = p_request.landlord_id
    AND lease.building_id IS NOT DISTINCT FROM p_building_id
    AND lease.status = 'active' AND lease.start_date <= today
    AND (lease.end_date IS NULL OR lease.end_date >= today)
    AND tenant.created_by = p_request.landlord_id AND tenant.status = 'active'
    AND tenant.user_id <> p_request.landlord_id AND tenant.user_id <> p_actor_id
  FOR SHARE OF lease, tenant NOWAIT;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || renter_id::text, 0))
  THEN RAISE lock_not_available; END IF;

  PERFORM 1 FROM auth.users WHERE id = renter_id FOR SHARE NOWAIT;
  IF NOT FOUND OR NOT public.rent_notice_actor_active(renter_id) THEN RETURN false; END IF;

  INSERT INTO public.notifications (
    user_id, user_role, type, title, message, entity_type, entity_id, action_url, in_app, email, sms, metadata
  ) VALUES (
    renter_id, 'customer', 'maintenance_update',
    CASE p_request.status WHEN 'completed' THEN 'Your repair was marked complete'
      ELSE 'Work on your repair has started' END,
    'Open My Home for the latest repair status.',
    'maintenance', p_request.id, '/dashboard/rent?lease=' || p_request.lease_id::text
      || '&tab=repairs&repair=' || p_request.id::text || '#repair-' || p_request.id::text,
    true, false, false, jsonb_build_object(
      'event', 'staff_repair_updated',
      'action', CASE p_request.status WHEN 'completed' THEN 'complete' ELSE 'start' END
    )
  );
  RETURN true;
END;
$notice$;

REVOKE ALL ON FUNCTION staff_access_private.can_advance_repair_progress(text, text),
  staff_access_private.lock_repair_editor(uuid, uuid, public.maintenance_requests),
  staff_access_private.notify_repair_progress(public.maintenance_requests, uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.update_staff_repair_progress(
  p_actor_id uuid,
  p_assignment_id uuid,
  p_request_id uuid,
  p_displayed_status text,
  p_displayed_updated_at timestamptz,
  p_next_status text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $progress$
DECLARE
  changed CONSTANT jsonb := '{"status":"changed"}';
  request public.maintenance_requests%ROWTYPE;
  property_building uuid;
  notified boolean;
BEGIN
  IF p_actor_id IS NULL OR p_assignment_id IS NULL OR p_request_id IS NULL
    OR NOT staff_access_private.can_advance_repair_progress(p_displayed_status, p_next_status)
  THEN RETURN changed; END IF;

  -- Check the visible scope before attempting a row lock so an out-of-scope
  -- request cannot disclose whether it is busy. Recheck scope under locks below.
  SELECT repair.* INTO request
  FROM public.maintenance_requests AS repair
  JOIN public.units AS unit ON unit.id = repair.unit_id AND unit.landlord_id = repair.landlord_id
  JOIN public.property_staff AS member ON member.id = p_assignment_id
    AND member.landlord_id = repair.landlord_id AND member.user_id = p_actor_id
    AND member.landlord_id <> p_actor_id AND member.status = 'active'
    AND member.access_maintenance = 'all'
    AND (member.all_properties OR unit.building_id = ANY (member.building_ids))
    AND (member.maintenance_category_mode = 'all' OR repair.category = ANY (member.maintenance_categories))
  WHERE repair.id = p_request_id AND repair.status IS NOT DISTINCT FROM p_displayed_status
    AND repair.updated_at IS NOT DISTINCT FROM p_displayed_updated_at
    AND (unit.building_id IS NULL OR EXISTS (
      SELECT 1 FROM public.buildings AS building
      WHERE building.id = unit.building_id AND building.landlord_id = repair.landlord_id
    ))
    AND public.tenant_account_owner_active(repair.landlord_id)
    AND EXISTS (
      SELECT 1 FROM public.rent_notice_contact(p_actor_id, 'sms') AS verified
      WHERE verified.address = staff_access_private.phone_key(member.phone)
    )
  FOR NO KEY UPDATE OF repair NOWAIT;
  IF NOT FOUND THEN RETURN changed; END IF;

  SELECT scope.building_id INTO property_building
  FROM staff_access_private.lock_repair_editor(p_actor_id, p_assignment_id, request) AS scope;
  IF NOT FOUND THEN RETURN changed; END IF;

  UPDATE public.maintenance_requests
  SET status = p_next_status,
      completed_at = CASE WHEN p_next_status = 'completed' THEN clock_timestamp() ELSE completed_at END
  WHERE id = request.id
  RETURNING * INTO request;
  notified := staff_access_private.notify_repair_progress(request, property_building, p_actor_id);

  RETURN jsonb_build_object('status', 'updated', 'renter_notified', notified, 'building_id', property_building);
EXCEPTION WHEN lock_not_available THEN
  RETURN '{"status":"unavailable"}'::jsonb;
END;
$progress$;

REVOKE ALL ON FUNCTION public.update_staff_repair_progress(uuid, uuid, uuid, text, timestamptz, text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_staff_repair_progress(uuid, uuid, uuid, text, timestamptz, text)
TO service_role;

CREATE OR REPLACE FUNCTION staff_access_private.notify_direct_repair_progress()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $direct$
DECLARE
  actor_id uuid := auth.uid();
  property_building uuid;
BEGIN
  IF actor_id IS NULL OR actor_id = NEW.landlord_id OR NEW.lease_id IS NULL
    OR NOT staff_access_private.can_advance_repair_progress(OLD.status, NEW.status)
  THEN RETURN NULL; END IF;

  SELECT scope.building_id INTO property_building
  FROM staff_access_private.lock_repair_editor(actor_id, NULL, NEW) AS scope;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Repair staff access changed.' USING ERRCODE = '42501';
  END IF;
  PERFORM staff_access_private.notify_repair_progress(NEW, property_building, actor_id);
  RETURN NULL;
END;
$direct$;

REVOKE ALL ON FUNCTION staff_access_private.notify_direct_repair_progress()
FROM PUBLIC, anon, authenticated, service_role;

-- WHEN sees the outer statement role. Owner and staff definer RPCs already
-- write their own event and must not take this compatibility path.
CREATE OR REPLACE TRIGGER notify_direct_repair_progress
  AFTER UPDATE OF status ON public.maintenance_requests
  FOR EACH ROW WHEN (current_user = 'authenticated' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION staff_access_private.notify_direct_repair_progress();

CREATE OR REPLACE FUNCTION public.guard_landlord_repair_notice()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $guard$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.metadata->>'event' IN ('landlord_repair_updated', 'renter_repair_visit_responded', 'staff_repair_updated')
      OR OLD.type = 'maintenance_update' THEN
      IF (to_jsonb(NEW) - 'read_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'read_at') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Repair updates are recorded by the system.' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF NEW.metadata->>'event' IN ('landlord_repair_updated', 'renter_repair_visit_responded', 'staff_repair_updated')
    OR NEW.type = 'maintenance_update'
  THEN RAISE EXCEPTION 'Repair updates are recorded by the system.' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END;
$guard$;

REVOKE ALL ON FUNCTION public.guard_landlord_repair_notice() FROM PUBLIC, anon, authenticated, service_role;
