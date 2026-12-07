-- Trust server-stamped request and completion markers while allowing existing
-- profile editors to replace or merge their other metadata as before.
CREATE OR REPLACE FUNCTION public.keep_server_privacy_markers()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  marker text;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF NEW.email = 'erased-' || replace(NEW.id::text, '-', '') || '@erased.invalid' THEN
    RAISE EXCEPTION 'This account cannot be updated.' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.email = 'erased-' || replace(OLD.id::text, '-', '') || '@erased.invalid' THEN
    RAISE EXCEPTION 'This account cannot be updated.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(NEW.metadata) = 'object' THEN
    NEW.metadata := NEW.metadata - ARRAY['deletion_requested_at','erased_at','erasure_reason'];
  END IF;
  IF TG_OP = 'UPDATE' THEN
    FOREACH marker IN ARRAY ARRAY['deletion_requested_at','erased_at','erasure_reason'] LOOP
      IF OLD.metadata ? marker THEN
        IF jsonb_typeof(NEW.metadata) IS DISTINCT FROM 'object' THEN NEW.metadata := '{}'::jsonb; END IF;
        NEW.metadata := jsonb_set(NEW.metadata, ARRAY[marker], OLD.metadata->marker);
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS keep_server_privacy_markers ON public.profiles;
CREATE TRIGGER keep_server_privacy_markers BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.keep_server_privacy_markers();

CREATE OR REPLACE FUNCTION public.protect_erased_profile_admin_role()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  target_email text;
BEGIN
  IF NEW.role <> 'admin' OR NEW.is_active IS NOT TRUE THEN RETURN NEW; END IF;
  SELECT email INTO target_email FROM public.profiles WHERE id = NEW.user_id FOR KEY SHARE;
  IF target_email = 'erased-' || replace(NEW.user_id::text, '-', '') || '@erased.invalid' THEN
    RAISE EXCEPTION 'This account is unavailable for admin access.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_erased_profile_admin_role ON public.user_roles;
CREATE TRIGGER protect_erased_profile_admin_role BEFORE INSERT OR UPDATE OF is_active, role, user_id ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.protect_erased_profile_admin_role();

CREATE OR REPLACE FUNCTION public.request_my_account_erasure(p_subject_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  profile public.profiles%ROWTYPE;
BEGIN
  -- The account ID comes from authenticated server identity. The RPC itself
  -- remains service-only, so no client can submit another person's ID.
  SELECT * INTO profile FROM public.profiles WHERE id = p_subject_id FOR NO KEY UPDATE;
  IF NOT FOUND OR profile.email = 'erased-' || replace(p_subject_id::text, '-', '') || '@erased.invalid' THEN
    RETURN 'unavailable';
  END IF;
  IF profile.metadata->'deletion_requested_at' IS NOT NULL
    AND profile.metadata->'deletion_requested_at' <> 'null'::jsonb THEN
    RETURN 'already_requested';
  END IF;

  UPDATE public.profiles SET metadata = jsonb_set(
    CASE WHEN jsonb_typeof(profile.metadata) = 'object' THEN profile.metadata ELSE '{}'::jsonb END,
    '{deletion_requested_at}', to_jsonb(to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
    true
  ) WHERE id = p_subject_id;
  RETURN 'requested';
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_privacy_request_date(value text)
RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  parsed timestamptz;
BEGIN
  IF value IS NULL OR value !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{1,6})?(Z|[+-](0[0-9]|1[0-5]):[0-5][0-9])$' THEN
    RETURN NULL;
  END IF;
  parsed := value::timestamptz;
  RETURN CASE WHEN parsed <= statement_timestamp() THEN parsed END;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
  RETURN NULL;
END;
$$;

-- Preserve the established implementation and CLI signature. Both CLI and
-- web callers take the same transaction lock before checking the tombstone.
DO $$
BEGIN
  IF to_regprocedure('public.erase_account_internal(uuid,text)') IS NULL THEN
    ALTER FUNCTION public.erase_account(uuid, text) RENAME TO erase_account_internal;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.erase_account(p_user_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('mitasafi:account-erasure:' || p_user_id::text, 0));
  RETURN public.erase_account_internal(p_user_id, p_reason);
END;
$$;

CREATE INDEX IF NOT EXISTS privacy_payments_confirmed_by
  ON public.payments (confirmed_by) WHERE confirmed_by IS NOT NULL;

CREATE OR REPLACE FUNCTION public.admin_privacy_preview(p_subject_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH account_providers AS MATERIALIZED (
    SELECT id FROM public.service_providers WHERE user_id = p_subject_id
  ), account_bookings AS MATERIALIZED (
    SELECT id FROM public.bookings WHERE customer_id = p_subject_id
    UNION
    SELECT b.id FROM account_providers p JOIN public.bookings b ON b.provider_id = p.id
  ), account_tenants AS MATERIALIZED (
    SELECT id FROM public.tenants WHERE user_id = p_subject_id
  ), account_leases AS MATERIALIZED (
    SELECT id FROM public.leases WHERE landlord_id = p_subject_id
    UNION
    SELECT l.id FROM account_tenants t JOIN public.leases l ON l.tenant_id = t.id
  ), addresses AS (
    SELECT access_notes IS NOT NULL AS has_notes,
      EXISTS (SELECT 1 FROM public.bookings WHERE service_location_id = loc.id)
        OR EXISTS (SELECT 1 FROM public.booking_personal_details WHERE service_location_id = loc.id)
        OR EXISTS (SELECT 1 FROM public.booking_delivery_details WHERE pickup_location_id = loc.id OR dropoff_location_id = loc.id) AS used
    FROM public.locations AS loc WHERE loc.user_id = p_subject_id
  )
  SELECT jsonb_build_object(
    'removed', jsonb_build_object(
      'saved_items', (SELECT count(*) FROM public.saved_listings WHERE user_id = p_subject_id)
        + (SELECT count(*) FROM public.saved_providers WHERE user_id = p_subject_id),
      'search_history', (SELECT count(*) FROM public.search_alerts WHERE user_id = p_subject_id)
        + (SELECT count(*) FROM public.search_queries WHERE user_id = p_subject_id),
      'notifications', (SELECT count(*) FROM public.notifications WHERE user_id = p_subject_id),
      'personal_records', (SELECT count(*) FROM addresses WHERE NOT used)
        + (SELECT count(*) FROM public.phone_verifications WHERE user_id = p_subject_id)
        + (SELECT count(*) FROM public.user_preferences WHERE user_id = p_subject_id)
        + (SELECT count(*) FROM public.listing_waitlist WHERE user_id = p_subject_id)
        + (SELECT count(*) FROM public.review_helpful_votes WHERE user_id = p_subject_id)
        + (SELECT count(*) FROM public.analytics_events WHERE user_id = p_subject_id)
    ),
    'anonymised', jsonb_build_object(
      'account', 1,
      'providers', (SELECT count(*) FROM account_providers),
      'listings', (SELECT count(*) FROM public.listings WHERE landlord_id = p_subject_id AND status <> 'archived'),
      'inquiries', (SELECT count(*) FROM public.inquiries WHERE user_id = p_subject_id)
        + (SELECT count(*) FROM public.listing_inquiries WHERE user_id = p_subject_id),
      'address_notes', (SELECT count(*) FROM addresses WHERE used AND has_notes)
    ),
    'retained', jsonb_build_object(
      'bookings', (SELECT count(*) FROM account_bookings),
      'payments', (SELECT count(*) FROM (
          SELECT id FROM public.booking_payments WHERE payer_id = p_subject_id
          UNION SELECT p.id FROM account_bookings b JOIN public.booking_payments p ON p.booking_id = b.id
          UNION SELECT p.id FROM account_providers s JOIN public.booking_payments p ON p.provider_id = s.id
        ) service_payments) + (SELECT count(*) FROM (
          SELECT id FROM public.payments WHERE confirmed_by = p_subject_id
          UNION SELECT p.id FROM account_leases l JOIN public.payments p ON p.lease_id = l.id
        ) rent_payments) + (SELECT count(*) FROM (
          SELECT id FROM public.provider_payouts WHERE approved_by = p_subject_id
          UNION SELECT p.id FROM account_providers s JOIN public.provider_payouts p ON p.provider_id = s.id
        ) payouts),
      'reviews', (SELECT count(*) FROM (
        SELECT id FROM public.reviews WHERE reviewer_id = p_subject_id
        UNION SELECT r.id FROM account_bookings b JOIN public.reviews r ON r.booking_id = b.id
      ) reviews),
      'disputes', (SELECT count(*) FROM (
        SELECT id FROM public.booking_disputes WHERE reported_by = p_subject_id
        UNION SELECT d.id FROM account_bookings b JOIN public.booking_disputes d ON d.booking_id = b.id
      ) disputes),
      'booking_media', (SELECT count(*) FROM (
        SELECT id FROM public.booking_media WHERE uploaded_by = p_subject_id
        UNION SELECT m.id FROM account_bookings b JOIN public.booking_media m ON m.booking_id = b.id
      ) attachments),
      'booked_addresses', (SELECT count(*) FROM addresses WHERE used),
      'tenant_records', (SELECT count(*) FROM public.tenants WHERE created_by = p_subject_id OR user_id = p_subject_id)
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_privacy_case(p_admin_id uuid, p_subject_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  profile public.profiles%ROWTYPE;
  requested text;
  completed timestamptz;
  receipt jsonb;
  protected boolean;
BEGIN
  IF NOT public.admin_audit_live_profile(p_admin_id) OR NOT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE
  ) THEN RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501'; END IF;

  SELECT * INTO profile FROM public.profiles WHERE id = p_subject_id;
  IF NOT FOUND OR profile.metadata->>'deletion_requested_at' IS NULL THEN RETURN NULL; END IF;

  requested := profile.metadata->>'deletion_requested_at';
  protected := p_admin_id = p_subject_id OR EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_subject_id AND role = 'admin' AND is_active IS TRUE
  );
  IF profile.email = 'erased-' || replace(p_subject_id::text, '-', '') || '@erased.invalid' THEN
    completed := public.admin_privacy_request_date(profile.metadata->>'erased_at');
    IF completed IS NULL THEN requested := NULL; END IF;
    SELECT details INTO receipt FROM public.audit_log
    WHERE entity_type = 'profiles' AND entity_id = p_subject_id AND action = 'account_erased'
    ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 1;
  ELSIF profile.metadata->>'erased_at' IS NOT NULL THEN
    -- Old metadata was editable. An inconsistent legacy marker calls for
    -- investigation and must not show an enabled confirmation form.
    requested := NULL;
  END IF;

  RETURN jsonb_build_object(
    'id', profile.id,
    'requested_at', CASE WHEN public.admin_privacy_request_date(requested) IS NOT NULL THEN requested END,
    'erased_at', completed,
    'protected_admin', protected,
    'preview', CASE WHEN NOT protected AND completed IS NULL AND public.admin_privacy_request_date(requested) IS NOT NULL
      THEN public.admin_privacy_preview(p_subject_id) END,
    'report', receipt->'privacy_report',
    'reference', receipt->>'privacy_reference'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_admin_privacy_request(
  p_admin_id uuid, p_subject_id uuid, p_expected_request text, p_confirmation text, p_reference text
)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  profile public.profiles%ROWTYPE;
  requested text;
  result jsonb;
  preview jsonb;
  removed jsonb;
  scrubbed jsonb;
  updated_count bigint;
BEGIN
  IF NOT public.admin_audit_live_profile(p_admin_id) OR NOT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE
  ) THEN RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501'; END IF;
  IF p_confirmation IS DISTINCT FROM 'ERASE' OR p_reference IS DISTINCT FROM 'PR-' || p_subject_id::text
    OR p_subject_id IS NULL THEN
    RAISE EXCEPTION 'The case reference and confirmation are required.' USING ERRCODE = '22023';
  END IF;
  IF p_admin_id = p_subject_id OR EXISTS (
    SELECT 1 FROM public.user_roles AS role JOIN public.profiles AS subject ON subject.id = role.user_id
    WHERE role.user_id = p_subject_id AND role.role = 'admin' AND role.is_active IS TRUE
      AND subject.metadata->>'deletion_requested_at' IS NOT NULL
  ) THEN RETURN 'protected_admin'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('mitasafi:account-erasure:' || p_subject_id::text, 0));
  -- Provider account changes acquire their provider row before roles/profile.
  -- That ordering also protects the snapshot from a concurrent suspension.
  PERFORM 1 FROM public.service_providers WHERE user_id = p_subject_id FOR NO KEY UPDATE;
  PERFORM 1 FROM public.user_roles WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE FOR SHARE;
  IF NOT FOUND OR NOT public.admin_audit_live_profile(p_admin_id) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;
  -- Existing inactive roles can be reactivated without a new FK check. Lock
  -- those rows first, then the profile to serialize insertion of new roles.
  PERFORM 1 FROM public.user_roles WHERE user_id = p_subject_id ORDER BY id FOR NO KEY UPDATE;
  SELECT * INTO profile FROM public.profiles WHERE id = p_subject_id FOR UPDATE;
  IF NOT FOUND OR profile.metadata->>'deletion_requested_at' IS NULL THEN RETURN 'not_found'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = p_subject_id AND role = 'admin' AND is_active IS TRUE)
    THEN RETURN 'protected_admin'; END IF;
  IF profile.email = 'erased-' || replace(p_subject_id::text, '-', '') || '@erased.invalid' THEN
    RETURN 'already_completed';
  END IF;
  requested := profile.metadata->>'deletion_requested_at';
  IF requested IS DISTINCT FROM p_expected_request OR public.admin_privacy_request_date(requested) IS NULL
    OR profile.metadata->>'erased_at' IS NOT NULL THEN RETURN 'stale'; END IF;

  preview := public.admin_privacy_preview(p_subject_id);
  result := public.erase_account(p_subject_id, 'Account deletion request ' || p_reference);
  IF result->>'already_erased' = 'true' THEN RETURN 'already_completed'; END IF;
  removed := result->'deleted';
  scrubbed := result->'flagged';

  -- On the web path attribute the existing single erasure event to the
  -- reviewer and retain the actual counts without restoring personal details.
  UPDATE public.audit_log SET user_id = p_admin_id, user_role = 'admin', details = details || jsonb_build_object(
    'privacy_reference', p_reference,
    'privacy_report', jsonb_build_object(
      'removed', jsonb_build_object(
        'saved_items', (removed->>'saved_listings')::bigint + (removed->>'saved_providers')::bigint,
        'search_history', (removed->>'search_alerts')::bigint + (removed->>'search_queries')::bigint,
        'notifications', (removed->>'notifications')::bigint,
        'personal_records', (removed->>'locations')::bigint + (removed->>'phone_verifications')::bigint
          + (removed->>'user_preferences')::bigint + (removed->>'listing_waitlist')::bigint
          + (removed->>'review_helpful_votes')::bigint + (removed->>'analytics_events')::bigint
      ),
      'anonymised', jsonb_build_object(
        'account', 1,
        'providers', (preview->'anonymised'->>'providers')::bigint,
        'listings', (scrubbed->>'listings_archived')::bigint,
        'inquiries', (scrubbed->>'inquiries_scrubbed')::bigint + (scrubbed->>'listing_inquiries_scrubbed')::bigint,
        'address_notes', (removed->>'location_access_notes_cleared')::bigint
      ),
      'retained', public.admin_privacy_preview(p_subject_id)->'retained'
    )
  ) WHERE entity_type = 'profiles' AND entity_id = p_subject_id AND action = 'account_erased'
    AND created_at = transaction_timestamp() AND user_id IS NULL;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> 1 THEN RAISE EXCEPTION 'Erasure receipt could not be recorded.'; END IF;

  RETURN 'success';
END;
$$;

REVOKE ALL ON FUNCTION public.keep_server_privacy_markers(), public.protect_erased_profile_admin_role(), public.request_my_account_erasure(uuid),
  public.admin_privacy_request_date(text), public.erase_account_internal(uuid, text), public.erase_account(uuid, text),
  public.admin_privacy_preview(uuid), public.admin_privacy_case(uuid, uuid),
  public.complete_admin_privacy_request(uuid, uuid, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.request_my_account_erasure(uuid), public.erase_account(uuid, text),
  public.admin_privacy_case(uuid, uuid), public.complete_admin_privacy_request(uuid, uuid, text, text, text) TO service_role;
