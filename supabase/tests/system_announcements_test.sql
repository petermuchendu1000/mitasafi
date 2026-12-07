DO $$
DECLARE
  mutation constant text := 'public.mutate_admin_announcement(uuid,text,uuid,text,text,text,timestamptz,integer)';
  preview constant text := 'public.preview_admin_announcement(uuid,text)';
  admin_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  dual_role_id uuid := gen_random_uuid();
  inactive_role_id uuid := gen_random_uuid();
  erased_id uuid := gen_random_uuid();
  linked_tenant_id uuid := gen_random_uuid();
  future_tenant_id uuid := gen_random_uuid();
  building_id uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  future_unit_id uuid := gen_random_uuid();
  tenancy_id uuid := gen_random_uuid();
  future_tenancy_id uuid := gen_random_uuid();
  announcement_id uuid := gen_random_uuid();
  archived_draft_id uuid := gen_random_uuid();
  empty_audience_id uuid := gen_random_uuid();
  broad_id uuid := gen_random_uuid();
  announcement public.admin_system_announcements%ROWTYPE;
  version timestamptz;
  draft_version timestamptz;
  published_version timestamptz;
  response jsonb;
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  baseline_provider integer;
  baseline_landlord integer;
  baseline_tenant integer;
  baseline_customer integer;
  baseline_all integer;
  provider_count integer;
  all_count integer;
  pass integer := 0;
BEGIN
  IF has_function_privilege('anon', preview, 'EXECUTE') OR has_function_privilege('authenticated', preview, 'EXECUTE')
    OR has_function_privilege('anon', mutation, 'EXECUTE') OR has_function_privilege('authenticated', mutation, 'EXECUTE')
    OR NOT has_function_privilege('service_role', preview, 'EXECUTE') OR NOT has_function_privilege('service_role', mutation, 'EXECUTE')
    OR has_function_privilege('service_role', 'public.system_announcement_recipients(text)', 'EXECUTE')
    OR has_table_privilege('authenticated', 'public.admin_system_announcements', 'SELECT')
    OR has_table_privilege('service_role', 'public.admin_system_announcements', 'UPDATE') THEN
    RAISE EXCEPTION 'Announcements bypassed their private read or mutation boundary';
  END IF;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES (admin_id, 'announcement-admin@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES (admin_id, 'announcement-admin@test.invalid');
  PERFORM public.grant_admin_role(admin_id, 'Announcement QA fixture');
  baseline_provider := public.preview_admin_announcement(admin_id, 'provider');
  baseline_landlord := public.preview_admin_announcement(admin_id, 'landlord');
  baseline_tenant := public.preview_admin_announcement(admin_id, 'tenant');
  baseline_customer := public.preview_admin_announcement(admin_id, 'customer');
  baseline_all := public.preview_admin_announcement(admin_id, 'all');

  IF baseline_provider = 0 THEN
    PERFORM public.mutate_admin_announcement(admin_id, 'create', empty_audience_id, 'No provider notice', 'In-app only', 'provider');
    SELECT updated_at INTO STRICT version FROM public.admin_system_announcements WHERE id = empty_audience_id;
    response := public.mutate_admin_announcement(admin_id, 'publish', empty_audience_id, p_expected_updated_at => version,
      p_expected_recipient_count => 0);
    IF response->>'outcome' IS DISTINCT FROM 'no_recipients' OR response->>'recipient_count' IS DISTINCT FROM '0'
      OR EXISTS (SELECT 1 FROM public.notifications WHERE metadata->>'announcement_id' = empty_audience_id::text)
      OR (SELECT status FROM public.admin_system_announcements WHERE id = empty_audience_id) <> 'draft' THEN
      RAISE EXCEPTION 'An empty audience sent a notice or changed the draft state';
    END IF;
    pass := pass + 1;
  END IF;

  INSERT INTO auth.users (id, email) VALUES (customer_id, 'announcement-customer@test.invalid'),
    (dual_role_id, 'announcement-dual@test.invalid'), (inactive_role_id, 'announcement-inactive@test.invalid'),
    (erased_id, 'announcement-erased@test.invalid'), (linked_tenant_id, 'announcement-linked@test.invalid'),
    (future_tenant_id, 'announcement-future@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES (customer_id, 'announcement-customer@test.invalid'),
    (dual_role_id, 'announcement-dual@test.invalid'), (inactive_role_id, 'announcement-inactive@test.invalid'),
    (erased_id, 'announcement-erased@test.invalid'), (linked_tenant_id, 'announcement-linked@test.invalid'),
    (future_tenant_id, 'announcement-future@test.invalid');
  INSERT INTO public.user_roles (user_id, role, is_active) VALUES
    (dual_role_id, 'service_provider', true), (dual_role_id, 'landlord', true),
    (inactive_role_id, 'service_provider', false), (erased_id, 'service_provider', true);
  UPDATE public.profiles SET email = 'erased-' || replace(erased_id::text, '-', '') || '@erased.invalid',
    metadata = jsonb_build_object('erased_at', statement_timestamp()) WHERE id = erased_id;

  INSERT INTO public.buildings (id, landlord_id, name, address, area, building_type)
  VALUES (building_id, dual_role_id, 'Fixture building', 'Test Road', 'Test district', 'apartment');
  INSERT INTO public.units (id, landlord_id, building_id, unit_number, unit_type, monthly_rent) VALUES
    (unit_id, dual_role_id, building_id, 'A-01', '1br', 8000),
    (future_unit_id, dual_role_id, building_id, 'A-02', '1br', 8000);
  INSERT INTO public.tenants (id, created_by, full_name, phone, user_id, status) VALUES
    (tenancy_id, dual_role_id, 'Current fixture tenant', '0700000821', linked_tenant_id, 'active'),
    (future_tenancy_id, dual_role_id, 'Future fixture tenant', '0700000822', future_tenant_id, 'active');
  INSERT INTO public.leases (unit_id, tenant_id, landlord_id, start_date, monthly_rent, status) VALUES
    (unit_id, tenancy_id, dual_role_id, today - 1, 8000, 'active'),
    (future_unit_id, future_tenancy_id, dual_role_id, today + 1, 8000, 'active');

  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.preview_admin_announcement(admin_id, 'all');
    RAISE EXCEPTION 'Authenticated caller could impersonate an admin';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.preview_admin_announcement(customer_id, 'all');
    RAISE EXCEPTION 'Service caller accepted a non-admin reader';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.mutate_admin_announcement(customer_id, 'create', announcement_id, 'Incorrect', 'Incorrect', 'all');
    RAISE EXCEPTION 'Service caller accepted a non-admin writer';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  pass := pass + 1;

  provider_count := public.preview_admin_announcement(admin_id, 'provider');
  all_count := public.preview_admin_announcement(admin_id, 'all');
  IF provider_count <> baseline_provider + 1 OR all_count <> baseline_all + 5
    OR public.preview_admin_announcement(admin_id, 'landlord') <> baseline_landlord + 1
    OR public.preview_admin_announcement(admin_id, 'tenant') <> baseline_tenant + 1
    OR public.preview_admin_announcement(admin_id, 'customer') <> baseline_customer + 3 THEN
    RAISE EXCEPTION 'Audience membership did not account for current tenancy, multi-role, active roles, and erasure';
  END IF;
  pass := pass + 1;

  BEGIN
    PERFORM public.mutate_admin_announcement(admin_id, 'create', announcement_id, E'Split\nTitle', 'Hidden', 'all');
    RAISE EXCEPTION 'A multiline title was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.mutate_admin_announcement(admin_id, 'create', announcement_id, 'Valid', repeat('x', 1201), 'all');
    RAISE EXCEPTION 'An oversized message was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.mutate_admin_announcement(admin_id, 'create', announcement_id, U&'Split\2028Title', 'Hidden', 'all');
    RAISE EXCEPTION 'A Unicode line break in the title was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.mutate_admin_announcement(admin_id, 'create', announcement_id, 'Valid', U&'\2009\00A0', 'all');
    RAISE EXCEPTION 'A Unicode whitespace-only message was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF public.mutate_admin_announcement(admin_id, 'create', announcement_id, '  Planned downtime  ', E'\tFirst line\r\nSecond line  ',
      'landlord')->>'outcome' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'A validated draft could not be created';
  END IF;
  SELECT * INTO STRICT announcement FROM public.admin_system_announcements WHERE id = announcement_id;
  draft_version := announcement.updated_at;
  IF announcement.title IS DISTINCT FROM 'Planned downtime' OR announcement.message IS DISTINCT FROM E'First line\nSecond line'
    OR announcement.status <> 'draft' OR announcement.recipient_count IS NOT NULL
    OR EXISTS (SELECT 1 FROM public.notifications WHERE metadata->>'announcement_id' = announcement_id::text)
    OR public.mutate_admin_announcement(admin_id, 'create', announcement_id, 'Planned downtime', E'First line\nSecond line',
      'landlord')->>'outcome' IS DISTINCT FROM 'unchanged' THEN
    RAISE EXCEPTION 'Draft leaked to an inbox, was not normalized, or retry duplicated it';
  END IF;
  pass := pass + 1;

  IF public.mutate_admin_announcement(admin_id, 'edit', announcement_id, 'Service window', 'Provider copy', 'provider', draft_version)
    ->>'outcome' IS DISTINCT FROM 'updated' THEN RAISE EXCEPTION 'Draft active edit failed'; END IF;
  SELECT updated_at INTO STRICT version FROM public.admin_system_announcements WHERE id = announcement_id;
  IF version <= draft_version OR public.mutate_admin_announcement(admin_id, 'edit', announcement_id, 'Old title', 'Old message', 'all', draft_version)
    ->>'outcome' IS DISTINCT FROM 'stale'
    OR public.mutate_admin_announcement(admin_id, 'edit', announcement_id, 'Service window', 'Provider copy', 'provider', draft_version)
      ->>'outcome' IS DISTINCT FROM 'unchanged' THEN
    RAISE EXCEPTION 'Concurrent draft review allowed a stale update or rejected an idempotent retry';
  END IF;
  pass := pass + 1;

  response := public.mutate_admin_announcement(admin_id, 'publish', announcement_id, p_expected_updated_at => version,
    p_expected_recipient_count => provider_count + 1);
  IF response->>'outcome' IS DISTINCT FROM 'audience_changed' OR (response->>'recipient_count')::integer IS DISTINCT FROM provider_count
    OR EXISTS (SELECT 1 FROM public.notifications WHERE metadata->>'announcement_id' = announcement_id::text) THEN
    RAISE EXCEPTION 'Changed audience inserted notices or failed to return its current count';
  END IF;
  response := public.mutate_admin_announcement(admin_id, 'publish', announcement_id, p_expected_updated_at => version,
    p_expected_recipient_count => provider_count);
  SELECT * INTO STRICT announcement FROM public.admin_system_announcements WHERE id = announcement_id;
  published_version := announcement.updated_at;
  IF response->>'outcome' IS DISTINCT FROM 'published' OR (response->>'recipient_count')::integer IS DISTINCT FROM provider_count
    OR announcement.status <> 'published' OR announcement.published_at IS NULL OR announcement.updated_at <= version
    OR announcement.recipient_count IS DISTINCT FROM provider_count OR
    (SELECT count(*) FROM public.notifications WHERE metadata->>'announcement_id' = announcement_id::text) <> provider_count
    OR (SELECT count(*) FROM public.notifications WHERE metadata->>'announcement_id' = announcement_id::text
      AND user_id = dual_role_id AND user_role = 'provider' AND type = 'system_announcement'
      AND in_app IS TRUE AND email IS FALSE AND sms IS FALSE AND is_read IS FALSE
      AND title = 'Service window' AND message = 'Provider copy' AND action_url IS NULL) <> 1
    OR EXISTS (SELECT 1 FROM public.notifications WHERE metadata->>'announcement_id' = announcement_id::text
      AND user_id IN (admin_id, customer_id, inactive_role_id, erased_id, linked_tenant_id)) THEN
    RAISE EXCEPTION 'Publication leaked to a wrong account or delivery channel, or the count was incorrect';
  END IF;
  pass := pass + 1;

  IF public.mutate_admin_announcement(admin_id, 'publish', announcement_id, p_expected_updated_at => version,
      p_expected_recipient_count => provider_count)->>'outcome' IS DISTINCT FROM 'unchanged'
    OR public.mutate_admin_announcement(admin_id, 'edit', announcement_id, 'Edited', 'Edited', 'all', published_version)
      ->>'outcome' IS DISTINCT FROM 'invalid_state'
    OR public.mutate_admin_announcement(admin_id, 'archive', announcement_id, p_expected_updated_at => published_version)
      ->>'outcome' IS DISTINCT FROM 'archived'
    OR public.mutate_admin_announcement(admin_id, 'archive', announcement_id, p_expected_updated_at => published_version)
      ->>'outcome' IS DISTINCT FROM 'unchanged' THEN
    RAISE EXCEPTION 'Final states were editable, or a retried operation diverged';
  END IF;
  SELECT * INTO STRICT announcement FROM public.admin_system_announcements WHERE id = announcement_id;
  IF announcement.status <> 'archived' OR announcement.archived_at IS NULL OR announcement.published_at IS NULL
    OR announcement.recipient_count IS DISTINCT FROM provider_count
    OR (SELECT count(*) FROM public.notifications WHERE metadata->>'announcement_id' = announcement_id::text) <> provider_count
    OR (SELECT count(*) FROM public.audit_log WHERE entity_type = 'system_announcement' AND entity_id = announcement_id) <> 4
    OR EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'system_announcement' AND entity_id = announcement_id
      AND (user_id IS DISTINCT FROM admin_id OR details - 'audience' - 'recipient_count' <> '{}'::jsonb)) THEN
    RAISE EXCEPTION 'Archive recalled delivered notices, or mutation history copied private contents or duplicated actions';
  END IF;
  pass := pass + 1;

  PERFORM public.mutate_admin_announcement(admin_id, 'create', archived_draft_id, 'Draft alone', 'Save only', 'tenant');
  SELECT updated_at INTO STRICT version FROM public.admin_system_announcements WHERE id = archived_draft_id;
  IF public.mutate_admin_announcement(admin_id, 'archive', archived_draft_id, p_expected_updated_at => version)
    ->>'outcome' IS DISTINCT FROM 'archived' THEN RAISE EXCEPTION 'An unneeded draft could not be archived'; END IF;
  SELECT * INTO STRICT announcement FROM public.admin_system_announcements WHERE id = archived_draft_id;
  IF announcement.published_at IS NOT NULL OR announcement.recipient_count IS NOT NULL
    OR public.mutate_admin_announcement(admin_id, 'publish', archived_draft_id, p_expected_updated_at => announcement.updated_at,
      p_expected_recipient_count => baseline_tenant + 1)->>'outcome' IS DISTINCT FROM 'invalid_state' THEN
    RAISE EXCEPTION 'An archived draft gained delivery evidence or could still publish';
  END IF;
  pass := pass + 1;

  PERFORM public.mutate_admin_announcement(admin_id, 'create', broad_id, 'Notice to all', 'In Notifications', 'all');
  SELECT updated_at INTO STRICT version FROM public.admin_system_announcements WHERE id = broad_id;
  response := public.mutate_admin_announcement(admin_id, 'publish', broad_id, p_expected_updated_at => version,
    p_expected_recipient_count => all_count);
  IF response->>'outcome' IS DISTINCT FROM 'published'
    OR (SELECT count(*) FROM public.notifications WHERE metadata->>'announcement_id' = broad_id::text AND user_id = dual_role_id) <> 1
    OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE metadata->>'announcement_id' = broad_id::text AND user_id = linked_tenant_id
      AND user_role = 'tenant')
    OR EXISTS (SELECT 1 FROM public.notifications WHERE metadata->>'announcement_id' = broad_id::text AND user_id IN (admin_id, erased_id)) THEN
    RAISE EXCEPTION 'Broad delivery duplicated multiple roles, omitted a current tenant, or included a non-marketplace account. Result: %', response;
  END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', linked_tenant_id::text, true);
  SET LOCAL ROLE authenticated;
  IF (SELECT count(*) FROM public.notifications WHERE metadata->>'announcement_id' = broad_id::text) <> 1 THEN
    RAISE EXCEPTION 'Recipient cannot read their own notice, or can read other accounts’ inboxes';
  END IF;
  RESET ROLE;
  pass := pass + 1;

  PERFORM public.erase_account(linked_tenant_id, 'Test recipient requested erasure');
  IF EXISTS (SELECT 1 FROM public.notifications WHERE metadata->>'announcement_id' = broad_id::text AND user_id = linked_tenant_id)
    OR (SELECT recipient_count FROM public.admin_system_announcements WHERE id = broad_id) IS DISTINCT FROM all_count THEN
    RAISE EXCEPTION 'Erasure left an inbox row or changed immutable historical delivery count';
  END IF;
  PERFORM public.revoke_admin_role(admin_id, 'Announcement QA revoked fixture');
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.preview_admin_announcement(admin_id, 'all');
    RAISE EXCEPTION 'Revoked admin could still preview a publication';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  pass := pass + 1;

  RAISE EXCEPTION 'SYSTEM_ANNOUNCEMENTS_RESULT pass=% fail=0', pass;
END;
$$;
