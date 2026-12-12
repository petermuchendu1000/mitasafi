ALTER TABLE public.maintenance_requests
  ADD COLUMN IF NOT EXISTS visit_version uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS visit_response text,
  ADD COLUMN IF NOT EXISTS visit_responded_at timestamptz;

REVOKE INSERT (visit_version, visit_response, visit_responded_at),
  UPDATE (visit_version, visit_response, visit_responded_at)
  ON public.maintenance_requests FROM PUBLIC, anon, authenticated;

DO $visit_columns$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.maintenance_requests'::regclass AND conname = 'maintenance_visit_response_valid'
  ) THEN
    ALTER TABLE public.maintenance_requests ADD CONSTRAINT maintenance_visit_response_valid CHECK (
      (visit_response IS NULL AND visit_responded_at IS NULL) OR
      (visit_response IS NOT NULL AND visit_response IN ('confirmed', 'change_requested')
        AND visit_responded_at IS NOT NULL AND scheduled_date IS NOT NULL AND lease_id IS NOT NULL)
    );
  END IF;
END;
$visit_columns$;

-- A response belongs to a single visit. Ordinary progress changes leave the
-- visit intact. Replacing its time, scope or active state requires a fresh reply.
CREATE OR REPLACE FUNCTION public.guard_repair_visit_response()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $visit_guard$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF current_user IN ('anon', 'authenticated') THEN
      NEW.visit_version := gen_random_uuid();
      IF NEW.visit_response IS NOT NULL OR NEW.visit_responded_at IS NOT NULL THEN
        RAISE EXCEPTION 'Repair visit responses are recorded by the system.' USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF current_user IN ('anon', 'authenticated')
    AND ROW(NEW.visit_version, NEW.visit_response, NEW.visit_responded_at)
      IS DISTINCT FROM ROW(OLD.visit_version, OLD.visit_response, OLD.visit_responded_at)
  THEN
    RAISE EXCEPTION 'Repair visit responses are recorded by the system.' USING ERRCODE = '42501';
  END IF;

  IF ROW(NEW.scheduled_date, NEW.scheduled_time_slot, NEW.lease_id, NEW.tenant_id, NEW.unit_id, NEW.landlord_id)
    IS DISTINCT FROM ROW(OLD.scheduled_date, OLD.scheduled_time_slot, OLD.lease_id, OLD.tenant_id, OLD.unit_id, OLD.landlord_id)
    OR (coalesce(NEW.status, 'open') IN ('open', 'acknowledged', 'assigned', 'in_progress'))
      IS DISTINCT FROM (coalesce(OLD.status, 'open') IN ('open', 'acknowledged', 'assigned', 'in_progress'))
  THEN
    NEW.visit_version := gen_random_uuid();
    NEW.visit_response := NULL;
    NEW.visit_responded_at := NULL;
  END IF;
  RETURN NEW;
END;
$visit_guard$;

REVOKE ALL ON FUNCTION public.guard_repair_visit_response() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER guard_repair_visit_response
  BEFORE INSERT OR UPDATE ON public.maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_repair_visit_response();

-- Claim and unlink take lease and tenant locks first. A competing reply uses
-- NOWAIT for those locks so it can release its repair lock without a deadlock.
CREATE OR REPLACE FUNCTION repair_intake_private.reset_visits_for_renter_link()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $visit_link$
BEGIN
  UPDATE public.maintenance_requests AS request
  SET visit_version = gen_random_uuid(), visit_response = NULL, visit_responded_at = NULL
  WHERE request.tenant_id = NEW.id AND request.lease_id IS NOT NULL AND request.scheduled_date IS NOT NULL
    AND coalesce(request.status, 'open') IN ('open', 'acknowledged', 'assigned', 'in_progress');
  RETURN NEW;
END;
$visit_link$;

REVOKE ALL ON FUNCTION repair_intake_private.reset_visits_for_renter_link()
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER reset_visits_for_renter_link
  AFTER UPDATE OF user_id, status ON public.tenants FOR EACH ROW
  WHEN (NEW.user_id IS DISTINCT FROM OLD.user_id
    OR (NEW.status IS NOT DISTINCT FROM 'blacklisted') IS DISTINCT FROM (OLD.status IS NOT DISTINCT FROM 'blacklisted'))
  EXECUTE FUNCTION repair_intake_private.reset_visits_for_renter_link();

-- Changes to the reporting lease can invalidate a previously valid appointment
-- even when the renter still owns the tenant account link.
CREATE OR REPLACE FUNCTION repair_intake_private.reset_visits_for_lease_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $visit_lease$
DECLARE
  today date := (clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  invalidate_all boolean;
  next_start date;
  next_end date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    invalidate_all := true;
  ELSE
    next_start := NEW.start_date;
    next_end := NEW.end_date;
    invalidate_all :=
      ROW(NEW.id, NEW.tenant_id, NEW.unit_id, NEW.landlord_id, NEW.building_id)
        IS DISTINCT FROM ROW(OLD.id, OLD.tenant_id, OLD.unit_id, OLD.landlord_id, OLD.building_id)
      OR (NEW.status IS NOT DISTINCT FROM 'active') IS DISTINCT FROM (OLD.status IS NOT DISTINCT FROM 'active')
      OR (next_start <= today AND (next_end IS NULL OR next_end >= today))
        IS DISTINCT FROM (OLD.start_date <= today AND (OLD.end_date IS NULL OR OLD.end_date >= today));
  END IF;

  UPDATE public.maintenance_requests AS request
  SET visit_version = gen_random_uuid(), visit_response = NULL, visit_responded_at = NULL
  WHERE request.lease_id = OLD.id AND request.scheduled_date IS NOT NULL
    AND coalesce(request.status, 'open') IN ('open', 'acknowledged', 'assigned', 'in_progress')
    AND (invalidate_all OR
      (request.scheduled_date >= next_start AND (next_end IS NULL OR request.scheduled_date <= next_end))
        IS DISTINCT FROM (request.scheduled_date >= OLD.start_date AND (OLD.end_date IS NULL OR request.scheduled_date <= OLD.end_date)));
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$visit_lease$;

REVOKE ALL ON FUNCTION repair_intake_private.reset_visits_for_lease_change()
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER reset_visits_for_lease_change
  AFTER UPDATE OF id, tenant_id, unit_id, landlord_id, building_id, status, start_date, end_date ON public.leases FOR EACH ROW
  WHEN (ROW(NEW.id, NEW.tenant_id, NEW.unit_id, NEW.landlord_id, NEW.building_id, NEW.status, NEW.start_date, NEW.end_date)
    IS DISTINCT FROM ROW(OLD.id, OLD.tenant_id, OLD.unit_id, OLD.landlord_id, OLD.building_id, OLD.status, OLD.start_date, OLD.end_date))
  EXECUTE FUNCTION repair_intake_private.reset_visits_for_lease_change();

CREATE OR REPLACE TRIGGER reset_visits_for_deleted_lease
  AFTER DELETE ON public.leases FOR EACH ROW
  EXECUTE FUNCTION repair_intake_private.reset_visits_for_lease_change();

-- Account erasure can retain a tenancy record. Clear the reply without
-- depending on the shape of retained tenancy records.
CREATE OR REPLACE FUNCTION repair_intake_private.reset_visits_for_erased_renter()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $visit_erasure$
BEGIN
  UPDATE public.maintenance_requests AS request
  SET visit_version = gen_random_uuid(), visit_response = NULL, visit_responded_at = NULL
  FROM public.tenants AS tenant
  WHERE tenant.user_id = NEW.id AND tenant.id = request.tenant_id
    AND request.lease_id IS NOT NULL AND request.scheduled_date IS NOT NULL
    AND coalesce(request.status, 'open') IN ('open', 'acknowledged', 'assigned', 'in_progress');
  RETURN NEW;
END;
$visit_erasure$;

REVOKE ALL ON FUNCTION repair_intake_private.reset_visits_for_erased_renter()
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER reset_visits_for_erased_renter
  AFTER UPDATE OF metadata ON public.profiles FOR EACH ROW
  WHEN (OLD.metadata->>'erased_at' IS NULL AND NEW.metadata->>'erased_at' IS NOT NULL)
  EXECUTE FUNCTION repair_intake_private.reset_visits_for_erased_renter();

CREATE OR REPLACE FUNCTION public.respond_to_repair_visit(
  p_actor_id uuid, p_request_id uuid, p_lease_id uuid, p_visit_version uuid, p_response text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $response$
DECLARE
  ineligible CONSTANT jsonb := '{"status":"not_eligible"}';
  changed CONSTANT jsonb := '{"status":"changed"}';
  unavailable CONSTANT jsonb := '{"status":"unavailable"}';
  repair public.maintenance_requests%ROWTYPE;
  current_lease record;
  property_building_id uuid;
  responded_at timestamptz;
  today date;
BEGIN
  IF p_actor_id IS NULL OR p_request_id IS NULL OR p_lease_id IS NULL OR p_visit_version IS NULL
    OR p_response IS NULL OR p_response NOT IN ('confirmed', 'change_requested')
    OR NOT public.rent_notice_actor_active(p_actor_id)
  THEN RETURN ineligible; END IF;

  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_actor_id::text, 0))
  THEN RETURN unavailable; END IF;

  SELECT request.* INTO repair
  FROM public.maintenance_requests AS request
  WHERE request.id = p_request_id AND request.lease_id = p_lease_id
    AND EXISTS (
      SELECT 1 FROM public.tenants AS tenant
      WHERE tenant.id = request.tenant_id AND tenant.user_id = p_actor_id
        AND tenant.created_by = request.landlord_id AND tenant.status IS DISTINCT FROM 'blacklisted'
    )
  FOR NO KEY UPDATE;

  IF NOT FOUND OR repair.landlord_id IS NOT DISTINCT FROM p_actor_id THEN RETURN ineligible; END IF;

  SELECT * INTO current_lease FROM repair_intake_private.lock_repair_scope(p_actor_id, p_lease_id);
  IF NOT FOUND OR current_lease.tenant_id IS DISTINCT FROM repair.tenant_id
    OR current_lease.unit_id IS DISTINCT FROM repair.unit_id
    OR current_lease.landlord_id IS DISTINCT FROM repair.landlord_id
    OR NOT public.rent_notice_actor_active(p_actor_id)
  THEN RETURN ineligible; END IF;

  responded_at := clock_timestamp();
  today := (responded_at AT TIME ZONE 'Africa/Nairobi')::date;
  IF current_lease.status IS DISTINCT FROM 'active' OR current_lease.start_date > today
    OR (current_lease.end_date IS NOT NULL AND current_lease.end_date < today)
  THEN RETURN ineligible; END IF;

  SELECT unit.building_id INTO property_building_id FROM public.units AS unit WHERE unit.id = repair.unit_id;
  IF property_building_id IS NOT NULL THEN
    PERFORM 1 FROM public.buildings AS building
    WHERE building.id = property_building_id AND building.landlord_id = repair.landlord_id
    FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN ineligible; END IF;
  END IF;

  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || repair.landlord_id::text, 0))
  THEN RETURN unavailable; END IF;
  PERFORM 1 FROM public.user_roles
  WHERE user_id = repair.landlord_id AND role = 'landlord' AND is_active IS TRUE
  FOR SHARE NOWAIT;
  IF NOT FOUND OR NOT public.tenant_account_owner_active(repair.landlord_id) THEN RETURN ineligible; END IF;

  IF repair.visit_version IS DISTINCT FROM p_visit_version
    OR coalesce(repair.status, 'open') NOT IN ('open', 'acknowledged', 'assigned', 'in_progress')
    OR repair.scheduled_date IS NULL OR NOT isfinite(repair.scheduled_date)
    OR repair.scheduled_date < today
    OR (current_lease.end_date IS NOT NULL AND repair.scheduled_date > current_lease.end_date)
  THEN RETURN changed; END IF;

  IF repair.visit_response IS NOT DISTINCT FROM p_response THEN RETURN '{"status":"unchanged"}'::jsonb; END IF;
  IF repair.visit_response = 'change_requested' THEN RETURN changed; END IF;

  UPDATE public.maintenance_requests
  SET visit_response = p_response, visit_responded_at = responded_at
  WHERE id = repair.id;

  INSERT INTO public.notifications (
    user_id, user_role, type, title, message, entity_type, entity_id, action_url, in_app, email, sms, metadata
  ) VALUES (
    repair.landlord_id, 'landlord', 'maintenance_update',
    CASE p_response WHEN 'confirmed' THEN 'Repair visit confirmed' ELSE 'The renter needs another visit time' END,
    CASE p_response WHEN 'confirmed'
      THEN 'Open the repair to review the latest visit details.'
      ELSE 'Open the repair to arrange a different visit date or time.'
    END,
    'maintenance', repair.id, '/dashboard/landlord/maintenance/' || repair.id::text || '#repair-visit',
    true, false, false, jsonb_build_object('event', 'renter_repair_visit_responded', 'response', p_response)
  );

  RETURN jsonb_build_object('status', 'updated', 'unit_id', repair.unit_id, 'building_id', property_building_id);
EXCEPTION WHEN lock_not_available THEN
  RETURN unavailable;
END;
$response$;

REVOKE ALL ON FUNCTION public.respond_to_repair_visit(uuid,uuid,uuid,uuid,text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.respond_to_repair_visit(uuid,uuid,uuid,uuid,text) TO service_role;

-- Reserve the new event independently of its notification type, and preserve
-- the existing ability to mark a system notice as read.
CREATE OR REPLACE FUNCTION public.guard_landlord_repair_notice()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $visit_notice$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.metadata->>'event' IN ('landlord_repair_updated', 'renter_repair_visit_responded')
      OR OLD.type = 'maintenance_update' THEN
      IF (to_jsonb(NEW) - 'read_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'read_at') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Repair updates are recorded by the system.' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF NEW.metadata->>'event' IN ('landlord_repair_updated', 'renter_repair_visit_responded')
    OR NEW.type = 'maintenance_update'
  THEN RAISE EXCEPTION 'Repair updates are recorded by the system.' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END;
$visit_notice$;

REVOKE ALL ON FUNCTION public.guard_landlord_repair_notice() FROM PUBLIC, anon, authenticated, service_role;
