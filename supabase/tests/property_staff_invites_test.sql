-- These synthetic fixtures roll back with the suite verdict.
DO $suite$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  claimant uuid := gen_random_uuid();
  other_claimant uuid := gen_random_uuid();
  unverified uuid := gen_random_uuid();
  shared_claimant uuid := gen_random_uuid();
  existing_claimant uuid := gen_random_uuid();
  claimed_member uuid := gen_random_uuid();
  ambiguous_member uuid := gen_random_uuid();
  existing_member uuid := gen_random_uuid();
  foreign_member uuid := gen_random_uuid();
  result jsonb;
  code text;
  prior_code text;
  expected_state timestamptz;
  passed integer := 0;
BEGIN
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text;
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
  INSERT INTO auth.users (id, email, phone, phone_confirmed_at) VALUES
    (owner_id, 'invite-owner@test.invalid', NULL, NULL),
    (other_owner, 'invite-other-owner@test.invalid', NULL, NULL),
    (claimant, NULL, '254711399201', now() - interval '1 day'),
    (other_claimant, NULL, '254711399202', now() - interval '1 day'),
    (unverified, NULL, '254711399203', NULL),
    (shared_claimant, NULL, '254711399204', now() - interval '1 day'),
    (existing_claimant, 'invite-existing@test.invalid', NULL, NULL);
  INSERT INTO public.profiles (id, email, full_name) VALUES
    (owner_id, 'invite-owner@test.invalid', 'Invite owner'),
    (other_owner, 'invite-other-owner@test.invalid', 'Other owner'),
    (existing_claimant, 'invite-existing@test.invalid', 'Existing name');
  INSERT INTO public.user_roles (user_id, role) VALUES
    (owner_id, 'landlord'), (other_owner, 'landlord'), (existing_claimant, 'tenant');
  INSERT INTO public.landlord_settings (landlord_id, enable_staff_access) VALUES
    (owner_id, true), (other_owner, true);
  INSERT INTO public.property_staff (id, landlord_id, full_name, phone, email, access_property, access_maintenance) VALUES
    (claimed_member, owner_id, 'New team member', '+254711399201', 'invite-member@test.invalid', 'none', 'view'),
    (ambiguous_member, owner_id, 'Shared phone assignment', '+254711399204', 'invite-shared@test.invalid', 'none', 'none'),
    (existing_member, owner_id, 'Existing account assignment', '+254711399205', 'invite-existing@test.invalid', 'view', 'none'),
    (foreign_member, other_owner, 'Other owner assignment', '+254711399206', 'invite-other@test.invalid', 'none', 'none');

  IF EXISTS (
    SELECT 1 FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS api_role(name)
    WHERE has_schema_privilege(api_role.name, 'staff_access_private', 'USAGE')
      OR has_table_privilege(api_role.name, 'staff_access_private.property_staff_invites', 'SELECT, INSERT, UPDATE, DELETE')
  ) OR EXISTS (
    SELECT 1 FROM unnest(ARRAY['anon', 'authenticated']) AS api_role(name)
    CROSS JOIN unnest(ARRAY[
      'public.issue_property_staff_invite(uuid,uuid,timestamptz)', 'public.list_property_staff_invites(uuid)',
      'public.revoke_property_staff_invite(uuid,uuid,timestamptz)', 'public.claim_property_staff_invite(uuid,text)'
    ]) AS rpc(signature)
    WHERE has_function_privilege(api_role.name, rpc.signature, 'EXECUTE')
      OR NOT has_function_privilege('service_role', rpc.signature, 'EXECUTE')
  ) THEN RAISE EXCEPTION 'Invite data is private and RPCs are service-only'; END IF;
  passed := passed + 1;

  SET LOCAL ROLE service_role;
  result := public.issue_property_staff_invite(owner_id, foreign_member, NULL);
  IF result IS DISTINCT FROM '{"status":"unavailable"}'::jsonb
    OR public.revoke_property_staff_invite(owner_id, foreign_member, now()) IS DISTINCT FROM '{"status":"invalid"}'::jsonb
    OR public.list_property_staff_invites(other_owner) IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'Owners must not manage another portfolio';
  END IF;
  result := public.issue_property_staff_invite(owner_id, claimed_member, NULL);
  RESET ROLE;
  IF result->>'status' IS DISTINCT FROM 'issued' OR result->>'code' IS NULL
    OR result->>'code' COLLATE "C" !~ '^[0-9A-F]{32}$' THEN RAISE EXCEPTION 'Issue should return one high-entropy code'; END IF;
  code := result->>'code';
  expected_state := (result->>'expires_at')::timestamptz;
  IF NOT EXISTS (
    SELECT 1 FROM staff_access_private.property_staff_invites
    WHERE staff_id = claimed_member AND code_digest = sha256(convert_to(code, 'UTF8'))
      AND expires_at = expected_state AND expires_at - issued_at = interval '48 hours'
  ) OR public.list_property_staff_invites(owner_id) IS DISTINCT FROM jsonb_build_array(
    jsonb_build_object('staff_id', claimed_member, 'expires_at', expected_state)
  ) THEN RAISE EXCEPTION 'Only a digest persists and the owner sees safe expiry metadata'; END IF;
  passed := passed + 2;

  IF public.issue_property_staff_invite(owner_id, claimed_member, expected_state) IS DISTINCT FROM '{"status":"too_soon"}'::jsonb
    OR public.claim_property_staff_invite(unverified, code) IS DISTINCT FROM '{"status":"phone_required"}'::jsonb
    OR public.claim_property_staff_invite(other_claimant, code) IS DISTINCT FROM '{"status":"invalid"}'::jsonb
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id IN (claimant, other_claimant, unverified)) THEN
    RAISE EXCEPTION 'Issuance cooldown and phone proof must not provision profiles';
  END IF;
  passed := passed + 1;

  UPDATE staff_access_private.property_staff_invites SET issued_at = clock_timestamp() - interval '6 seconds'
  WHERE staff_id = claimed_member;
  prior_code := code;
  IF public.issue_property_staff_invite(owner_id, claimed_member, NULL) IS DISTINCT FROM '{"status":"stale"}'::jsonb THEN
    RAISE EXCEPTION 'A second initial create must preserve a current invitation';
  END IF;
  result := public.issue_property_staff_invite(owner_id, claimed_member, expected_state);
  code := result->>'code';
  IF result->>'status' IS DISTINCT FROM 'issued' OR code IS NOT DISTINCT FROM prior_code
    OR public.claim_property_staff_invite(claimant, prior_code) IS DISTINCT FROM '{"status":"invalid"}'::jsonb THEN
    RAISE EXCEPTION 'Rotating invalidates the previous code';
  END IF;
  IF public.issue_property_staff_invite(owner_id, claimed_member, expected_state) IS DISTINCT FROM '{"status":"stale"}'::jsonb
    OR public.revoke_property_staff_invite(owner_id, claimed_member, expected_state) IS DISTINCT FROM '{"status":"stale"}'::jsonb
    OR public.revoke_property_staff_invite(owner_id, claimed_member, NULL) IS DISTINCT FROM '{"status":"stale"}'::jsonb
    OR NOT EXISTS (
      SELECT 1 FROM staff_access_private.property_staff_invites
      WHERE staff_id = claimed_member AND code_digest = sha256(convert_to(code, 'UTF8'))
    ) THEN RAISE EXCEPTION 'Stale replacement and cancellation must preserve the new invitation'; END IF;
  expected_state := (result->>'expires_at')::timestamptz;
  passed := passed + 3;

  UPDATE public.landlord_settings SET enable_staff_access = false WHERE landlord_id = owner_id;
  IF public.list_property_staff_invites(owner_id) IS DISTINCT FROM '[]'::jsonb
    OR public.claim_property_staff_invite(claimant, code) IS DISTINCT FROM '{"status":"invalid"}'::jsonb
    OR public.issue_property_staff_invite(owner_id, claimed_member, expected_state) IS DISTINCT FROM '{"status":"unavailable"}'::jsonb
    OR public.revoke_property_staff_invite(owner_id, claimed_member, expected_state) IS DISTINCT FROM '{"status":"revoked"}'::jsonb THEN
    RAISE EXCEPTION 'Disabled setup blocks issuance and redemption but still allows owner revocation';
  END IF;
  UPDATE public.landlord_settings SET enable_staff_access = true WHERE landlord_id = owner_id;
  IF public.claim_property_staff_invite(claimant, code) IS DISTINCT FROM '{"status":"invalid"}'::jsonb THEN
    RAISE EXCEPTION 'A revoked code stays invalid after re-enabling team setup';
  END IF;
  passed := passed + 2;

  result := public.issue_property_staff_invite(owner_id, claimed_member, NULL);
  code := result->>'code';
  UPDATE staff_access_private.property_staff_invites SET issued_at = now() - interval '49 hours', expires_at = now() - interval '1 hour'
  WHERE staff_id = claimed_member RETURNING expires_at INTO expected_state;
  IF public.claim_property_staff_invite(claimant, code) IS DISTINCT FROM '{"status":"invalid"}'::jsonb
    OR public.list_property_staff_invites(owner_id) IS DISTINCT FROM '[]'::jsonb
    OR public.issue_property_staff_invite(owner_id, claimed_member, expected_state) IS DISTINCT FROM '{"status":"stale"}'::jsonb
    OR public.revoke_property_staff_invite(owner_id, claimed_member, expected_state) IS DISTINCT FROM '{"status":"stale"}'::jsonb THEN
    RAISE EXCEPTION 'Expired codes cannot be listed or redeemed';
  END IF;
  passed := passed + 1;

  result := public.issue_property_staff_invite(owner_id, claimed_member, NULL);
  code := result->>'code';
  expected_state := (result->>'expires_at')::timestamptz;
  UPDATE public.property_staff SET status = 'suspended' WHERE id = claimed_member;
  IF public.issue_property_staff_invite(owner_id, claimed_member, NULL) IS DISTINCT FROM '{"status":"unavailable"}'::jsonb
    OR public.issue_property_staff_invite(owner_id, claimed_member, expected_state) IS DISTINCT FROM '{"status":"stale"}'::jsonb
    OR public.revoke_property_staff_invite(owner_id, claimed_member, expected_state) IS DISTINCT FROM '{"status":"stale"}'::jsonb THEN
    RAISE EXCEPTION 'Suspended assignments cannot be invited';
  END IF;
  UPDATE public.property_staff SET status = 'invited' WHERE id = claimed_member;
  IF public.claim_property_staff_invite(claimant, code) IS DISTINCT FROM '{"status":"invalid"}'::jsonb
    OR EXISTS (SELECT 1 FROM staff_access_private.property_staff_invites WHERE staff_id = claimed_member) THEN
    RAISE EXCEPTION 'Pausing and restoring in the same transaction cannot revive a code';
  END IF;
  result := public.issue_property_staff_invite(owner_id, claimed_member, NULL);
  code := result->>'code';
  UPDATE public.property_staff SET access_maintenance = 'all', phone = '+254711399203' WHERE id = claimed_member;
  UPDATE public.property_staff SET access_maintenance = 'view', phone = '+254711399201' WHERE id = claimed_member;
  IF public.claim_property_staff_invite(claimant, code) IS DISTINCT FROM '{"status":"invalid"}'::jsonb THEN
    RAISE EXCEPTION 'Restoring earlier scope and phone cannot revive a code';
  END IF;
  passed := passed + 3;

  result := public.issue_property_staff_invite(owner_id, claimed_member, NULL);
  code := result->>'code';
  expected_state := (result->>'expires_at')::timestamptz;
  SET LOCAL ROLE service_role;
  result := public.claim_property_staff_invite(claimant, lower(substr(code, 1, 8) || '-' || substr(code, 9)));
  RESET ROLE;
  IF result IS DISTINCT FROM jsonb_build_object('status', 'linked', 'staff_id', claimed_member)
    OR NOT EXISTS (
      SELECT 1 FROM public.profiles WHERE id = claimant AND primary_role IS NULL AND phone = '+254711399201'
        AND email = 'staff-' || claimant::text || '@accounts.mitasafi.invalid'
    ) OR EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = claimant)
    OR NOT EXISTS (
      SELECT 1 FROM public.property_staff WHERE id = claimed_member AND landlord_id = owner_id AND user_id = claimant
        AND status = 'active' AND accepted_at IS NOT NULL AND access_property = 'none' AND access_maintenance = 'view'
    ) THEN RAISE EXCEPTION 'Claim should atomically create a roleless profile and activate its existing limited assignment'; END IF;
  passed := passed + 1;

  IF public.claim_property_staff_invite(claimant, code) IS DISTINCT FROM result
    OR public.claim_property_staff_invite(other_claimant, code) IS DISTINCT FROM '{"status":"invalid"}'::jsonb
    OR public.list_property_staff_invites(owner_id) IS DISTINCT FROM '[]'::jsonb
    OR public.issue_property_staff_invite(owner_id, claimed_member, expected_state) IS DISTINCT FROM '{"status":"stale"}'::jsonb
    OR public.revoke_property_staff_invite(owner_id, claimed_member, expected_state) IS DISTINCT FROM '{"status":"stale"}'::jsonb THEN
    RAISE EXCEPTION 'The short-lived receipt is idempotent for the same claimant and cannot grant access again';
  END IF;
  UPDATE public.property_staff SET status = 'suspended' WHERE id = claimed_member;
  UPDATE public.property_staff SET status = 'active' WHERE id = claimed_member;
  IF public.claim_property_staff_invite(claimant, code) IS DISTINCT FROM '{"status":"invalid"}'::jsonb THEN
    RAISE EXCEPTION 'Pausing even a claimed assignment invalidates the retry receipt';
  END IF;
  passed := passed + 2;

  result := public.issue_property_staff_invite(owner_id, ambiguous_member, NULL);
  code := result->>'code';
  UPDATE auth.users SET phone = '+254711399204', phone_confirmed_at = now() - interval '1 day' WHERE id = existing_claimant;
  IF public.claim_property_staff_invite(shared_claimant, code) IS DISTINCT FROM '{"status":"invalid"}'::jsonb
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = shared_claimant)
    OR NOT EXISTS (SELECT 1 FROM staff_access_private.property_staff_invites WHERE staff_id = ambiguous_member AND NOT claimed)
    OR NOT EXISTS (SELECT 1 FROM public.property_staff WHERE id = ambiguous_member AND status = 'invited' AND user_id IS NULL) THEN
    RAISE EXCEPTION 'Ambiguous verified phones roll back provisioning without consuming the invitation';
  END IF;
  passed := passed + 1;

  UPDATE auth.users SET phone = '254711399205' WHERE id = existing_claimant;
  result := public.issue_property_staff_invite(owner_id, existing_member, NULL);
  code := result->>'code';
  IF public.claim_property_staff_invite(existing_claimant, code) IS DISTINCT FROM jsonb_build_object('status', 'linked', 'staff_id', existing_member)
    OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = existing_claimant AND email = 'invite-existing@test.invalid'
      AND full_name = 'Existing name' AND phone IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = existing_claimant AND role = 'tenant' AND is_active)
    OR (SELECT count(*) FROM public.user_roles WHERE user_id = existing_claimant) <> 1 THEN
    RAISE EXCEPTION 'Existing profile information and product roles remain untouched';
  END IF;
  passed := passed + 1;

  result := public.issue_property_staff_invite(other_owner, foreign_member, NULL);
  IF result->>'status' IS DISTINCT FROM 'issued' THEN RAISE EXCEPTION 'Other owner issues for their own assignment'; END IF;
  DELETE FROM public.property_staff WHERE id = foreign_member;
  IF EXISTS (SELECT 1 FROM staff_access_private.property_staff_invites WHERE staff_id = foreign_member) THEN
    RAISE EXCEPTION 'Removing a staff assignment removes its invitation';
  END IF;
  passed := passed + 1;

  RAISE EXCEPTION 'PROPERTY_STAFF_INVITES_RESULT pass=% fail=0', passed;
END;
$suite$;
