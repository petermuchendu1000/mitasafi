ALTER TABLE public.maintenance_requests
  ADD COLUMN IF NOT EXISTS completion_version uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS completion_response text,
  ADD COLUMN IF NOT EXISTS completion_responded_at timestamptz;

REVOKE INSERT (completion_version, completion_response, completion_responded_at),
  UPDATE (completion_version, completion_response, completion_responded_at)
  ON public.maintenance_requests FROM PUBLIC, anon, authenticated;

DO $completion_columns$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.maintenance_requests'::regclass
      AND conname = 'maintenance_renter_completion_response_valid'
  ) THEN
    ALTER TABLE public.maintenance_requests
      ADD CONSTRAINT maintenance_renter_completion_response_valid CHECK (
        (completion_response IS NULL AND completion_responded_at IS NULL)
        OR (
          completion_response IS NOT NULL AND completion_response IN ('fixed', 'needs_attention')
          AND completion_responded_at IS NOT NULL AND isfinite(completion_responded_at)
          AND lease_id IS NOT NULL AND tenant_id IS NOT NULL
        )
      );
  END IF;
END;
$completion_columns$;

CREATE OR REPLACE FUNCTION repair_intake_private.guard_renter_repair_completion()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $completion_guard$
DECLARE
  previous_completion boolean;
  next_completion boolean;
  renter_reopened boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF current_user IN ('anon', 'authenticated') THEN
      NEW.completion_version := gen_random_uuid();
      IF NEW.completion_response IS NOT NULL OR NEW.completion_responded_at IS NOT NULL THEN
        RAISE EXCEPTION 'Repair completion responses are recorded by the system.' USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF current_user IN ('anon', 'authenticated')
    AND ROW(NEW.completion_version, NEW.completion_response, NEW.completion_responded_at)
      IS DISTINCT FROM ROW(OLD.completion_version, OLD.completion_response, OLD.completion_responded_at)
  THEN
    RAISE EXCEPTION 'Repair completion responses are recorded by the system.' USING ERRCODE = '42501';
  END IF;

  previous_completion := coalesce(OLD.status IN ('completed', 'closed'), false);
  next_completion := coalesce(NEW.status IN ('completed', 'closed'), false);
  renter_reopened := OLD.completion_response IS NULL
    AND NEW.completion_response IS NOT DISTINCT FROM 'needs_attention'
    AND NEW.status IS NOT DISTINCT FROM 'acknowledged';

  -- Owner closure of a completed repair preserves the same response window.
  -- A renter reopening the repair keeps their decision visible during follow-up.
  IF ROW(NEW.lease_id, NEW.tenant_id, NEW.unit_id, NEW.landlord_id)
    IS DISTINCT FROM ROW(OLD.lease_id, OLD.tenant_id, OLD.unit_id, OLD.landlord_id)
    OR (next_completion AND (
      NOT previous_completion OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
      OR (NEW.status = 'completed' AND OLD.status = 'closed')
    ))
    OR (previous_completion AND NOT next_completion AND NOT renter_reopened)
  THEN
    NEW.completion_version := gen_random_uuid();
    NEW.completion_response := NULL;
    NEW.completion_responded_at := NULL;
  END IF;
  RETURN NEW;
END;
$completion_guard$;

REVOKE ALL ON FUNCTION repair_intake_private.guard_renter_repair_completion()
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER guard_renter_repair_completion
  BEFORE INSERT OR UPDATE ON public.maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION repair_intake_private.guard_renter_repair_completion();

CREATE OR REPLACE FUNCTION public.respond_to_repair_completion(
  p_actor_id uuid, p_request_id uuid, p_lease_id uuid, p_completion_version uuid, p_response text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $completion$
DECLARE
  ineligible CONSTANT jsonb := '{"status":"not_eligible"}';
  changed CONSTANT jsonb := '{"status":"changed"}';
  unavailable CONSTANT jsonb := '{"status":"unavailable"}';
  repair public.maintenance_requests%ROWTYPE;
  current_lease record;
  property_building_id uuid;
  responded_at timestamptz;
  today date;
  completed_day date;
BEGIN
  IF p_actor_id IS NULL OR p_request_id IS NULL OR p_lease_id IS NULL OR p_completion_version IS NULL
    OR p_response IS NULL OR p_response NOT IN ('fixed', 'needs_attention')
    OR NOT public.rent_notice_actor_active(p_actor_id)
  THEN RETURN ineligible; END IF;

  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_actor_id::text, 0))
  THEN RETURN unavailable; END IF;

  today := (clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  -- A locked repair must not reveal contention to an account outside its lease.
  SELECT request.* INTO repair
  FROM public.maintenance_requests AS request
  JOIN public.leases AS lease ON lease.id = request.lease_id
    AND ROW(lease.tenant_id, lease.unit_id, lease.landlord_id)
      IS NOT DISTINCT FROM ROW(request.tenant_id, request.unit_id, request.landlord_id)
  JOIN public.units AS unit ON unit.id = request.unit_id AND unit.landlord_id = request.landlord_id
    AND unit.building_id IS NOT DISTINCT FROM lease.building_id
  JOIN public.tenants AS tenant ON tenant.id = request.tenant_id AND tenant.user_id = p_actor_id
    AND tenant.created_by = request.landlord_id AND tenant.status IS DISTINCT FROM 'blacklisted'
  WHERE request.id = p_request_id AND request.lease_id = p_lease_id
    AND request.landlord_id <> p_actor_id
    AND lease.status = 'active' AND lease.start_date <= today
    AND (lease.end_date IS NULL OR lease.end_date >= today)
    AND (unit.building_id IS NULL OR EXISTS (
      SELECT 1 FROM public.buildings AS building
      WHERE building.id = unit.building_id AND building.landlord_id = request.landlord_id))
  FOR NO KEY UPDATE OF request NOWAIT;
  IF NOT FOUND THEN RETURN ineligible; END IF;

  SELECT * INTO current_lease FROM repair_intake_private.lock_repair_scope(p_actor_id, p_lease_id);
  IF NOT FOUND OR current_lease.tenant_id IS DISTINCT FROM repair.tenant_id
    OR current_lease.unit_id IS DISTINCT FROM repair.unit_id
    OR current_lease.landlord_id IS DISTINCT FROM repair.landlord_id
  THEN RETURN ineligible; END IF;

  PERFORM 1 FROM auth.users WHERE id = p_actor_id FOR SHARE NOWAIT;
  IF NOT FOUND OR NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN ineligible; END IF;

  responded_at := clock_timestamp();
  today := (responded_at AT TIME ZONE 'Africa/Nairobi')::date;
  IF current_lease.status IS DISTINCT FROM 'active' OR current_lease.start_date > today
    OR (current_lease.end_date IS NOT NULL AND current_lease.end_date < today)
  THEN RETURN ineligible; END IF;

  SELECT unit.building_id INTO property_building_id FROM public.units AS unit WHERE unit.id = repair.unit_id;
  IF property_building_id IS NOT NULL THEN
    PERFORM 1 FROM public.buildings AS building
    WHERE building.id = property_building_id AND building.landlord_id = repair.landlord_id FOR SHARE NOWAIT;
    IF NOT FOUND THEN RETURN ineligible; END IF;
  END IF;

  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || repair.landlord_id::text, 0))
  THEN RETURN unavailable; END IF;
  PERFORM 1 FROM auth.users WHERE id = repair.landlord_id FOR SHARE NOWAIT;
  IF NOT FOUND THEN RETURN ineligible; END IF;
  PERFORM 1 FROM public.user_roles
  WHERE user_id = repair.landlord_id AND role = 'landlord' AND is_active IS TRUE FOR SHARE NOWAIT;
  IF NOT FOUND OR NOT public.tenant_account_owner_active(repair.landlord_id) THEN RETURN ineligible; END IF;

  IF repair.completion_version IS DISTINCT FROM p_completion_version THEN RETURN changed; END IF;
  IF repair.completion_response IS NOT NULL THEN
    RETURN CASE WHEN repair.completion_response = p_response
      THEN '{"status":"unchanged"}'::jsonb ELSE changed END;
  END IF;

  IF repair.status IS NULL OR repair.status NOT IN ('completed', 'closed')
    OR repair.completed_at IS NULL OR NOT isfinite(repair.completed_at)
  THEN RETURN changed; END IF;

  completed_day := (repair.completed_at AT TIME ZONE 'Africa/Nairobi')::date;
  IF completed_day > today OR completed_day < current_lease.start_date
    OR (current_lease.end_date IS NOT NULL AND completed_day > current_lease.end_date)
  THEN RETURN changed; END IF;

  UPDATE public.maintenance_requests
  SET status = CASE p_response WHEN 'fixed' THEN 'closed' ELSE 'acknowledged' END,
      completed_at = CASE WHEN p_response = 'fixed' THEN repair.completed_at END,
      acknowledged_at = CASE WHEN p_response = 'needs_attention'
        THEN coalesce(repair.acknowledged_at, responded_at) ELSE repair.acknowledged_at END,
      scheduled_date = CASE WHEN p_response = 'fixed' THEN repair.scheduled_date END,
      scheduled_time_slot = CASE WHEN p_response = 'fixed' THEN repair.scheduled_time_slot END,
      completion_response = p_response,
      completion_responded_at = responded_at
  WHERE id = repair.id;

  INSERT INTO public.notifications (
    user_id, user_role, type, title, message, entity_type, entity_id, action_url, in_app, email, sms, metadata
  ) VALUES (
    repair.landlord_id, 'landlord', 'maintenance_update',
    CASE p_response WHEN 'fixed' THEN 'Renter confirmed the repair is fixed'
      ELSE 'Renter says the repair still needs attention' END,
    CASE p_response WHEN 'fixed' THEN 'The repair is closed. Open the repair to review the response.'
      ELSE 'The repair is open again. Review it to arrange the next step.' END,
    'maintenance', repair.id, '/dashboard/landlord/maintenance/' || repair.id::text || '#repair-outcome',
    true, false, false, jsonb_build_object('event', 'renter_repair_completion_responded', 'response', p_response)
  );

  RETURN '{"status":"updated"}'::jsonb;
EXCEPTION WHEN lock_not_available THEN
  RETURN unavailable;
END;
$completion$;

REVOKE ALL ON FUNCTION public.respond_to_repair_completion(uuid,uuid,uuid,uuid,text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.respond_to_repair_completion(uuid,uuid,uuid,uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.guard_landlord_repair_notice()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $notice_guard$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.metadata->>'event' IN (
      'landlord_repair_updated', 'renter_repair_visit_responded', 'staff_repair_updated',
      'renter_repair_completion_responded'
    ) OR OLD.type = 'maintenance_update' THEN
      IF (to_jsonb(NEW) - 'read_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'read_at') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Repair updates are recorded by the system.' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF NEW.metadata->>'event' IN (
    'landlord_repair_updated', 'renter_repair_visit_responded', 'staff_repair_updated',
    'renter_repair_completion_responded'
  ) OR NEW.type = 'maintenance_update'
  THEN RAISE EXCEPTION 'Repair updates are recorded by the system.' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END;
$notice_guard$;

REVOKE ALL ON FUNCTION public.guard_landlord_repair_notice() FROM PUBLIC, anon, authenticated, service_role;
