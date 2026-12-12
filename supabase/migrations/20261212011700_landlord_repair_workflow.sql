-- Landlord maintenance decisions and the linked renter's inbox use one transaction.
-- Every maintenance update advances its revision, including existing team writes.
CREATE OR REPLACE FUNCTION public.advance_maintenance_revision()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  IF isfinite(OLD.updated_at) AND NEW.updated_at <= OLD.updated_at THEN
    NEW.updated_at := OLD.updated_at + interval '1 microsecond';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.advance_maintenance_revision() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER update_maintenance_updated_at
  BEFORE UPDATE ON public.maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION public.advance_maintenance_revision();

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

-- Keep the existing inbox read and dismiss behavior while protecting the
-- event and its private destination from client-side insertion or rewriting.
CREATE OR REPLACE FUNCTION public.guard_landlord_repair_notice()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.metadata->>'event' = 'landlord_repair_updated' OR OLD.type = 'maintenance_update' THEN
      IF (to_jsonb(NEW) - 'read_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'read_at') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Repair updates are recorded by the system.' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF NEW.metadata->>'event' = 'landlord_repair_updated' OR NEW.type = 'maintenance_update' THEN
    RAISE EXCEPTION 'Repair updates are recorded by the system.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_landlord_repair_notice() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER guard_landlord_repair_notice
  BEFORE INSERT OR UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.guard_landlord_repair_notice();
