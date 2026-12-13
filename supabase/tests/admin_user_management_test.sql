DO $$
DECLARE
  acting_admin uuid := gen_random_uuid();
  former_admin uuid := gen_random_uuid();
  roleless_user uuid := gen_random_uuid();
  auth_only_user uuid := gen_random_uuid();
  owner_user uuid := gen_random_uuid();
  pending_user uuid := gen_random_uuid();
  erased_user uuid := gen_random_uuid();
  missing_auth_user uuid := gen_random_uuid();
  external_user uuid := gen_random_uuid();
  linked_user uuid := gen_random_uuid();
  fixture_prefix text := 'admin-directory-' || gen_random_uuid()::text;
  provider_id uuid;
  building_id uuid := gen_random_uuid();
  unit_id uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  external_version timestamptz := statement_timestamp() + interval '12 days';
  blocked_version timestamptz;
  restored_version timestamptz;
  result jsonb;
  detail jsonb;
  rpc text;
  pass integer := 0;
BEGIN
  -- Extend only this rollback fixture to exercise the managed Supabase fields.
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS banned_until timestamptz;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS is_anonymous boolean;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;

  FOREACH rpc IN ARRAY ARRAY[
    'public.admin_list_users(uuid,text,text,text,integer)',
    'public.admin_get_user(uuid,uuid)',
    'public.admin_manage_user_sign_in(uuid,uuid,text,integer,timestamptz,text)',
    'public.admin_note_user(uuid,uuid,text)'
  ] LOOP
    IF has_function_privilege('anon', rpc, 'EXECUTE')
      OR has_function_privilege('authenticated', rpc, 'EXECUTE')
      OR NOT has_function_privilege('service_role', rpc, 'EXECUTE')
    THEN RAISE EXCEPTION 'Incorrect account directory privilege'; END IF;
  END LOOP;
  IF has_schema_privilege('service_role', 'admin_account_private', 'USAGE')
    OR has_schema_privilege('authenticated', 'admin_account_private', 'USAGE')
    OR has_function_privilege('service_role', 'public.admin_user_account_rows(uuid)', 'EXECUTE')
    OR has_table_privilege('service_role', 'admin_account_private.admin_user_case_text', 'SELECT')
    OR has_table_privilege('authenticated', 'admin_account_private.admin_managed_sign_in_blocks', 'SELECT')
  THEN RAISE EXCEPTION 'A private directory helper or table is exposed'; END IF;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES
    (acting_admin, fixture_prefix || '-acting@test.invalid'),
    (former_admin, fixture_prefix || '-former@test.invalid'),
    (roleless_user, fixture_prefix || '-roleless@test.invalid'),
    (auth_only_user, fixture_prefix || '-auth-only@test.invalid'),
    (owner_user, fixture_prefix || '-owner@test.invalid'),
    (pending_user, fixture_prefix || '-pending@test.invalid'),
    (erased_user, fixture_prefix || '-former-contact@test.invalid'),
    (missing_auth_user, fixture_prefix || '-missing-auth@test.invalid'),
    (external_user, fixture_prefix || '-external@test.invalid'),
    (linked_user, fixture_prefix || '-linked@test.invalid'),
    ('00000000-0000-0000-0000-000000000000', fixture_prefix || '-system@test.invalid')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.profiles (id, email, full_name)
    SELECT id, email, CASE WHEN id = erased_user THEN 'Old erased name' ELSE 'Directory Test User' END
    FROM auth.users WHERE id IN (
      acting_admin, former_admin, roleless_user, owner_user, pending_user, erased_user, missing_auth_user, external_user, linked_user
    );
  UPDATE auth.users SET is_anonymous = true WHERE id = auth_only_user;
  UPDATE auth.users SET deleted_at = statement_timestamp() WHERE id = missing_auth_user;
  UPDATE auth.users SET banned_until = external_version WHERE id = external_user;
  UPDATE auth.users SET phone = '+254711825911', phone_confirmed_at = statement_timestamp() WHERE id = linked_user;
  UPDATE public.profiles SET metadata = jsonb_build_object('deletion_requested_at', statement_timestamp())
    WHERE id = pending_user;
  UPDATE public.profiles SET metadata = jsonb_build_object('erased_at', statement_timestamp())
    WHERE id = erased_user;
  PERFORM public.grant_admin_role(acting_admin, 'Directory test operator');
  PERFORM public.grant_admin_role(former_admin, 'Former directory test operator');
  PERFORM public.revoke_admin_role(former_admin, 'Former directory test operator');
  INSERT INTO public.user_roles (user_id, role) VALUES (owner_user, 'landlord'), (owner_user, 'service_provider');
  INSERT INTO public.service_providers (user_id, business_name, phone, email, is_active, account_status)
    VALUES (owner_user, 'Directory test provider', '+254711000011', fixture_prefix || '-provider@test.invalid',
      false, 'suspended') RETURNING id INTO provider_id;
  INSERT INTO public.saved_providers (user_id, provider_id) VALUES (roleless_user, provider_id);
  INSERT INTO public.buildings (id, landlord_id, name, address, area, building_type)
    VALUES (building_id, owner_user, 'Directory test building', '9 Road', 'Nakuru', 'apartment');
  INSERT INTO public.units (id, landlord_id, building_id, unit_number, unit_type, monthly_rent)
    VALUES (unit_id, owner_user, building_id, 'Directory test unit', '1br', 12000);
  INSERT INTO public.tenants (id, created_by, user_id, full_name, phone)
    VALUES (tenant_id, owner_user, linked_user, 'Linked renter', '+254711825911');
  INSERT INTO public.leases (unit_id, tenant_id, landlord_id, start_date, end_date, monthly_rent, status)
    VALUES (unit_id, tenant_id, owner_user, current_date - 20, current_date + 40, 12000, 'active');
  INSERT INTO public.property_staff (landlord_id, full_name, phone, email)
    VALUES (owner_user, 'Linked team member', '+254711825911', fixture_prefix || '-staff@test.invalid');

  SET LOCAL ROLE service_role;
  IF public.admin_list_users(former_admin, '', 'all', 'all', 1)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.admin_get_user(roleless_user, acting_admin)->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.admin_get_user(acting_admin, gen_random_uuid())->>'outcome' IS DISTINCT FROM 'not_found'
    OR public.admin_get_user(acting_admin, '00000000-0000-0000-0000-000000000000')->>'outcome' IS DISTINCT FROM 'not_found'
    OR public.admin_note_user(former_admin, roleless_user, 'Rejected note')->>'outcome' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'Caller or target visibility is incorrect'; END IF;
  pass := pass + 1;

  detail := public.admin_get_user(acting_admin, auth_only_user)->'user';
  IF detail->>'email' IS DISTINCT FROM fixture_prefix || '-auth-only@test.invalid'
    OR detail->>'auth_present' IS DISTINCT FROM 'true' OR detail->>'is_anonymous' IS DISTINCT FROM 'true'
    OR detail->'categories' IS DISTINCT FROM '["unassigned"]'::jsonb
  THEN RAISE EXCEPTION 'Auth-only account disappeared or gained app roles'; END IF;
  detail := public.admin_get_user(acting_admin, owner_user)->'user';
  IF detail->'categories' IS DISTINCT FROM '["landlord", "provider"]'::jsonb
    OR detail->'provider'->>'status' IS DISTINCT FROM 'suspended'
    OR detail->'provider'->>'id' IS DISTINCT FROM provider_id::text
    OR detail->>'status' IS DISTINCT FROM 'active'
    OR detail->>'owned_building_count' IS DISTINCT FROM '1'
    OR jsonb_array_length(detail->'roles') IS DISTINCT FROM 2
  THEN RAISE EXCEPTION 'Multi-role or separately suspended provider account is misclassified'; END IF;
  detail := public.admin_get_user(acting_admin, former_admin)->'user';
  IF NOT detail->'categories' @> '["admin", "unassigned"]'::jsonb
    OR detail->'roles' IS DISTINCT FROM '[{"name":"admin","active":false}]'::jsonb
    OR detail->>'can_change_sign_in' IS DISTINCT FROM 'false'
  THEN RAISE EXCEPTION 'Former admin authority or protection is misclassified'; END IF;
  detail := public.admin_get_user(acting_admin, linked_user)->'user';
  IF detail->'categories' IS DISTINCT FROM '["renter", "staff"]'::jsonb
    OR detail->>'active_lease_count' IS DISTINCT FROM '1'
    OR detail->>'staff_assignment_count' IS DISTINCT FROM '1'
    OR jsonb_array_length(public.admin_list_users(acting_admin, linked_user::text, 'staff', 'all', 1)->'users') <> 1
  THEN RAISE EXCEPTION 'Actual renter and staff relationships are missing'; END IF;
  IF public.admin_get_user(acting_admin, roleless_user)->'user'->'categories'
    IS DISTINCT FROM '["customer", "unassigned"]'::jsonb
  THEN RAISE EXCEPTION 'A roleless account with saved provider evidence is missing from customers'; END IF;
  pass := pass + 1;

  detail := public.admin_get_user(acting_admin, erased_user)->'user';
  IF detail->>'status' IS DISTINCT FROM 'erased'
    OR detail->>'email' IS NOT NULL OR detail->>'name' IS NOT NULL OR detail->>'phone' IS NOT NULL
    OR jsonb_array_length(public.admin_list_users(acting_admin, fixture_prefix || '-former-contact', 'all', 'all', 1)->'users') <> 0
    OR jsonb_array_length(public.admin_list_users(acting_admin, 'Old erased name', 'all', 'all', 1)->'users') <> 0
    OR jsonb_array_length(public.admin_list_users(acting_admin, erased_user::text, 'all', 'erased', 1)->'users') <> 1
  THEN RAISE EXCEPTION 'Erased contact data is visible or its tombstone cannot be located by ID'; END IF;
  detail := public.admin_get_user(acting_admin, missing_auth_user)->'user';
  IF detail->>'status' IS DISTINCT FROM 'auth_missing' OR detail->>'auth_present' IS DISTINCT FROM 'false'
    OR detail->>'email' IS NOT NULL
    OR public.admin_get_user(acting_admin, pending_user)->'user'->>'status' IS DISTINCT FROM 'deletion_requested'
  THEN RAISE EXCEPTION 'Privacy and missing Auth states are incorrect'; END IF;
  pass := pass + 1;

  IF public.admin_note_user(acting_admin, acting_admin, 'Own operator note')->>'outcome' IS DISTINCT FROM 'ok'
    OR public.admin_note_user(acting_admin, former_admin, 'Other operator note')->>'outcome' IS DISTINCT FROM 'ok'
    OR public.admin_note_user(acting_admin, auth_only_user, E' \tFirst line\nSecond line\t ')->>'outcome' IS DISTINCT FROM 'ok'
  THEN RAISE EXCEPTION 'A current operator cannot record notes for a live account'; END IF;
  IF public.admin_note_user(acting_admin, roleless_user, 'Bad' || chr(127))->>'outcome' IS DISTINCT FROM 'invalid'
    OR public.admin_note_user(acting_admin, roleless_user, repeat('x', 501))->>'outcome' IS DISTINCT FROM 'invalid'
  THEN RAISE EXCEPTION 'Case notes accepted disallowed characters or length'; END IF;
  IF public.admin_note_user(acting_admin, erased_user, 'Rejected note')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.admin_note_user(acting_admin, pending_user, 'Rejected note')->>'outcome' IS DISTINCT FROM 'unavailable'
  THEN RAISE EXCEPTION 'Case notes accepted a protected privacy state'; END IF;
  IF public.admin_get_user(acting_admin, auth_only_user)->'user'->'history'->0->>'note'
      IS DISTINCT FROM E'First line\nSecond line'
  THEN RAISE EXCEPTION 'Case note text was not trimmed and preserved'; END IF;
  pass := pass + 1;

  IF public.admin_manage_user_sign_in(former_admin, roleless_user, 'block', 1, NULL, 'Denied')->>'outcome' IS DISTINCT FROM 'unavailable'
    OR public.admin_manage_user_sign_in(acting_admin, acting_admin, 'block', 1, NULL, 'Denied')->>'outcome' IS DISTINCT FROM 'protected'
    OR public.admin_manage_user_sign_in(acting_admin, former_admin, 'block', 1, NULL, 'Denied')->>'outcome' IS DISTINCT FROM 'protected'
    OR public.admin_manage_user_sign_in(acting_admin, pending_user, 'block', 1, NULL, 'Denied')->>'outcome' IS DISTINCT FROM 'protected'
    OR public.admin_manage_user_sign_in(acting_admin, erased_user, 'block', 1, NULL, 'Denied')->>'outcome' IS DISTINCT FROM 'protected'
    OR public.admin_manage_user_sign_in(acting_admin, external_user, 'restore', NULL, external_version, 'Denied')->>'outcome' IS DISTINCT FROM 'unmanaged'
    OR public.admin_manage_user_sign_in(acting_admin, roleless_user, 'block', 2, NULL, 'Denied')->>'outcome' IS DISTINCT FROM 'invalid'
  THEN RAISE EXCEPTION 'Sign-in operation bypasses protected, unrelated or invalid conditions'; END IF;
  pass := pass + 1;

  result := public.admin_manage_user_sign_in(acting_admin, roleless_user, 'block', 7, NULL, 'Synthetic restriction');
  detail := public.admin_get_user(acting_admin, roleless_user)->'user';
  blocked_version := (detail->>'ban_version')::timestamptz;
  IF result->>'outcome' IS DISTINCT FROM 'ok' OR detail->>'status' IS DISTINCT FROM 'sign_in_blocked'
    OR detail->>'ban_managed' IS DISTINCT FROM 'true' OR detail->>'can_change_sign_in' IS DISTINCT FROM 'true'
    OR blocked_version IS NULL OR blocked_version < statement_timestamp() + interval '7 days'
    OR public.admin_manage_user_sign_in(acting_admin, roleless_user, 'block', 7, NULL, 'Duplicate')->>'outcome' IS DISTINCT FROM 'stale'
    OR public.admin_manage_user_sign_in(acting_admin, roleless_user, 'restore', NULL, NULL, 'Stale')->>'outcome' IS DISTINCT FROM 'stale'
  THEN RAISE EXCEPTION 'Managed sign-in block or version protection failed'; END IF;
  BEGIN
    PERFORM public.grant_admin_role(roleless_user, 'Must not grant admin during a managed restriction');
    RAISE EXCEPTION 'A managed restriction and active admin privilege coexist';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  pass := pass + 1;

  result := public.admin_manage_user_sign_in(acting_admin, roleless_user, 'restore', NULL, blocked_version, 'Restriction reviewed');
  detail := public.admin_get_user(acting_admin, roleless_user)->'user';
  restored_version := (detail->>'ban_version')::timestamptz;
  IF result->>'outcome' IS DISTINCT FROM 'ok' OR detail->>'status' IS DISTINCT FROM 'active'
    OR detail->>'ban_managed' IS DISTINCT FROM 'false' OR restored_version IS NULL OR restored_version >= blocked_version
    OR jsonb_array_length(detail->'history') IS DISTINCT FROM 2
    OR public.admin_manage_user_sign_in(acting_admin, roleless_user, 'block', 1, NULL, 'Stale')->>'outcome' IS DISTINCT FROM 'stale'
    OR public.admin_manage_user_sign_in(acting_admin, roleless_user, 'restore', NULL, blocked_version, 'Duplicate')->>'outcome' IS DISTINCT FROM 'stale'
  THEN RAISE EXCEPTION 'Restoring sign-in fails versioning or transactional auditing'; END IF;
  pass := pass + 1;
  RESET ROLE;

  INSERT INTO auth.users (id, email, created_at)
    SELECT gen_random_uuid(), fixture_prefix || '-pagination-' || n || '@test.invalid',
      statement_timestamp() + make_interval(secs => n)
    FROM generate_series(1, 27) AS n;
  SET LOCAL ROLE service_role;
  result := public.admin_list_users(acting_admin, fixture_prefix || '-pagination', 'unassigned', 'active', 1);
  IF jsonb_array_length(result->'users') IS DISTINCT FROM 25 OR result->>'has_more' IS DISTINCT FROM 'true'
    OR result->'users'->0->>'email' IS DISTINCT FROM fixture_prefix || '-pagination-27@test.invalid'
  THEN RAISE EXCEPTION 'First page size or ordering is incorrect'; END IF;
  result := public.admin_list_users(acting_admin, fixture_prefix || '-pagination', 'unassigned', 'active', 2);
  IF jsonb_array_length(result->'users') IS DISTINCT FROM 2 OR result->>'has_more' IS DISTINCT FROM 'false'
    OR result->'users'->1->>'email' IS DISTINCT FROM fixture_prefix || '-pagination-1@test.invalid'
  THEN RAISE EXCEPTION 'Later page results were truncated or repeated'; END IF;
  pass := pass + 1;
  RESET ROLE;

  UPDATE public.profiles SET metadata = jsonb_build_object('erased_at', statement_timestamp()) WHERE id = roleless_user;
  IF EXISTS (SELECT 1 FROM admin_account_private.admin_user_case_text WHERE user_id = roleless_user)
    OR EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'admin_user' AND entity_id = roleless_user
      AND details::text ILIKE '%Synthetic restriction%')
    OR (SELECT count(*) FROM public.audit_log WHERE entity_type = 'admin_user' AND entity_id = roleless_user) <> 2
  THEN RAISE EXCEPTION 'Account erasure failed to purge case text while preserving classified audit events'; END IF;
  pass := pass + 1;

  RAISE EXCEPTION 'ADMIN_USER_MANAGEMENT_RESULT pass=% fail=0', pass;
END;
$$;
