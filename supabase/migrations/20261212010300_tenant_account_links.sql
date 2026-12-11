-- Explicit account access to an existing tenancy. Browser roles cannot call
-- privileged operations. Server actions supply the ID returned by auth.getUser().
CREATE TABLE IF NOT EXISTS public.tenant_account_invites (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  code_digest bytea NOT NULL UNIQUE CHECK (octet_length(code_digest) = 32),
  email_digest bytea NOT NULL CHECK (octet_length(email_digest) = 32),
  invite_email text NOT NULL CHECK (char_length(invite_email) BETWEEN 6 AND 258),
  issued_at timestamptz NOT NULL CHECK (isfinite(issued_at)),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at) AND expires_at > issued_at)
);

CREATE TABLE IF NOT EXISTS public.tenant_account_claim_limits (
  actor_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  window_started_at timestamptz NOT NULL CHECK (isfinite(window_started_at)),
  attempts smallint NOT NULL CHECK (attempts BETWEEN 1 AND 8)
);

ALTER TABLE public.tenant_account_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_account_claim_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tenant_account_invites, public.tenant_account_claim_limits
  FROM PUBLIC, anon, authenticated, service_role;

-- Existing owner RLS permits writes to ordinary tenant columns. It must not
-- permit clients to bind another account through an insert, upsert or update.
CREATE OR REPLACE FUNCTION public.guard_tenant_account_binding()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND (
    (TG_OP = 'INSERT' AND NEW.user_id IS NOT NULL)
      OR (TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id)
  ) THEN
    RAISE EXCEPTION 'Use the tenant account invitation workflow.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_tenant_account_binding() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS guard_tenant_account_binding ON public.tenants;
CREATE TRIGGER guard_tenant_account_binding BEFORE INSERT OR UPDATE OF user_id ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.guard_tenant_account_binding();

-- Serialize changes to lease identity against a simultaneous claim. Older
-- mismatched leases are checked again under the same tenant lock on claim.
CREATE OR REPLACE FUNCTION public.guard_linked_tenant_lease()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  tenant_owner uuid;
  linked_account uuid;
BEGIN
  SELECT created_by, user_id INTO tenant_owner, linked_account
  FROM public.tenants WHERE id = NEW.tenant_id FOR SHARE;
  IF linked_account IS NOT NULL AND (
    NEW.landlord_id IS DISTINCT FROM tenant_owner OR NOT EXISTS (
      SELECT 1 FROM public.units AS unit
      LEFT JOIN public.buildings AS building ON building.id = unit.building_id
      WHERE unit.id = NEW.unit_id AND unit.landlord_id = tenant_owner
        AND (unit.building_id IS NULL OR building.landlord_id = tenant_owner)
    )
  ) THEN
    RAISE EXCEPTION 'The lease must match the linked tenant’s landlord and property.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_linked_tenant_lease() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS guard_linked_tenant_lease ON public.leases;
CREATE TRIGGER guard_linked_tenant_lease BEFORE INSERT OR UPDATE OF tenant_id, landlord_id, unit_id ON public.leases
  FOR EACH ROW EXECUTE FUNCTION public.guard_linked_tenant_lease();

-- Keep the existing traversal and add landlord equality as a read-time boundary.
-- Unit/building assignments can be edited separately from the lease itself.
DROP POLICY IF EXISTS "Tenants can view own leases" ON public.leases;
CREATE POLICY "Tenants can view own leases" ON public.leases FOR SELECT USING (EXISTS (
  SELECT 1 FROM public.tenants AS t WHERE t.id = leases.tenant_id
    AND t.user_id = auth.uid() AND t.created_by = leases.landlord_id));
DROP POLICY IF EXISTS units_tenant_read ON public.units;
CREATE POLICY units_tenant_read ON public.units FOR SELECT TO authenticated USING (EXISTS (
  SELECT 1 FROM public.leases AS l JOIN public.tenants AS t ON t.id = l.tenant_id
  WHERE l.unit_id = units.id AND t.user_id = auth.uid()
    AND t.created_by = l.landlord_id AND l.landlord_id = units.landlord_id));
DROP POLICY IF EXISTS buildings_tenant_read ON public.buildings;
CREATE POLICY buildings_tenant_read ON public.buildings FOR SELECT TO authenticated USING (EXISTS (
  SELECT 1 FROM public.leases AS l JOIN public.units AS u ON u.id = l.unit_id
  JOIN public.tenants AS t ON t.id = l.tenant_id
  WHERE u.building_id = buildings.id AND t.user_id = auth.uid()
    AND t.created_by = l.landlord_id AND l.landlord_id = u.landlord_id
    AND l.landlord_id = buildings.landlord_id));
DROP POLICY IF EXISTS payments_tenant_read ON public.payments;
CREATE POLICY payments_tenant_read ON public.payments FOR SELECT TO authenticated USING (EXISTS (
  SELECT 1 FROM public.leases AS l JOIN public.tenants AS t ON t.id = l.tenant_id
  WHERE l.id = payments.lease_id AND t.user_id = auth.uid() AND t.created_by = l.landlord_id));
DROP POLICY IF EXISTS lpm_tenant_read ON public.landlord_payout_methods;
CREATE POLICY lpm_tenant_read ON public.landlord_payout_methods FOR SELECT TO authenticated USING (EXISTS (
  SELECT 1 FROM public.leases AS l JOIN public.units AS u ON u.id = l.unit_id
  JOIN public.tenants AS t ON t.id = l.tenant_id
  WHERE t.user_id = auth.uid() AND t.created_by = l.landlord_id AND l.landlord_id = u.landlord_id
    AND l.landlord_id = landlord_payout_methods.landlord_id
    AND (landlord_payout_methods.all_properties OR u.building_id = ANY (landlord_payout_methods.building_ids))));

-- An account can hold separate tenancies with multiple landlords. For this
-- tenant row, all leases must belong to the owner and resolve to their units.
CREATE OR REPLACE FUNCTION public.tenant_account_claim_lease(p_tenant_id uuid, p_landlord_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH scoped AS (
    SELECT lease.id, lease.status, lease.start_date, lease.end_date,
      lease.landlord_id = p_landlord_id AND unit.landlord_id = p_landlord_id
        AND (unit.building_id IS NULL OR building.landlord_id = p_landlord_id)
        AND lease.building_id IS NOT DISTINCT FROM unit.building_id AS owner_matches
    FROM public.leases AS lease
    LEFT JOIN public.units AS unit ON unit.id = lease.unit_id
    LEFT JOIN public.buildings AS building ON building.id = unit.building_id
    WHERE lease.tenant_id = p_tenant_id
  ), today AS (
    SELECT (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date AS date
  )
  SELECT scoped.id FROM scoped CROSS JOIN today
  WHERE scoped.owner_matches IS TRUE
    AND NOT EXISTS (SELECT 1 FROM scoped AS other WHERE other.owner_matches IS NOT TRUE)
  ORDER BY (scoped.status = 'active' AND scoped.start_date <= today.date
    AND (scoped.end_date IS NULL OR scoped.end_date >= today.date)) DESC NULLS LAST,
    scoped.start_date DESC, scoped.id DESC
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.tenant_account_claim_lease(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tenant_account_owner_active(p_actor_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT public.rent_notice_actor_active(p_actor_id) AND EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_actor_id AND role = 'landlord' AND is_active IS TRUE);
$$;
REVOKE ALL ON FUNCTION public.tenant_account_owner_active(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_tenant_account_link(p_actor_id uuid, p_tenant_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  linked_account uuid;
  invite public.tenant_account_invites%ROWTYPE;
BEGIN
  IF NOT public.tenant_account_owner_active(p_actor_id) THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  SELECT user_id INTO linked_account FROM public.tenants WHERE id = p_tenant_id AND created_by = p_actor_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  IF linked_account IS NOT NULL THEN RETURN jsonb_build_object('status', 'linked'); END IF;
  SELECT * INTO invite FROM public.tenant_account_invites
  WHERE tenant_id = p_tenant_id AND landlord_id = p_actor_id AND expires_at > statement_timestamp();
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'invited', 'expires_at', invite.expires_at, 'invite_email', invite.invite_email);
  END IF;
  RETURN jsonb_build_object('status', 'unlinked');
END;
$$;

CREATE OR REPLACE FUNCTION public.issue_tenant_account_invite(p_actor_id uuid, p_tenant_id uuid, p_email text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  tenant public.tenants%ROWTYPE;
  invite_address text := lower(btrim(p_email) COLLATE "C");
  issued timestamptz;
  expires timestamptz;
  alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  random_bytes bytea;
  code text;
BEGIN
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_actor_id::text, 0))
    OR NOT public.tenant_account_owner_active(p_actor_id) THEN
    RETURN jsonb_build_object('status', 'unavailable');
  END IF;
  SELECT * INTO tenant FROM public.tenants WHERE id = p_tenant_id AND created_by = p_actor_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  IF tenant.user_id IS NOT NULL THEN RETURN jsonb_build_object('status', 'linked'); END IF;
  IF tenant.status = 'blacklisted' OR public.tenant_account_claim_lease(tenant.id, p_actor_id) IS NULL THEN
    RETURN jsonb_build_object('status', 'unavailable');
  END IF;
  IF invite_address IS NULL OR length(invite_address) > 254
    OR invite_address COLLATE "C" !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RETURN jsonb_build_object('status', 'invalid_email');
  END IF;

  issued := clock_timestamp();
  expires := issued + interval '48 hours';
  IF EXISTS (SELECT 1 FROM public.tenant_account_invites WHERE tenant_id = tenant.id
    AND issued_at > issued - interval '5 seconds') THEN
    RETURN jsonb_build_object('status', 'rate_limited');
  END IF;
  random_bytes := extensions.gen_random_bytes(16);
  SELECT string_agg(substr(alphabet, (get_byte(random_bytes, position) & 31) + 1, 1), '' ORDER BY position)
  INTO code FROM generate_series(0, 15) AS position;

  INSERT INTO public.tenant_account_invites (tenant_id, landlord_id, code_digest, email_digest, invite_email, issued_at, expires_at)
  VALUES (tenant.id, p_actor_id, sha256(convert_to(code, 'UTF8')), sha256(convert_to(invite_address, 'UTF8')),
    left(split_part(invite_address, '@', 1), 1) || '•••@' || split_part(invite_address, '@', 2), issued, expires)
  ON CONFLICT (tenant_id) DO UPDATE SET landlord_id = excluded.landlord_id, code_digest = excluded.code_digest,
    email_digest = excluded.email_digest, invite_email = excluded.invite_email,
    issued_at = excluded.issued_at, expires_at = excluded.expires_at;

  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id)
  VALUES (p_actor_id, 'landlord', 'tenant_account_invite_issued', 'tenant', tenant.id);
  RETURN jsonb_build_object('status', 'issued', 'code', substr(code, 1, 4) || '-' || substr(code, 5, 4)
    || '-' || substr(code, 9, 4) || '-' || substr(code, 13, 4), 'expires_at', expires);
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_tenant_account_invite(p_actor_id uuid, p_tenant_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  linked_account uuid;
BEGIN
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_actor_id::text, 0))
    OR NOT public.tenant_account_owner_active(p_actor_id) THEN
    RETURN jsonb_build_object('status', 'unavailable');
  END IF;
  SELECT user_id INTO linked_account FROM public.tenants WHERE id = p_tenant_id AND created_by = p_actor_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  IF linked_account IS NOT NULL THEN RETURN jsonb_build_object('status', 'linked'); END IF;
  DELETE FROM public.tenant_account_invites WHERE tenant_id = p_tenant_id AND landlord_id = p_actor_id;
  IF FOUND THEN
    INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id)
    VALUES (p_actor_id, 'landlord', 'tenant_account_invite_revoked', 'tenant', p_tenant_id);
  END IF;
  RETURN jsonb_build_object('status', 'revoked');
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_tenant_account(p_actor_id uuid, p_code text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  invite public.tenant_account_invites%ROWTYPE;
  tenant public.tenants%ROWTYPE;
  lease_id uuid;
  claim_address text;
  normalized_code text;
  digest bytea;
  attempt_count integer;
  now_at timestamptz := clock_timestamp();
BEGIN
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_actor_id::text, 0))
    OR NOT public.rent_notice_actor_active(p_actor_id) THEN
    RETURN jsonb_build_object('status', 'unavailable');
  END IF;
  IF p_code IS NULL OR length(p_code) > 64 THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  normalized_code := regexp_replace(upper(p_code COLLATE "C"), '[[:space:]-]', '', 'g');
  IF normalized_code COLLATE "C" !~ '^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{16}$' THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  SELECT lower(contact.address COLLATE "C") INTO claim_address
  FROM public.rent_notice_contact(p_actor_id, 'email') AS contact;
  IF claim_address IS NULL THEN RETURN jsonb_build_object('status', 'email_required'); END IF;

  INSERT INTO public.tenant_account_claim_limits AS limit_row (actor_id, window_started_at, attempts)
  VALUES (p_actor_id, now_at, 1)
  ON CONFLICT (actor_id) DO UPDATE SET
    window_started_at = CASE WHEN limit_row.window_started_at <= excluded.window_started_at - interval '15 minutes'
      THEN excluded.window_started_at ELSE limit_row.window_started_at END,
    attempts = CASE WHEN limit_row.window_started_at <= excluded.window_started_at - interval '15 minutes'
      THEN 1 ELSE limit_row.attempts + 1 END
  WHERE limit_row.attempts < 8 OR limit_row.window_started_at <= excluded.window_started_at - interval '15 minutes'
  RETURNING attempts INTO attempt_count;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'rate_limited'); END IF;

  digest := sha256(convert_to(normalized_code, 'UTF8'));
  SELECT * INTO invite FROM public.tenant_account_invites WHERE code_digest = digest
    AND email_digest = sha256(convert_to(claim_address, 'UTF8')) AND expires_at > clock_timestamp();
  IF NOT FOUND OR p_actor_id = invite.landlord_id THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || invite.landlord_id::text, 0)) THEN
    RETURN jsonb_build_object('status', 'unavailable');
  END IF;

  SELECT * INTO tenant FROM public.tenants WHERE id = invite.tenant_id AND created_by = invite.landlord_id FOR UPDATE;
  IF NOT FOUND OR tenant.user_id IS NOT NULL OR tenant.status = 'blacklisted'
    OR NOT public.tenant_account_owner_active(tenant.created_by) THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;
  lease_id := public.tenant_account_claim_lease(tenant.id, tenant.created_by);
  IF lease_id IS NULL THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  -- Lock the auth row and recheck confirmed email after the tenant lock. A
  -- concurrent email change, reissue or revoke invalidates the initial lookup.
  PERFORM 1 FROM auth.users WHERE id = p_actor_id FOR SHARE;
  SELECT lower(contact.address COLLATE "C") INTO claim_address
  FROM public.rent_notice_contact(p_actor_id, 'email') AS contact;
  IF claim_address IS NULL THEN RETURN jsonb_build_object('status', 'email_required'); END IF;
  DELETE FROM public.tenant_account_invites WHERE tenant_id = tenant.id AND landlord_id = tenant.created_by
    AND code_digest = digest AND email_digest = sha256(convert_to(claim_address, 'UTF8'))
    AND expires_at > clock_timestamp();
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'invalid'); END IF;

  UPDATE public.tenants SET user_id = p_actor_id WHERE id = tenant.id;
  DELETE FROM public.tenant_account_claim_limits WHERE actor_id = p_actor_id;
  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id)
  VALUES (p_actor_id, 'customer', 'tenant_account_linked', 'tenant', tenant.id);
  INSERT INTO public.notifications (user_id, user_role, type, title, message, entity_type, entity_id, action_url, in_app, email, sms, metadata)
  VALUES
    (p_actor_id, 'customer', 'system', 'Your home is linked', 'Open My Home to see your rent, lease and deposit.',
      'lease', lease_id, '/dashboard/rent?lease=' || lease_id::text, true, false, false, jsonb_build_object('event', 'tenant_account_linked')),
    (tenant.created_by, 'landlord', 'system', 'Tenant account linked', 'Your tenant can now open their rental records.',
      'lease', lease_id, '/dashboard/landlord/tenants/' || tenant.id::text, true, false, false, jsonb_build_object('event', 'tenant_account_linked'));
  RETURN jsonb_build_object('status', 'linked', 'lease_id', lease_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.unlink_tenant_account(p_actor_id uuid, p_tenant_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  linked_account uuid;
BEGIN
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || p_actor_id::text, 0))
    OR NOT public.tenant_account_owner_active(p_actor_id) THEN
    RETURN jsonb_build_object('status', 'unavailable');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenants WHERE id = p_tenant_id AND created_by = p_actor_id) THEN
    RETURN jsonb_build_object('status', 'unavailable');
  END IF;
  -- Rent/deposit preparation locks the lease. Utility preparation locks the
  -- invoice, and its settlement may acquire the lease in the reverse order.
  -- Take each lock without waiting to keep the binding stable during the check.
  BEGIN
    PERFORM 1 FROM public.leases WHERE tenant_id = p_tenant_id AND landlord_id = p_actor_id
      ORDER BY id FOR UPDATE NOWAIT;
    SELECT user_id INTO linked_account FROM public.tenants WHERE id = p_tenant_id AND created_by = p_actor_id
      FOR UPDATE NOWAIT;
    IF NOT FOUND THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
    IF linked_account IS NOT NULL THEN
      PERFORM 1 FROM public.utility_invoices AS invoice
      WHERE invoice.tenant_id = p_tenant_id AND invoice.renter_id = linked_account
        AND invoice.voided_at IS NULL AND NOT EXISTS (
          SELECT 1 FROM public.utility_payment_receipts AS receipt WHERE receipt.invoice_id = invoice.id)
      ORDER BY invoice.id FOR UPDATE NOWAIT;
    END IF;
  EXCEPTION WHEN lock_not_available THEN
    RETURN jsonb_build_object('status', 'unavailable');
  END;
  IF linked_account IS NULL THEN RETURN jsonb_build_object('status', 'unlinked'); END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || linked_account::text, 0)) THEN
    RETURN jsonb_build_object('status', 'unavailable');
  END IF;

  -- The current link is part of the proof used to settle in-flight transfers.
  -- Keep that proof valid until payment is terminal or authorization is closed.
  IF EXISTS (
    SELECT 1 FROM public.lease_deposit_refund_authorizations AS permit
    JOIN public.leases AS lease ON lease.id = permit.lease_id
    WHERE lease.tenant_id = p_tenant_id AND permit.renter_id = linked_account
      AND permit.cancelled_at IS NULL AND permit.expired_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_refund_settlements AS settlement
        WHERE settlement.authorization_id = permit.id)
  ) OR EXISTS (
    SELECT 1 FROM public.tenant_rent_payment_attempts AS attempt
    JOIN public.leases AS lease ON lease.id = attempt.lease_id
    WHERE lease.tenant_id = p_tenant_id AND attempt.actor_id = linked_account
      AND attempt.status IN ('initiating', 'pending', 'processing', 'review')
  ) OR EXISTS (
    SELECT 1 FROM public.lease_deposit_payment_attempts AS attempt
    WHERE attempt.tenant_id = p_tenant_id AND attempt.renter_id = linked_account
      AND attempt.status IN ('initiating', 'pending', 'processing', 'review')
  ) OR EXISTS (
    SELECT 1 FROM public.utility_payment_attempts AS attempt
    JOIN public.utility_invoices AS invoice ON invoice.id = attempt.invoice_id
    WHERE invoice.tenant_id = p_tenant_id AND invoice.renter_id = linked_account
      AND attempt.status IN ('initiating', 'pending', 'processing', 'review')
  ) THEN RETURN jsonb_build_object('status', 'payment_pending'); END IF;

  UPDATE public.tenants SET user_id = NULL WHERE id = p_tenant_id;
  DELETE FROM public.tenant_account_invites WHERE tenant_id = p_tenant_id;
  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id)
  VALUES (p_actor_id, 'landlord', 'tenant_account_unlinked', 'tenant', p_tenant_id);
  IF public.rent_notice_actor_active(linked_account) THEN
    INSERT INTO public.notifications (user_id, user_role, type, title, message, action_url, in_app, email, sms, metadata)
    VALUES (linked_account, 'customer', 'account_update', 'Access to a home was removed',
      'Your landlord disconnected one rental record from your account. Contact them if you still need access.',
      '/dashboard/rent', true, false, false, jsonb_build_object('event', 'tenant_account_unlinked'));
  END IF;
  RETURN jsonb_build_object('status', 'unlinked');
END;
$$;

REVOKE ALL ON FUNCTION public.get_tenant_account_link(uuid, uuid), public.issue_tenant_account_invite(uuid, uuid, text),
  public.revoke_tenant_account_invite(uuid, uuid), public.claim_tenant_account(uuid, text), public.unlink_tenant_account(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_tenant_account_link(uuid, uuid), public.issue_tenant_account_invite(uuid, uuid, text),
  public.revoke_tenant_account_invite(uuid, uuid), public.claim_tenant_account(uuid, text), public.unlink_tenant_account(uuid, uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';
