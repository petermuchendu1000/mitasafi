ALTER TABLE public.service_providers ADD COLUMN IF NOT EXISTS account_status_changed_at timestamptz;

-- Version every status change, including changes through existing account workflows.
CREATE OR REPLACE FUNCTION public.stamp_provider_account_status_change()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  NEW.account_status_changed_at := OLD.account_status_changed_at;
  IF NEW.account_status IS DISTINCT FROM OLD.account_status THEN
    NEW.account_status_changed_at := GREATEST(clock_timestamp(), OLD.account_status_changed_at + interval '1 microsecond');
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS stamp_provider_account_status_change ON public.service_providers;
CREATE TRIGGER stamp_provider_account_status_change
  BEFORE UPDATE OF account_status, account_status_changed_at ON public.service_providers
  FOR EACH ROW EXECUTE FUNCTION public.stamp_provider_account_status_change();

CREATE OR REPLACE FUNCTION public.set_service_provider_account_status(
  p_provider_id uuid,
  p_admin_id uuid,
  p_target_status text,
  p_reason text,
  p_expected_status text,
  p_expected_status_changed_at timestamptz DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  provider_user_id uuid;
  previous_status text;
  previous_status_changed_at timestamptz;
  decision_reason text := NULLIF(regexp_replace(p_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_roles
    WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE) THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;

  IF p_target_status IS NULL OR p_target_status NOT IN ('active', 'suspended')
    OR p_expected_status IS NULL OR p_expected_status NOT IN ('active', 'suspended')
    OR p_target_status = p_expected_status THEN
    RAISE EXCEPTION 'Only active and suspended provider accounts can be changed here.';
  END IF;
  IF decision_reason IS NULL OR length(decision_reason) > 500 THEN
    RAISE EXCEPTION 'Provide a reason between 1 and 500 characters.';
  END IF;

  -- Match erase_account's provider, roles, profile write order.
  SELECT user_id, account_status, account_status_changed_at
  INTO provider_user_id, previous_status, previous_status_changed_at
  FROM public.service_providers WHERE id = p_provider_id FOR NO KEY UPDATE;
  IF NOT FOUND OR previous_status IS DISTINCT FROM p_expected_status
    OR previous_status_changed_at IS DISTINCT FROM p_expected_status_changed_at THEN
    RETURN false;
  END IF;

  PERFORM 1 FROM public.user_roles
  WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;

  PERFORM 1 FROM public.profiles AS profile WHERE profile.id = provider_user_id AND (
    profile.metadata->>'erased_at' IS NULL
    OR profile.email IS DISTINCT FROM ('erased-' || replace(profile.id::text, '-', '') || '@erased.invalid')
  ) FOR SHARE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE public.service_providers SET account_status = p_target_status WHERE id = p_provider_id;

  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id, details)
  VALUES (
    p_admin_id, 'admin',
    CASE WHEN p_target_status = 'suspended' THEN 'provider_account_suspended' ELSE 'provider_account_reactivated' END,
    'provider', p_provider_id,
    jsonb_build_object('previous_status', previous_status, 'new_status', p_target_status, 'reason', decision_reason)
  );

  INSERT INTO public.notifications (user_id, user_role, type, title, message, provider_id, action_url, in_app, email, sms, metadata)
  VALUES (
    provider_user_id, 'provider', 'system',
    CASE WHEN p_target_status = 'suspended' THEN 'Provider account suspended' ELSE 'Provider account reactivated' END,
    decision_reason, p_provider_id, '/dashboard/provider/settings', true, false, false,
    jsonb_build_object('event', 'provider_account_status_changed')
  );

  RETURN true;
END
$$;

-- Erasure deletes notices before locking the provider. A concurrent admin
-- decision can commit in that gap, so remove this feature's late notices when
-- erasure finishes tombstoning the recipient.
CREATE OR REPLACE FUNCTION public.remove_erased_provider_account_status_notices()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.notifications
  WHERE user_id = NEW.id AND user_role = 'provider' AND type = 'system'
    AND provider_id IS NOT NULL AND metadata->>'event' = 'provider_account_status_changed';
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS remove_erased_provider_account_status_notices ON public.profiles;
CREATE TRIGGER remove_erased_provider_account_status_notices
  AFTER UPDATE OF email, metadata ON public.profiles FOR EACH ROW WHEN (
    NEW.metadata->>'erased_at' IS NOT NULL
    AND NEW.email = ('erased-' || replace(NEW.id::text, '-', '') || '@erased.invalid')
    AND (OLD.metadata->>'erased_at' IS NULL OR OLD.email IS DISTINCT FROM NEW.email)
  ) EXECUTE FUNCTION public.remove_erased_provider_account_status_notices();

-- Both customer request handlers write submitted bookings directly. Share the
-- provider row lock with admin changes so admission and suspension serialize.
CREATE OR REPLACE FUNCTION public.enforce_provider_on_booking_admission()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  account_state text;
  provider_available boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.provider_id IS NOT DISTINCT FROM NEW.provider_id
    AND OLD.status = NEW.status
    AND (NEW.status <> 'quote_pending' OR OLD.quoted_price IS NOT DISTINCT FROM NEW.quoted_price) THEN
    RETURN NEW;
  END IF;

  SELECT account_status, is_active INTO account_state, provider_available
  FROM public.service_providers WHERE id = NEW.provider_id FOR SHARE;
  IF NOT FOUND OR account_state = 'suspended' OR (
    NEW.status = 'submitted' AND (account_state IS DISTINCT FROM 'active' OR provider_available IS NOT TRUE)
  ) THEN
    RAISE EXCEPTION 'This provider is currently unavailable.';
  END IF;

  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS enforce_provider_on_booking_admission ON public.bookings;
CREATE TRIGGER enforce_provider_on_booking_admission
  BEFORE INSERT OR UPDATE OF provider_id, status, quoted_price ON public.bookings
  FOR EACH ROW WHEN (
    NEW.provider_id IS NOT NULL AND NEW.status IN ('submitted', 'quote_pending', 'quote_sent', 'quote_accepted')
  ) EXECUTE FUNCTION public.enforce_provider_on_booking_admission();

-- A second writer creates quote rows without changing booking status. Protect
-- sends, revisions and acceptance there too, while allowing views and declines.
CREATE OR REPLACE FUNCTION public.enforce_provider_on_booking_quote()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  account_state text;
BEGIN
  IF TG_OP = 'UPDATE' AND COALESCE(NEW.status NOT IN ('sent', 'accepted'), true) THEN
    RETURN NEW;
  END IF;

  SELECT account_status INTO account_state
  FROM public.service_providers WHERE id = NEW.provider_id FOR SHARE;
  IF NOT FOUND OR account_state = 'suspended' THEN
    RAISE EXCEPTION 'This provider is currently unavailable.';
  END IF;

  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS enforce_provider_on_booking_quote ON public.booking_quotes;
CREATE TRIGGER enforce_provider_on_booking_quote
  BEFORE INSERT OR UPDATE OF provider_id, status, quoted_price, breakdown, description,
    validity_days, valid_until, revision_count, superseded_at, sent_at
  ON public.booking_quotes FOR EACH ROW EXECUTE FUNCTION public.enforce_provider_on_booking_quote();

CREATE OR REPLACE FUNCTION public.accept_service_booking_quote(
  p_booking_id uuid,
  p_quote_id uuid,
  p_customer_id uuid
) RETURNS numeric
-- Existing booking status/audit triggers resolve their tables in public.
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $$
DECLARE
  target_booking public.bookings%ROWTYPE;
  target_quote public.booking_quotes%ROWTYPE;
  account_state text;
  accepted_status public.booking_status;
BEGIN
  SELECT * INTO target_booking FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found.';
  END IF;
  IF target_booking.customer_id IS DISTINCT FROM p_customer_id THEN
    RAISE EXCEPTION 'This booking does not belong to your account.';
  END IF;
  IF target_booking.status IS DISTINCT FROM 'quote_sent' THEN
    RAISE EXCEPTION 'This booking cannot accept a quote in its current state.';
  END IF;

  SELECT account_status INTO account_state
  FROM public.service_providers WHERE id = target_booking.provider_id FOR SHARE;
  IF NOT FOUND OR account_state = 'suspended' THEN
    RAISE EXCEPTION 'This provider is currently unavailable.';
  END IF;

  SELECT * INTO target_quote FROM public.booking_quotes
  WHERE id = p_quote_id AND booking_id = p_booking_id AND provider_id = target_booking.provider_id
    AND superseded_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quote not found.';
  END IF;
  -- An older split write may already have recorded the customer's reply.
  IF target_quote.status IS NULL OR target_quote.status NOT IN ('sent', 'viewed', 'accepted')
    OR (target_quote.status <> 'accepted' AND target_quote.valid_until <= clock_timestamp()) THEN
    RAISE EXCEPTION 'This quote is no longer available to accept.';
  END IF;

  PERFORM set_config('app.current_user_id', p_customer_id::text, true);
  PERFORM set_config('app.current_user_role', 'customer', true);

  UPDATE public.booking_quotes SET
    status = 'accepted',
    responded_at = CASE WHEN status = 'accepted' THEN COALESCE(responded_at, now()) ELSE now() END
  WHERE id = p_quote_id;
  UPDATE public.bookings SET status = 'quote_accepted', agreed_price = target_quote.quoted_price
  WHERE id = p_booking_id RETURNING status INTO accepted_status;
  IF accepted_status IS DISTINCT FROM 'quote_accepted' THEN
    RAISE EXCEPTION 'This booking cannot accept a quote in its current state.';
  END IF;

  RETURN target_quote.quoted_price;
END
$$;

REVOKE ALL ON FUNCTION public.set_service_provider_account_status(uuid, uuid, text, text, text, timestamptz)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.accept_service_booking_quote(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_provider_on_booking_admission(), public.enforce_provider_on_booking_quote()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stamp_provider_account_status_change(), public.remove_erased_provider_account_status_notices()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_service_provider_account_status(uuid, uuid, text, text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.accept_service_booking_quote(uuid, uuid, uuid) TO service_role;

-- Suspend the provider's public identity while preserving unrelated reasons
-- the same person can have a public profile.
CREATE OR REPLACE VIEW public.profiles_public AS
SELECT p.id, p.full_name, p.avatar_url, p.is_verified
FROM public.profiles AS p
WHERE p.id = auth.uid()
   OR EXISTS (SELECT 1 FROM public.service_providers AS provider
               WHERE provider.user_id = p.id AND provider.is_active IS TRUE AND provider.account_status = 'active')
   OR EXISTS (SELECT 1 FROM public.reviews AS review
               WHERE review.reviewer_id = p.id AND review.is_hidden IS FALSE)
   OR EXISTS (SELECT 1 FROM public.bookings AS booking
               JOIN public.service_providers AS provider ON provider.id = booking.provider_id
               WHERE booking.customer_id = p.id AND provider.user_id = auth.uid())
   OR EXISTS (SELECT 1 FROM public.listings AS listing
               WHERE listing.landlord_id = p.id AND listing.status = 'active');

-- Match the existing parent marketplace rule without changing own reads.
DROP POLICY IF EXISTS provider_services_select_public ON public.provider_services;
CREATE POLICY provider_services_select_public ON public.provider_services
  FOR SELECT TO anon, authenticated USING (
    is_active IS TRUE AND EXISTS (
      SELECT 1 FROM public.service_providers AS provider
      WHERE provider.id = provider_services.provider_id
        AND provider.is_active IS TRUE AND provider.account_status = 'active'
    )
  );

DROP POLICY IF EXISTS provider_availability_select_public ON public.provider_availability;
CREATE POLICY provider_availability_select_public ON public.provider_availability
  FOR SELECT TO anon, authenticated USING (
    is_active IS TRUE AND EXISTS (
      SELECT 1 FROM public.service_providers AS provider
      WHERE provider.id = provider_availability.provider_id
        AND provider.is_active IS TRUE AND provider.account_status = 'active'
    )
  );

DROP POLICY IF EXISTS provider_availability_intervals_select_public ON public.provider_availability_intervals;
CREATE POLICY provider_availability_intervals_select_public ON public.provider_availability_intervals
  FOR SELECT TO anon, authenticated USING (
    is_active IS TRUE AND EXISTS (
      SELECT 1 FROM public.service_providers AS provider
      WHERE provider.id = provider_availability_intervals.provider_id
        AND provider.is_active IS TRUE AND provider.account_status = 'active'
    )
  );

DROP POLICY IF EXISTS provider_availability_intervals_select_own ON public.provider_availability_intervals;
CREATE POLICY provider_availability_intervals_select_own ON public.provider_availability_intervals
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.service_providers AS provider
    WHERE provider.id = provider_availability_intervals.provider_id AND provider.user_id = (SELECT auth.uid())
  ));
