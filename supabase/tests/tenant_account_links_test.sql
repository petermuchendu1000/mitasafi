DO $test$
<<fixture>>
DECLARE
  owner_id uuid := gen_random_uuid();
  other_owner uuid := gen_random_uuid();
  renter_id uuid := gen_random_uuid();
  stranger_id uuid := gen_random_uuid();
  unconfirmed_id uuid := gen_random_uuid();
  tenant_id uuid := gen_random_uuid();
  other_tenant uuid := gen_random_uuid();
  home_unit uuid := gen_random_uuid();
  prior_unit uuid := gen_random_uuid();
  wrong_unit uuid := gen_random_uuid();
  home_building uuid := gen_random_uuid();
  foreign_building uuid := gen_random_uuid();
  home_lease uuid := gen_random_uuid();
  prior_lease uuid := gen_random_uuid();
  foreign_lease uuid := gen_random_uuid();
  attempt_id uuid := gen_random_uuid();
  original_roles integer;
  attempts integer;
  groups integer := 0;
  invite jsonb;
  first_code text;
  usable_code text;
  result jsonb;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc AS fn JOIN pg_namespace AS ns ON ns.oid = fn.pronamespace
    WHERE ns.nspname = 'public' AND fn.proname IN ('get_tenant_account_link', 'issue_tenant_account_invite',
      'revoke_tenant_account_invite', 'claim_tenant_account', 'unlink_tenant_account')
      AND (has_function_privilege('anon', fn.oid, 'EXECUTE') OR has_function_privilege('authenticated', fn.oid, 'EXECUTE')
        OR NOT has_function_privilege('service_role', fn.oid, 'EXECUTE'))
  ) OR has_table_privilege('authenticated', 'public.tenant_account_invites', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('service_role', 'public.tenant_account_invites', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('authenticated', 'public.tenant_account_claim_limits', 'SELECT,INSERT,UPDATE,DELETE')
  THEN RAISE EXCEPTION 'Unsafe tenant account privileges'; END IF;
  groups := groups + 1;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tenant_account_claim_limits'::regclass
      AND conname = 'tenant_account_claim_limits_actor_id_fkey'
      AND confrelid = 'public.profiles'::regclass
      AND confdeltype = 'c' AND convalidated
  ) THEN RAISE EXCEPTION 'Tenant account limits must cascade from public.profiles'; END IF;
  groups := groups + 1;
  -- The CI bootstrap has the minimal auth.users shape. Mirror the managed
  -- confirmed-address field in this transaction without changing production auth.
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;
  INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
    (owner_id, 'tenant-link-owner@test.invalid', statement_timestamp()),
    (other_owner, 'tenant-link-other-owner@test.invalid', statement_timestamp()),
    (renter_id, 'tenant-link-renter@test.invalid', statement_timestamp()),
    (stranger_id, 'tenant-link-stranger@test.invalid', statement_timestamp()),
    (unconfirmed_id, 'tenant-link-unconfirmed@test.invalid', NULL);
  INSERT INTO public.profiles (id, email)
  SELECT id, CASE id WHEN stranger_id THEN 'tenant-link-renter@test.invalid' WHEN renter_id THEN 'old-profile@test.invalid' ELSE email END
  FROM auth.users WHERE id IN (owner_id, other_owner, renter_id, stranger_id, unconfirmed_id);
  INSERT INTO public.user_roles (user_id, role, is_active) VALUES (owner_id, 'landlord', true), (other_owner, 'landlord', true);
  SELECT count(*) INTO original_roles FROM public.user_roles WHERE user_id = renter_id;
  INSERT INTO public.buildings (id, landlord_id, name, address, area, building_type)
  VALUES (home_building, owner_id, 'Claim Block', '9 Rd', 'Nakuru', 'apartment'),
    (foreign_building, other_owner, 'Private Other Block', '10 Rd', 'Nakuru', 'apartment');
  INSERT INTO public.units (id, landlord_id, building_id, unit_number, unit_type, monthly_rent)
  VALUES (home_unit, owner_id, home_building, 'Claim B12', '1br', 12000),
    (prior_unit, owner_id, NULL, 'Claim B10', '1br', 12000),
    (wrong_unit, other_owner, foreign_building, 'Claim X99', '1br', 23000);
  INSERT INTO public.tenants (id, created_by, full_name, phone, email, notes)
  VALUES (tenant_id, owner_id, 'Claim Renter', '+254711000011', 'old-contact@test.invalid', 'Private landlord note'),
    (other_tenant, other_owner, 'Different Tenant', '+254711000012', 'other@test.invalid', NULL);
  INSERT INTO public.leases (id, unit_id, tenant_id, landlord_id, start_date, end_date, monthly_rent, status)
  VALUES (home_lease, home_unit, tenant_id, owner_id, current_date - 20, current_date + 40, 12000, 'active'),
    (prior_lease, prior_unit, tenant_id, owner_id, current_date - 90, current_date - 21, 12000, 'expired'),
    (foreign_lease, wrong_unit, other_tenant, other_owner, current_date - 5, current_date + 50, 23000, 'active');
  INSERT INTO public.payments (lease_id, amount, status, payment_type, payment_date, payment_method)
  VALUES (home_lease, 12000, 'confirmed', 'rent', current_date, 'mpesa');

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.tenants SET user_id = renter_id WHERE id = tenant_id;
    RAISE EXCEPTION 'Owner bypassed claim through tenant update';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.tenants (created_by, user_id, full_name, phone)
    VALUES (owner_id, renter_id, 'Unverified association', '+254711000013');
    RAISE EXCEPTION 'Owner bypassed claim through tenant insert';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.claim_tenant_account(owner_id, 'ABCD-EFGH-JKLM-NPQR');
    RAISE EXCEPTION 'Authenticated caller executed privileged RPC';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  groups := groups + 1;

  PERFORM set_config('request.jwt.claim.sub', renter_id::text, true);
  SET LOCAL ROLE authenticated;
  IF EXISTS (SELECT 1 FROM public.tenant_self WHERE id = tenant_id)
    OR EXISTS (SELECT 1 FROM public.leases WHERE id = home_lease) THEN
    RAISE EXCEPTION 'Unlinked renter can see the tenancy';
  END IF;
  RESET ROLE;
  SET LOCAL ROLE service_role;
  IF public.get_tenant_account_link(owner_id, tenant_id)->>'status' IS DISTINCT FROM 'unlinked'
    OR public.get_tenant_account_link(other_owner, tenant_id)->>'status' IS DISTINCT FROM 'unavailable'
    OR public.issue_tenant_account_invite(other_owner, tenant_id, 'tenant-link-renter@test.invalid')->>'status' IS DISTINCT FROM 'unavailable'
    OR public.issue_tenant_account_invite(owner_id, tenant_id, 'invalid-address')->>'status' IS DISTINCT FROM 'invalid_email'
    OR public.revoke_tenant_account_invite(other_owner, tenant_id)->>'status' IS DISTINCT FROM 'unavailable'
    OR public.unlink_tenant_account(other_owner, tenant_id)->>'status' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'Owner isolation or email validation failed';
  END IF;
  groups := groups + 1;

  invite := public.issue_tenant_account_invite(owner_id, tenant_id, ' Tenant-Link-Renter@Test.Invalid ');
  first_code := invite->>'code';
  IF invite->>'status' IS DISTINCT FROM 'issued' OR first_code IS NULL
    OR first_code !~ '^([23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-){3}[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$'
    OR (invite->>'expires_at')::timestamptz NOT BETWEEN statement_timestamp() + interval '47 hours' AND statement_timestamp() + interval '49 hours'
    OR public.get_tenant_account_link(owner_id, tenant_id)->>'status' IS DISTINCT FROM 'invited'
    OR public.get_tenant_account_link(owner_id, tenant_id)->>'invite_email' IS DISTINCT FROM 't•••@test.invalid'
    OR public.get_tenant_account_link(owner_id, tenant_id) ? 'code'
    OR public.issue_tenant_account_invite(owner_id, tenant_id, 'tenant-link-renter@test.invalid')->>'status' IS DISTINCT FROM 'rate_limited' THEN
    RAISE EXCEPTION 'Invite issuance, one-time display or repeat protection failed';
  END IF;
  IF public.claim_tenant_account(stranger_id, first_code)->>'status' IS DISTINCT FROM 'invalid'
    OR public.claim_tenant_account(unconfirmed_id, first_code)->>'status' IS DISTINCT FROM 'email_required' THEN
    RAISE EXCEPTION 'Unverified email or editable profile email permitted a claim';
  END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.tenants WHERE id = tenant_id AND user_id IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM public.tenant_account_invites WHERE tenant_account_invites.tenant_id = fixture.tenant_id
      AND code_digest = sha256(convert_to(replace(first_code, '-', ''), 'UTF8')) AND invite_email <> 'tenant-link-renter@test.invalid') THEN
    RAISE EXCEPTION 'Wrong account changed access or stored invitation unmasked';
  END IF;
  groups := groups + 1;

  UPDATE public.tenant_account_invites SET issued_at = clock_timestamp() - interval '49 hours',
    expires_at = clock_timestamp() - interval '1 hour' WHERE tenant_account_invites.tenant_id = fixture.tenant_id;
  SET LOCAL ROLE service_role;
  IF public.claim_tenant_account(renter_id, first_code)->>'status' IS DISTINCT FROM 'invalid'
    OR public.get_tenant_account_link(owner_id, tenant_id)->>'status' IS DISTINCT FROM 'unlinked' THEN
    RAISE EXCEPTION 'Expired invitation accepted or shown as open';
  END IF;
  usable_code := public.issue_tenant_account_invite(owner_id, tenant_id, 'tenant-link-renter@test.invalid')->>'code';
  IF usable_code IS NULL OR usable_code = first_code
    OR public.revoke_tenant_account_invite(owner_id, tenant_id)->>'status' IS DISTINCT FROM 'revoked'
    OR public.revoke_tenant_account_invite(owner_id, tenant_id)->>'status' IS DISTINCT FROM 'revoked'
    OR public.claim_tenant_account(renter_id, usable_code)->>'status' IS DISTINCT FROM 'invalid' THEN
    RAISE EXCEPTION 'Rotation, revocation or idempotent cancel failed';
  END IF;
  FOR i IN 1..8 LOOP
    result := public.claim_tenant_account(stranger_id, '2222-2222-2222-2222');
  END LOOP;
  IF result->>'status' IS DISTINCT FROM 'rate_limited' THEN RAISE EXCEPTION 'Claim attempt limit did not fail closed'; END IF;
  RESET ROLE;
  SELECT claim.attempts INTO attempts FROM public.tenant_account_claim_limits AS claim WHERE actor_id = stranger_id;
  IF attempts IS DISTINCT FROM 8 THEN RAISE EXCEPTION 'Claim attempts were unbounded'; END IF;
  UPDATE public.tenant_account_claim_limits SET window_started_at = clock_timestamp() - interval '16 minutes' WHERE actor_id = stranger_id;
  SET LOCAL ROLE service_role;
  IF public.claim_tenant_account(stranger_id, '2222-2222-2222-2222')->>'status' IS DISTINCT FROM 'invalid' THEN
    RAISE EXCEPTION 'Claim rate limit did not reset after the window';
  END IF;
  groups := groups + 1;

  usable_code := public.issue_tenant_account_invite(owner_id, tenant_id, 'tenant-link-renter@test.invalid')->>'code';
  RESET ROLE;
  -- An inconsistent legacy association must prevent turning on renter access.
  UPDATE public.leases SET tenant_id = fixture.tenant_id WHERE id = foreign_lease;
  SET LOCAL ROLE service_role;
  IF public.claim_tenant_account(renter_id, usable_code)->>'status' IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'Wrong-owner lease was exposed by the claim';
  END IF;
  RESET ROLE;
  UPDATE public.leases SET tenant_id = other_tenant WHERE id = foreign_lease;
  SET LOCAL ROLE service_role;
  result := public.claim_tenant_account(renter_id, lower(replace(usable_code, '-', ' ')));
  IF result->>'status' IS DISTINCT FROM 'linked' OR result->>'lease_id' IS DISTINCT FROM home_lease::text
    OR public.claim_tenant_account(renter_id, usable_code)->>'status' IS DISTINCT FROM 'invalid'
    OR public.issue_tenant_account_invite(owner_id, tenant_id, 'tenant-link-stranger@test.invalid')->>'status' IS DISTINCT FROM 'linked'
    OR public.revoke_tenant_account_invite(owner_id, tenant_id)->>'status' IS DISTINCT FROM 'linked' THEN
    RAISE EXCEPTION 'Claim did not select current lease or replace/duplicate an existing link: %', result;
  END IF;
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.tenant_account_invites WHERE tenant_account_invites.tenant_id = fixture.tenant_id)
    OR (SELECT count(*) FROM public.notifications WHERE user_id IN (renter_id, owner_id)
      AND entity_id = home_lease AND metadata->>'event' = 'tenant_account_linked') <> 2
    OR (SELECT count(*) FROM public.audit_log WHERE entity_id = tenant_id AND action = 'tenant_account_linked' AND user_id = renter_id) <> 1
    OR (SELECT count(*) FROM public.user_roles WHERE user_id = renter_id) <> original_roles
    OR (SELECT email FROM public.profiles WHERE id = renter_id) IS DISTINCT FROM 'old-profile@test.invalid' THEN
    RAISE EXCEPTION 'Claim did not consume code atomically, notify, audit or preserve identity fields';
  END IF;
  groups := groups + 1;

  PERFORM set_config('request.jwt.claim.sub', renter_id::text, true);
  SET LOCAL ROLE authenticated;
  IF NOT EXISTS (SELECT 1 FROM public.tenant_self WHERE id = tenant_id)
    OR NOT EXISTS (SELECT 1 FROM public.leases WHERE id = home_lease)
    OR NOT EXISTS (SELECT 1 FROM public.leases WHERE id = prior_lease)
    OR NOT EXISTS (SELECT 1 FROM public.payments WHERE lease_id = home_lease AND amount = 12000)
    OR NOT EXISTS (SELECT 1 FROM public.units WHERE id = home_unit)
    OR NOT EXISTS (SELECT 1 FROM public.buildings WHERE id = home_building)
    OR EXISTS (SELECT 1 FROM public.leases WHERE id = foreign_lease)
    OR EXISTS (SELECT 1 FROM public.units WHERE id = wrong_unit)
    OR EXISTS (SELECT 1 FROM public.buildings WHERE id = foreign_building)
    OR EXISTS (SELECT 1 FROM public.tenant_private_notes WHERE tenant_private_notes.tenant_id = fixture.tenant_id) THEN
    RAISE EXCEPTION 'Inherited renter visibility is incomplete or crosses tenancy scope';
  END IF;
  BEGIN
    PERFORM notes FROM public.tenants WHERE id = tenant_id;
    RAISE EXCEPTION 'Linked renter read landlord private notes';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  BEGIN
    UPDATE public.leases SET tenant_id = fixture.tenant_id WHERE id = foreign_lease;
    RAISE EXCEPTION 'Cross-owner lease was attached after claim';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  groups := groups + 1;

  -- An account can claim from two owners. Unlink only affects one tenant row.
  SET LOCAL ROLE service_role;
  usable_code := public.issue_tenant_account_invite(other_owner, other_tenant, 'tenant-link-renter@test.invalid')->>'code';
  result := public.claim_tenant_account(renter_id, usable_code);
  IF result->>'status' IS DISTINCT FROM 'linked' OR result->>'lease_id' IS DISTINCT FROM foreign_lease::text
    OR public.get_tenant_account_link(owner_id, tenant_id)->>'status' IS DISTINCT FROM 'linked' THEN
    RAISE EXCEPTION 'A separate landlord could not link another home to the same account';
  END IF;
  RESET ROLE;

  INSERT INTO public.tenant_rent_payment_attempts (id, merchant_reference, lease_id, actor_id, landlord_id,
    channel_id, period_year, period_month, amount, status)
  VALUES (attempt_id, 'R' || upper(left(replace(attempt_id::text, '-', ''), 11)), home_lease, renter_id, owner_id,
    gen_random_uuid(), extract(year FROM current_date)::integer, extract(month FROM current_date)::integer, 12000, 'pending');
  SET LOCAL ROLE service_role;
  IF public.unlink_tenant_account(owner_id, tenant_id)->>'status' IS DISTINCT FROM 'payment_pending'
    OR public.get_tenant_account_link(owner_id, tenant_id)->>'status' IS DISTINCT FROM 'linked' THEN
    RAISE EXCEPTION 'Unlink interrupted an in-flight rent payment';
  END IF;
  RESET ROLE;
  UPDATE public.tenant_rent_payment_attempts SET status = 'failed' WHERE id = attempt_id;
  SET LOCAL ROLE service_role;
  IF public.unlink_tenant_account(owner_id, tenant_id)->>'status' IS DISTINCT FROM 'unlinked'
    OR public.unlink_tenant_account(owner_id, tenant_id)->>'status' IS DISTINCT FROM 'unlinked' THEN
    RAISE EXCEPTION 'Owner unlink or replay failed';
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.notifications WHERE user_id = renter_id AND metadata->>'event' = 'tenant_account_unlinked') <> 1
    OR (SELECT count(*) FROM public.audit_log WHERE entity_id = tenant_id AND action = 'tenant_account_unlinked' AND user_id = owner_id) <> 1 THEN
    RAISE EXCEPTION 'Unlink did not notify and audit exactly once';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', renter_id::text, true);
  SET LOCAL ROLE authenticated;
  IF EXISTS (SELECT 1 FROM public.tenant_self WHERE id = tenant_id)
    OR EXISTS (SELECT 1 FROM public.leases WHERE id = home_lease)
    OR EXISTS (SELECT 1 FROM public.payments WHERE lease_id = home_lease)
    OR NOT EXISTS (SELECT 1 FROM public.leases WHERE id = foreign_lease) THEN
    RAISE EXCEPTION 'Unlink changed rental access beyond its intended tenant record';
  END IF;
  RESET ROLE;
  groups := groups + 1;

  RAISE EXCEPTION 'TENANT_ACCOUNT_LINK_RESULT pass=% fail=0', groups;
END;
$test$;
