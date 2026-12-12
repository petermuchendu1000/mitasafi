-- Preserve the reporting tenancy even if the lease is later deleted.
-- NULL means a repair already existed when lease-specific intake was added.
ALTER TABLE public.maintenance_requests ADD COLUMN IF NOT EXISTS lease_id uuid;
REVOKE INSERT (lease_id), UPDATE (lease_id) ON public.maintenance_requests
FROM PUBLIC, anon, authenticated;

CREATE SCHEMA IF NOT EXISTS repair_intake_private;
REVOKE ALL ON SCHEMA repair_intake_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS repair_intake_private.submissions (
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  submission_id uuid NOT NULL,
  payload_digest bytea NOT NULL CHECK (octet_length(payload_digest) = 32),
  request_id uuid UNIQUE REFERENCES public.maintenance_requests(id) ON DELETE SET NULL,
  PRIMARY KEY (actor_id, submission_id)
);
ALTER TABLE repair_intake_private.submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON repair_intake_private.submissions FROM PUBLIC, anon, authenticated, service_role;

-- The legacy path has no selected lease. Lock at most two current candidates
-- so it can reject ambiguity. Explicit replay can also read an ended lease.
CREATE OR REPLACE FUNCTION repair_intake_private.lock_repair_scope(
  p_actor_id uuid, p_lease_id uuid
)
RETURNS TABLE (
  lease_id uuid, tenant_id uuid, unit_id uuid, landlord_id uuid,
  status text, start_date date, end_date date
)
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $scope$
  SELECT lease.id, lease.tenant_id, lease.unit_id, lease.landlord_id,
         lease.status, lease.start_date, lease.end_date
  FROM public.leases AS lease
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
    AND tenant.user_id = p_actor_id AND tenant.created_by = lease.landlord_id
    AND tenant.status IS DISTINCT FROM 'blacklisted'
  JOIN public.units AS unit ON unit.id = lease.unit_id AND unit.landlord_id = lease.landlord_id
    AND unit.building_id IS NOT DISTINCT FROM lease.building_id
  WHERE (unit.building_id IS NULL OR EXISTS (
      SELECT 1 FROM public.buildings AS building
      WHERE building.id = unit.building_id AND building.landlord_id = lease.landlord_id))
    AND (
      (p_lease_id IS NOT NULL AND lease.id = p_lease_id)
      OR (
        p_lease_id IS NULL AND lease.status = 'active'
        AND lease.start_date <= (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date
        AND (lease.end_date IS NULL OR lease.end_date >= (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date)
      )
    )
  ORDER BY lease.id
  LIMIT 2
  FOR SHARE OF lease, tenant, unit NOWAIT
$scope$;
REVOKE ALL ON FUNCTION repair_intake_private.lock_repair_scope(uuid,uuid)
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.maintenance_before_tenant_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $legacy$
DECLARE
  actor_id uuid := auth.uid();
  scope_row record;
  scoped_lease_id uuid;
  scoped_tenant_id uuid;
  scoped_unit_id uuid;
  scoped_landlord_id uuid;
  owner_hint uuid := NEW.landlord_id;
  client_role boolean := current_setting('role', true) IN ('anon', 'authenticated')
    OR session_user IN ('anon', 'authenticated');
BEGIN
  IF owner_hint IS NOT NULL AND (NOT client_role OR owner_hint = actor_id) THEN
    -- CURRENT_USER is the definer here. PostgREST's active request role is
    -- available through the role setting, even inside this trigger.
    IF client_role THEN
      IF NEW.lease_id IS NOT NULL THEN
        RAISE EXCEPTION 'repair owner scope is required' USING ERRCODE = '42501';
      END IF;
      PERFORM 1 FROM public.units AS unit WHERE unit.id = NEW.unit_id
        AND unit.landlord_id = actor_id
        AND (unit.building_id IS NULL OR EXISTS (
          SELECT 1 FROM public.buildings AS building
          WHERE building.id = unit.building_id AND building.landlord_id = actor_id
        ))
      FOR SHARE NOWAIT;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'repair unit scope is required' USING ERRCODE = '42501';
      END IF;
      IF NEW.tenant_id IS NOT NULL THEN
        PERFORM 1 FROM public.tenants WHERE id = NEW.tenant_id AND created_by = actor_id
        FOR SHARE NOWAIT;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'repair tenant scope is required' USING ERRCODE = '42501';
        END IF;
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF actor_id IS NULL
    OR NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || actor_id::text, 0))
    OR NOT public.rent_notice_actor_active(actor_id) THEN
    RAISE EXCEPTION 'repair reporting requires an active account'
      USING ERRCODE = CASE WHEN owner_hint IS NULL THEN '28000' ELSE '42501' END;
  END IF;

  FOR scope_row IN SELECT * FROM repair_intake_private.lock_repair_scope(actor_id, NULL) LOOP
    IF scoped_lease_id IS NOT NULL THEN
      RAISE EXCEPTION 'choose the home for this repair'
        USING ERRCODE = CASE WHEN owner_hint IS NULL THEN '28000' ELSE '42501' END;
    END IF;
    scoped_lease_id := scope_row.lease_id;
    scoped_tenant_id := scope_row.tenant_id;
    scoped_unit_id := scope_row.unit_id;
    scoped_landlord_id := scope_row.landlord_id;
  END LOOP;
  IF scoped_lease_id IS NULL THEN
    RAISE EXCEPTION 'you have no current lease to report a repair against'
      USING ERRCODE = CASE WHEN owner_hint IS NULL THEN '28000' ELSE '42501' END;
  END IF;

  -- Older clients sometimes sent the ids they were shown. Only the unique
  -- verified lease supplies authority and any provided hints must match it.
  IF owner_hint IS NOT NULL AND (
    owner_hint IS DISTINCT FROM scoped_landlord_id
    OR (NEW.tenant_id IS NOT NULL AND NEW.tenant_id IS DISTINCT FROM scoped_tenant_id)
    OR (NEW.unit_id IS NOT NULL AND NEW.unit_id IS DISTINCT FROM scoped_unit_id)
    OR NEW.lease_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'repair reporting scope is required' USING ERRCODE = '42501';
  END IF;

  NEW.lease_id := scoped_lease_id;
  NEW.tenant_id := scoped_tenant_id;
  NEW.unit_id := scoped_unit_id;
  NEW.landlord_id := scoped_landlord_id;
  NEW.status := 'open';
  NEW.acknowledged_at := NULL;
  NEW.assigned_to := NULL;
  NEW.assigned_phone := NULL;
  NEW.assigned_at := NULL;
  NEW.scheduled_date := NULL;
  NEW.scheduled_time_slot := NULL;
  NEW.diagnosis := NULL;
  NEW.work_performed := NULL;
  NEW.parts_used := NULL;
  NEW.estimated_cost := NULL;
  NEW.actual_cost := NULL;
  NEW.cost_paid_by := NULL;
  NEW.completed_at := NULL;
  NEW.tenant_rating := NULL;
  NEW.tenant_feedback := NULL;
  NEW.due_date := NULL;
  NEW.photos := '{}';
  NEW.completion_photos := '{}';
  NEW.metadata := '{}';
  NEW.reported_at := now();
  RETURN NEW;
END;
$legacy$;
REVOKE ALL ON FUNCTION public.maintenance_before_tenant_insert()
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.preserve_tenant_repair_scope()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $guard$
BEGIN
  IF OLD.lease_id IS NULL OR NOT (
    current_setting('role', true) IN ('anon', 'authenticated')
    OR session_user IN ('anon', 'authenticated')
  ) THEN
    RETURN NEW;
  END IF;

  IF NEW.lease_id IS DISTINCT FROM OLD.lease_id
    OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
    OR NEW.landlord_id IS DISTINCT FROM OLD.landlord_id
    OR (NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
      AND (NEW.tenant_id IS NOT NULL OR EXISTS (
        SELECT 1 FROM public.tenants WHERE id = OLD.tenant_id
      ))) THEN
    RAISE EXCEPTION 'repair intake scope cannot be changed' USING ERRCODE = '42501';
  END IF;
  -- A tenant deletion can still clear tenant_id through its existing FK.
  RETURN NEW;
END;
$guard$;
REVOKE ALL ON FUNCTION public.preserve_tenant_repair_scope()
FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER preserve_tenant_repair_scope
  BEFORE UPDATE OF lease_id, unit_id, tenant_id, landlord_id ON public.maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION public.preserve_tenant_repair_scope();

CREATE OR REPLACE FUNCTION public.report_tenant_repair(
  p_actor_id uuid, p_lease_id uuid, p_submission_id uuid,
  p_category text, p_title text, p_description text, p_urgency text,
  p_preferred_time text, p_access_instructions text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $report$
DECLARE
  invalid CONSTANT jsonb := '{"status":"invalid"}';
  not_eligible CONSTANT jsonb := '{"status":"not_eligible"}';
  unavailable CONSTANT jsonb := '{"status":"unavailable"}';
  scope_row record;
  seen repair_intake_private.submissions%ROWTYPE;
  local_day date;
  report_id uuid;
  payload_digest bytea;
  category_value text := btrim(p_category);
  title_value text := btrim(p_title);
  description_value text := btrim(p_description);
  urgency_value text := coalesce(nullif(btrim(p_urgency), ''), 'normal');
  preferred_value text := nullif(btrim(p_preferred_time), '');
  access_value text := nullif(btrim(p_access_instructions), '');
BEGIN
  IF p_actor_id IS NULL OR p_lease_id IS NULL OR p_submission_id IS NULL
    OR category_value IS NULL
    OR category_value NOT IN ('plumbing','electrical','hvac','appliances','structural',
      'locks_security','painting','pest_control','general','other')
    OR urgency_value NOT IN ('emergency','high','normal','low')
    OR title_value IS NULL OR char_length(title_value) NOT BETWEEN 3 AND 200
    OR description_value IS NULL OR char_length(description_value) NOT BETWEEN 10 AND 4000
    OR char_length(preferred_value) > 200 OR char_length(access_value) > 500 THEN
    RETURN invalid;
  END IF;

  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_actor_id::text, 0)) THEN
    RETURN unavailable;
  END IF;
  IF NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN not_eligible; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    'mitasafi:tenant-repair:' || p_actor_id::text || ':' || p_submission_id::text, 0));
  SELECT * INTO scope_row FROM repair_intake_private.lock_repair_scope(p_actor_id, p_lease_id);
  IF NOT FOUND OR NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN not_eligible; END IF;

  payload_digest := sha256(convert_to(jsonb_build_array(p_lease_id, category_value, title_value,
    description_value, urgency_value, preferred_value, access_value)::text, 'UTF8'));
  SELECT submission.* INTO seen FROM repair_intake_private.submissions AS submission
  WHERE submission.actor_id = p_actor_id AND submission.submission_id = p_submission_id;
  IF FOUND THEN
    IF seen.payload_digest IS DISTINCT FROM payload_digest THEN
      RETURN '{"status":"conflict"}'::jsonb;
    END IF;
    PERFORM 1 FROM public.maintenance_requests AS request
    WHERE request.id = seen.request_id AND request.lease_id = p_lease_id
      AND request.tenant_id = scope_row.tenant_id AND request.unit_id = scope_row.unit_id
      AND request.landlord_id = scope_row.landlord_id
    FOR KEY SHARE NOWAIT;
    IF NOT FOUND THEN RETURN not_eligible; END IF;
    RETURN jsonb_build_object('status', 'existing', 'repair_id', seen.request_id);
  END IF;

  local_day := (clock_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  IF scope_row.status IS DISTINCT FROM 'active' OR scope_row.start_date > local_day
    OR (scope_row.end_date IS NOT NULL AND scope_row.end_date < local_day) THEN
    RETURN not_eligible;
  END IF;

  INSERT INTO public.maintenance_requests (
    lease_id, tenant_id, unit_id, landlord_id, category, title, description, urgency,
    preferred_time, access_instructions, status
  ) VALUES (
    p_lease_id, scope_row.tenant_id, scope_row.unit_id, scope_row.landlord_id,
    category_value, title_value, description_value, urgency_value, preferred_value,
    access_value, 'open'
  ) RETURNING id INTO report_id;
  INSERT INTO repair_intake_private.submissions (actor_id, submission_id, payload_digest, request_id)
  VALUES (p_actor_id, p_submission_id, payload_digest, report_id);

  IF pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || scope_row.landlord_id::text, 0))
    AND public.rent_notice_actor_active(scope_row.landlord_id) THEN
    INSERT INTO public.notifications (
      user_id, user_role, type, title, message, entity_type, entity_id, action_url, in_app, email, sms, metadata
    ) VALUES (
      scope_row.landlord_id, 'landlord', 'maintenance_update', 'New repair request',
      'Open Maintenance to review the request.', 'maintenance', report_id,
      '/dashboard/landlord/maintenance/' || report_id::text,
      true, false, false, jsonb_build_object('event', 'tenant_repair_reported')
    );
  END IF;
  RETURN jsonb_build_object('status', 'created', 'repair_id', report_id);
EXCEPTION WHEN lock_not_available THEN
  RETURN unavailable;
END;
$report$;
REVOKE ALL ON FUNCTION public.report_tenant_repair(uuid,uuid,uuid,text,text,text,text,text,text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.report_tenant_repair(uuid,uuid,uuid,text,text,text,text,text,text) TO service_role;

-- A lease-bound repair can notify only through its reporting lease.
CREATE OR REPLACE FUNCTION public.update_landlord_repair(
  p_actor_id uuid,
  p_request_id uuid,
  p_displayed_status text,
  p_displayed_updated_at timestamptz,
  p_action text,
  p_scheduled_date date,
  p_scheduled_time_slot text
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  changed CONSTANT jsonb := '{"status":"changed"}';
  invalid CONSTANT jsonb := '{"status":"invalid"}';
  repair public.maintenance_requests%ROWTYPE;
  property_building_id uuid;
  changed_at timestamptz;
  local_day date;
  current_status text;
  next_status text;
  next_acknowledged_at timestamptz;
  next_completed_at timestamptz;
  next_day date;
  next_slot text;
  renter_id uuid;
  renter_lease_id uuid;
  notice_title text;
  notice_message text;
BEGIN
  IF p_actor_id IS NULL OR p_request_id IS NULL
    OR NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_actor_id::text, 0))
    OR NOT public.tenant_account_owner_active(p_actor_id) THEN
    RETURN changed;
  END IF;

  SELECT request.* INTO repair
  FROM public.maintenance_requests AS request
  JOIN public.units AS unit ON unit.id = request.unit_id AND unit.landlord_id = p_actor_id
  WHERE request.id = p_request_id AND request.landlord_id = p_actor_id
    AND (unit.building_id IS NULL OR EXISTS (
      SELECT 1 FROM public.buildings AS building
      WHERE building.id = unit.building_id AND building.landlord_id = p_actor_id))
  FOR NO KEY UPDATE OF request FOR SHARE OF unit;
  IF NOT FOUND OR repair.status IS DISTINCT FROM p_displayed_status
    OR repair.updated_at IS DISTINCT FROM p_displayed_updated_at THEN
    RETURN changed;
  END IF;
  SELECT building_id INTO property_building_id FROM public.units WHERE id = repair.unit_id;

  -- Verify the owner is still active after waiting on a competing repair write.
  PERFORM 1 FROM public.user_roles
  WHERE user_id = p_actor_id AND role = 'landlord' AND is_active IS TRUE
  FOR SHARE;
  IF NOT FOUND OR NOT public.tenant_account_owner_active(p_actor_id) THEN RETURN changed; END IF;

  changed_at := clock_timestamp();
  local_day := (changed_at AT TIME ZONE 'Africa/Nairobi')::date;
  current_status := coalesce(repair.status, 'open');
  next_status := repair.status;
  next_acknowledged_at := repair.acknowledged_at;
  next_completed_at := repair.completed_at;
  next_day := repair.scheduled_date;
  next_slot := repair.scheduled_time_slot;
  notice_message := 'Open My Home for the latest repair status.';

  IF p_action IS DISTINCT FROM 'schedule'
    AND (p_scheduled_date IS NOT NULL OR p_scheduled_time_slot IS NOT NULL) THEN
    RETURN invalid;
  END IF;

  CASE p_action
    WHEN 'acknowledge' THEN
      IF current_status <> 'open' THEN RETURN changed; END IF;
      next_status := 'acknowledged';
      notice_title := 'Your repair request was acknowledged';
    WHEN 'start' THEN
      IF current_status NOT IN ('open', 'acknowledged', 'assigned') THEN RETURN changed; END IF;
      next_status := 'in_progress';
      notice_title := 'Work on your repair has started';
    WHEN 'complete', 'cancel', 'schedule', 'clear_schedule' THEN
      IF current_status NOT IN ('open', 'acknowledged', 'assigned', 'in_progress') THEN RETURN changed; END IF;
      CASE p_action
        WHEN 'complete' THEN
          next_status := 'completed';
          next_completed_at := changed_at;
          notice_title := 'Your repair was marked complete';
        WHEN 'cancel' THEN
          next_status := 'cancelled';
          next_day := NULL;
          next_slot := NULL;
          notice_title := 'Your repair request was cancelled';
        WHEN 'schedule' THEN
          IF p_scheduled_date IS NULL OR NOT isfinite(p_scheduled_date)
            OR p_scheduled_date < local_day
            OR (p_scheduled_time_slot IS NOT NULL AND p_scheduled_time_slot NOT IN ('morning', 'afternoon')) THEN
            RETURN invalid;
          END IF;
          next_day := p_scheduled_date;
          next_slot := p_scheduled_time_slot;
          notice_title := 'A repair visit was scheduled';
          notice_message := 'Your visit is scheduled for ' || to_char(next_day, 'FMDD Mon YYYY')
            || CASE next_slot WHEN 'morning' THEN ' in the morning'
                              WHEN 'afternoon' THEN ' in the afternoon' ELSE '' END || '.';
        ELSE
          next_day := NULL;
          next_slot := NULL;
          notice_title := 'Your scheduled repair visit was cleared';
      END CASE;
    WHEN 'close' THEN
      IF current_status <> 'completed' THEN RETURN changed; END IF;
      next_status := 'closed';
      notice_title := 'Your repair request was closed';
    WHEN 'reopen' THEN
      IF current_status NOT IN ('completed', 'closed', 'cancelled') THEN RETURN changed; END IF;
      next_status := 'acknowledged';
      next_completed_at := NULL;
      next_day := NULL;
      next_slot := NULL;
      notice_title := 'Your repair request was reopened';
    ELSE
      RETURN changed;
  END CASE;

  IF p_action IN ('acknowledge', 'start', 'complete', 'reopen') THEN
    next_acknowledged_at := coalesce(next_acknowledged_at, changed_at);
  END IF;
  IF ROW(next_status, next_acknowledged_at, next_completed_at, next_day, next_slot)
    IS NOT DISTINCT FROM ROW(repair.status, repair.acknowledged_at, repair.completed_at, repair.scheduled_date, repair.scheduled_time_slot) THEN
    RETURN '{"status":"unchanged"}'::jsonb;
  END IF;

  -- Keep the link stable until commit, with non-blocking acquisition to avoid
  -- deadlocking an unlink or lease operation with a different lock order.
  BEGIN
    SELECT tenant.user_id, lease.id INTO renter_id, renter_lease_id
    FROM public.tenants AS tenant
    JOIN public.leases AS lease ON lease.tenant_id = tenant.id
    WHERE tenant.id = repair.tenant_id AND tenant.created_by = p_actor_id
      AND (repair.lease_id IS NULL OR lease.id = repair.lease_id)
      AND tenant.user_id IS NOT NULL AND tenant.user_id <> p_actor_id
      AND tenant.status = 'active'
      AND lease.landlord_id = p_actor_id AND lease.unit_id = repair.unit_id
      AND lease.building_id IS NOT DISTINCT FROM property_building_id
      AND lease.status = 'active' AND lease.start_date <= local_day
      AND (lease.end_date IS NULL OR lease.end_date >= local_day)
    ORDER BY lease.start_date DESC, lease.id
    LIMIT 1 FOR SHARE OF tenant, lease NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RETURN changed;
  END;
  IF renter_id IS NOT NULL
    AND NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || renter_id::text, 0)) THEN
    RETURN changed;
  END IF;

  UPDATE public.maintenance_requests
  SET status = next_status,
      acknowledged_at = next_acknowledged_at,
      completed_at = next_completed_at,
      scheduled_date = next_day,
      scheduled_time_slot = next_slot
  WHERE id = repair.id;

  IF renter_id IS NOT NULL AND public.rent_notice_actor_active(renter_id) THEN
    INSERT INTO public.notifications (
      user_id, user_role, type, title, message, entity_type, entity_id, action_url, in_app, email, sms, metadata
    ) VALUES (
      renter_id, 'customer', 'maintenance_update', notice_title, notice_message,
      'maintenance', repair.id, '/dashboard/rent?lease=' || renter_lease_id::text
        || '&tab=repairs&repair=' || repair.id::text || '#repair-' || repair.id::text,
      true, false, false, jsonb_build_object('event', 'landlord_repair_updated', 'action', p_action)
    );
  END IF;

  RETURN jsonb_build_object('status', 'updated', 'unit_id', repair.unit_id, 'building_id', property_building_id);
END;
$$;

REVOKE ALL ON FUNCTION public.update_landlord_repair(uuid, uuid, text, timestamptz, text, date, text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_landlord_repair(uuid, uuid, text, timestamptz, text, date, text)
TO service_role;
