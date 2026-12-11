-- A relist reminder is one-shot. A fresh cycle requires explicit enrollment,
-- and old subscriptions cannot authorize delivery through the former API.
ALTER TABLE public.listing_waitlist
  ADD COLUMN IF NOT EXISTS cycle_id uuid,
  ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS confirmation_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_public_activation_at timestamptz;

DROP POLICY IF EXISTS "Anyone can join waitlist" ON public.listing_waitlist;
DROP POLICY IF EXISTS "Users can view own waitlist" ON public.listing_waitlist;
DROP POLICY IF EXISTS "Users can delete own waitlist" ON public.listing_waitlist;
REVOKE ALL ON TABLE public.listing_waitlist FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS listing_waitlist_confirmation_window_idx
  ON public.listing_waitlist (email, confirmation_requested_at DESC)
  WHERE confirmation_requested_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.listing_waitlist_delivery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id uuid NOT NULL REFERENCES public.listing_waitlist(id) ON DELETE CASCADE,
  cycle_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('confirmation', 'available_email', 'available_in_app')),
  listing_title text NOT NULL CHECK (char_length(listing_title) BETWEEN 1 AND 150),
  activation_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('queued', 'leased', 'sending', 'sent', 'failed', 'review', 'cancelled')),
  due_at timestamptz,
  lease_token uuid,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  dispatch_unresolved boolean NOT NULL DEFAULT false,
  provider_id text,
  CHECK ((status IN ('queued', 'leased', 'sending')) = (due_at IS NOT NULL)),
  CHECK ((status IN ('leased', 'sending')) = (lease_token IS NOT NULL))
);
ALTER TABLE public.listing_waitlist_delivery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.listing_waitlist_delivery FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS listing_waitlist_delivery_due_idx ON public.listing_waitlist_delivery (due_at, id)
  WHERE status IN ('queued', 'leased', 'sending');
CREATE INDEX IF NOT EXISTS listing_waitlist_delivery_entry_idx ON public.listing_waitlist_delivery (entry_id, cycle_id);
CREATE UNIQUE INDEX IF NOT EXISTS listing_waitlist_delivery_available_once_idx
  ON public.listing_waitlist_delivery (entry_id, cycle_id, kind)
  WHERE kind IN ('available_email', 'available_in_app') AND status <> 'cancelled';
CREATE UNIQUE INDEX IF NOT EXISTS listing_waitlist_delivery_confirmation_pending_idx
  ON public.listing_waitlist_delivery (entry_id, cycle_id)
  WHERE kind = 'confirmation' AND status IN ('queued', 'leased', 'sending');

CREATE OR REPLACE FUNCTION public.enqueue_listing_waitlist_availability(
  p_listing_id uuid, p_entry_id uuid, p_listing_title text, p_activation_at timestamptz
)
RETURNS void LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  INSERT INTO public.listing_waitlist_delivery (entry_id, cycle_id, kind, listing_title,
    activation_at, status, due_at, created_at, expires_at)
  SELECT entry.id, entry.cycle_id, channel.kind,
    coalesce(nullif(left(btrim(regexp_replace(p_listing_title, '[[:cntrl:]]', ' ', 'g')), 150), ''), 'This rental'),
    p_activation_at, 'queued', timing.now, timing.now, timing.now + interval '23 hours'
  FROM public.listing_waitlist AS entry
  CROSS JOIN (SELECT clock_timestamp() AS now) AS timing
  CROSS JOIN LATERAL (VALUES ('available_email', true), ('available_in_app', entry.user_id IS NOT NULL)) AS channel(kind, allowed)
  WHERE entry.listing_id = p_listing_id AND (p_entry_id IS NULL OR entry.id = p_entry_id)
    AND entry.cycle_id IS NOT NULL AND entry.is_active IS TRUE AND entry.email_confirmed_at IS NOT NULL
    AND channel.allowed
    AND (entry.user_id IS NULL OR public.rent_notice_actor_active(entry.user_id))
  ON CONFLICT DO NOTHING;
$$;

CREATE OR REPLACE FUNCTION public.notify_waitlist_on_listing_active()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'active' AND OLD.status IS DISTINCT FROM 'active' THEN
    UPDATE public.listing_waitlist SET last_public_activation_at = transaction_timestamp()
    WHERE listing_id = NEW.id AND cycle_id IS NOT NULL AND is_active IS TRUE AND email_confirmed_at IS NULL;
    PERFORM public.enqueue_listing_waitlist_availability(NEW.id, NULL, NEW.title, transaction_timestamp());
  ELSIF OLD.status = 'active' AND NEW.status IS DISTINCT FROM 'active' THEN
    UPDATE public.listing_waitlist_delivery AS job
      SET status = CASE WHEN job.dispatch_unresolved THEN 'review' ELSE 'cancelled' END,
        due_at = NULL, lease_token = NULL
    FROM public.listing_waitlist AS entry
    WHERE entry.listing_id = NEW.id AND entry.id = job.entry_id AND entry.cycle_id = job.cycle_id
      AND job.kind IN ('available_email', 'available_in_app') AND job.status IN ('queued', 'leased');
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.join_listing_waitlist(
  p_listing_id uuid, p_email text, p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_email text := nullif(lower(btrim(p_email) COLLATE "C"), '');
  v_listing public.listings%ROWTYPE;
  v_entry public.listing_waitlist%ROWTYPE;
  v_existing boolean;
  v_proved boolean := false;
  v_now timestamptz;
  v_title text;
BEGIN
  IF p_listing_id IS NULL OR v_email IS NULL OR char_length(v_email) > 254
    OR v_email COLLATE "C" !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    OR v_email ~ '[[:cntrl:]]' THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;

  SELECT * INTO v_listing FROM public.listings WHERE id = p_listing_id FOR UPDATE;
  IF NOT FOUND OR v_listing.status IS NULL OR v_listing.status NOT IN ('active', 'paused', 'rented')
    OR v_listing.landlord_id = p_actor_id THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  IF v_listing.status = 'active' THEN RETURN jsonb_build_object('status', 'available'); END IF;

  IF p_actor_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('mitasafi:listing-waitlist:owner'), hashtext(p_actor_id::text));
    IF NOT public.rent_notice_actor_active(p_actor_id) THEN
      RETURN jsonb_build_object('status', 'unavailable');
    END IF;
    v_proved := EXISTS (SELECT 1 FROM public.rent_notice_contact(p_actor_id, 'email') AS contact
      WHERE lower(contact.address COLLATE "C") = v_email);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('mitasafi:listing-waitlist:recipient'), hashtext(v_email));
  v_now := clock_timestamp();

  -- A signed-in renter has one active waitlist entry per listing. An older,
  -- untrusted entry was never allowed to establish the account association.
  IF p_actor_id IS NOT NULL THEN
    SELECT * INTO v_entry FROM public.listing_waitlist
    WHERE listing_id = p_listing_id AND user_id = p_actor_id AND cycle_id IS NOT NULL
      AND is_active IS TRUE AND notified_at IS NULL AND email IS DISTINCT FROM v_email
    ORDER BY created_at DESC NULLS LAST, id LIMIT 1;
    IF FOUND THEN RETURN jsonb_build_object('status',
      CASE WHEN v_entry.email_confirmed_at IS NULL THEN 'confirmation_needed' ELSE 'waiting' END); END IF;
  END IF;

  SELECT * INTO v_entry FROM public.listing_waitlist
  WHERE listing_id = p_listing_id AND email = v_email FOR UPDATE;
  v_existing := FOUND;
  IF v_existing AND v_entry.cycle_id IS NOT NULL AND v_entry.is_active IS TRUE
    AND v_entry.notified_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.listing_waitlist_delivery AS job
      WHERE job.entry_id = v_entry.id AND job.cycle_id = v_entry.cycle_id
        AND job.kind = 'available_email' AND job.status IN ('failed', 'review')) THEN
    -- An account that proved this address can adopt a guest's subscription.
    -- Nobody else can take ownership or discover the subscription's status.
    IF p_actor_id IS DISTINCT FROM v_entry.user_id
      AND NOT (v_proved AND v_entry.user_id IS NULL) THEN
      RETURN jsonb_build_object('status', 'confirmation_needed');
    END IF;
    IF v_proved THEN
      UPDATE public.listing_waitlist SET email_confirmed_at = coalesce(email_confirmed_at, v_now), user_id = p_actor_id
      WHERE id = v_entry.id;
      UPDATE public.listing_waitlist_delivery SET status = 'cancelled', lease_token = NULL, due_at = NULL
      WHERE entry_id = v_entry.id AND cycle_id = v_entry.cycle_id AND kind = 'confirmation'
        AND status IN ('queued', 'leased');
      RETURN jsonb_build_object('status', 'waiting');
    END IF;
    IF v_entry.email_confirmed_at IS NOT NULL THEN
      RETURN jsonb_build_object('status', CASE WHEN p_actor_id IS NULL THEN 'confirmation_needed' ELSE 'waiting' END);
    END IF;
  ELSE
    IF v_existing AND v_entry.cycle_id IS NOT NULL AND v_entry.user_id IS NOT NULL
      AND p_actor_id IS DISTINCT FROM v_entry.user_id THEN
      RETURN jsonb_build_object('status', 'confirmation_needed');
    END IF;
    IF (p_actor_id IS NOT NULL AND (SELECT count(*) FROM public.listing_waitlist
      WHERE user_id = p_actor_id AND cycle_id IS NOT NULL AND is_active IS TRUE) >= 20)
      OR (p_actor_id IS NULL AND (SELECT count(*) FROM public.listing_waitlist
        WHERE email = v_email AND cycle_id IS NOT NULL AND is_active IS TRUE
          AND (email_confirmed_at IS NOT NULL OR created_at > v_now - interval '24 hours')) >= 5)
    THEN RETURN jsonb_build_object('status', 'rate_limited'); END IF;

    INSERT INTO public.listing_waitlist (listing_id, user_id, email, notify_email, notify_sms,
      is_active, created_at, cycle_id, email_confirmed_at)
    VALUES (p_listing_id, p_actor_id, v_email, true, false, true, v_now, gen_random_uuid(),
      CASE WHEN v_proved THEN v_now END)
    ON CONFLICT (listing_id, email) DO UPDATE SET user_id = excluded.user_id, phone = NULL, name = NULL,
      notify_email = true, notify_sms = false, is_active = true, created_at = excluded.created_at,
      notified_at = NULL, cycle_id = excluded.cycle_id, email_confirmed_at = excluded.email_confirmed_at,
      last_public_activation_at = NULL
    RETURNING * INTO v_entry;
    IF v_proved THEN RETURN jsonb_build_object('status', 'waiting'); END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.listing_waitlist
      WHERE email = v_email AND confirmation_requested_at > v_now - interval '15 minutes')
    AND NOT EXISTS (SELECT 1 FROM public.listing_waitlist_delivery AS job WHERE job.entry_id = v_entry.id
      AND job.cycle_id = v_entry.cycle_id AND job.kind = 'confirmation'
      AND job.status IN ('queued', 'leased', 'sending')) THEN
    v_title := coalesce(nullif(left(btrim(regexp_replace(v_listing.title, '[[:cntrl:]]', ' ', 'g')), 150), ''), 'This rental');
    UPDATE public.listing_waitlist SET confirmation_requested_at = v_now WHERE id = v_entry.id;
    INSERT INTO public.listing_waitlist_delivery (entry_id, cycle_id, kind, listing_title,
      activation_at, status, due_at, created_at, expires_at)
    VALUES (v_entry.id, v_entry.cycle_id, 'confirmation', v_title, v_now, 'queued', v_now,
      v_now, v_now + interval '23 hours');
  END IF;
  RETURN jsonb_build_object('status', 'confirmation_needed');
END;
$$;

CREATE OR REPLACE FUNCTION public.get_listing_waitlist_status(p_listing_id uuid, p_actor_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('status', coalesce((
    SELECT CASE
      WHEN entry.notified_at IS NOT NULL THEN 'notified'
      WHEN entry.is_active IS NOT TRUE THEN 'none'
      WHEN (entry.email_confirmed_at IS NULL AND (
        SELECT job.status FROM public.listing_waitlist_delivery AS job
        WHERE job.entry_id = entry.id AND job.cycle_id = entry.cycle_id AND job.kind = 'confirmation'
        ORDER BY job.created_at DESC, job.id LIMIT 1) IN ('failed', 'review'))
        OR EXISTS (SELECT 1 FROM public.listing_waitlist_delivery AS job WHERE job.entry_id = entry.id
          AND job.cycle_id = entry.cycle_id AND job.kind <> 'confirmation' AND job.status IN ('failed', 'review'))
      THEN 'delivery_unavailable'
      WHEN entry.email_confirmed_at IS NULL THEN 'confirmation_needed'
      ELSE 'waiting'
    END
    FROM public.listing_waitlist AS entry
    WHERE entry.listing_id = p_listing_id AND entry.user_id = p_actor_id AND entry.cycle_id IS NOT NULL
      AND public.rent_notice_actor_active(p_actor_id)
    ORDER BY entry.is_active DESC NULLS LAST, entry.created_at DESC NULLS LAST, entry.id LIMIT 1
  ), 'none'));
$$;

CREATE OR REPLACE FUNCTION public.leave_listing_waitlist(p_listing_id uuid, p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
BEGIN
  IF public.rent_notice_actor_active(p_actor_id) THEN
    PERFORM 1 FROM public.listings WHERE id = p_listing_id FOR UPDATE;
    WITH stopped AS (
      UPDATE public.listing_waitlist SET is_active = false
      WHERE listing_id = p_listing_id AND user_id = p_actor_id AND cycle_id IS NOT NULL AND is_active IS TRUE
      RETURNING id, cycle_id
    )
    UPDATE public.listing_waitlist_delivery AS job
      SET status = CASE WHEN job.dispatch_unresolved THEN 'review' ELSE 'cancelled' END,
        due_at = NULL, lease_token = NULL
    FROM stopped WHERE job.entry_id = stopped.id AND job.cycle_id = stopped.cycle_id
      AND job.status IN ('queued', 'leased');
  END IF;
  RETURN jsonb_build_object('status', 'stopped');
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_listing_waitlist_link(p_entry_id uuid, p_cycle_id uuid, p_action text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_listing_id uuid;
  v_listing public.listings%ROWTYPE;
  v_entry public.listing_waitlist%ROWTYPE;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('confirm', 'unsubscribe') OR p_cycle_id IS NULL THEN
    RETURN jsonb_build_object('status', 'unavailable');
  END IF;
  SELECT listing_id INTO v_listing_id FROM public.listing_waitlist WHERE id = p_entry_id AND cycle_id = p_cycle_id;
  SELECT * INTO v_listing FROM public.listings WHERE id = v_listing_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  SELECT * INTO v_entry FROM public.listing_waitlist WHERE id = p_entry_id AND cycle_id = p_cycle_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;

  IF p_action = 'unsubscribe' THEN
    UPDATE public.listing_waitlist SET is_active = false WHERE id = v_entry.id;
    UPDATE public.listing_waitlist_delivery SET
      status = CASE WHEN dispatch_unresolved THEN 'review' ELSE 'cancelled' END,
      due_at = NULL, lease_token = NULL
    WHERE entry_id = v_entry.id AND cycle_id = p_cycle_id AND status IN ('queued', 'leased');
    RETURN jsonb_build_object('status', 'stopped');
  END IF;
  IF v_entry.is_active IS NOT TRUE OR v_entry.confirmation_requested_at IS NULL
    OR v_listing.status IS NULL OR v_listing.status NOT IN ('active', 'paused', 'rented')
    OR (v_entry.user_id IS NOT NULL AND NOT public.rent_notice_actor_active(v_entry.user_id))
  THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  IF v_entry.email_confirmed_at IS NOT NULL THEN RETURN jsonb_build_object('status', 'confirmed'); END IF;

  UPDATE public.listing_waitlist SET email_confirmed_at = clock_timestamp() WHERE id = v_entry.id;
  UPDATE public.listing_waitlist_delivery SET status = 'cancelled', lease_token = NULL, due_at = NULL
  WHERE entry_id = v_entry.id AND cycle_id = p_cycle_id AND kind = 'confirmation' AND status IN ('queued', 'leased');
  IF v_listing.status = 'active' THEN
    PERFORM public.enqueue_listing_waitlist_availability(
      v_listing.id, v_entry.id, v_listing.title, coalesce(v_entry.last_public_activation_at, transaction_timestamp()));
  END IF;
  RETURN jsonb_build_object('status', 'confirmed');
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_listing_waitlist_delivery(
  p_limit integer DEFAULT 12, p_email_enabled boolean DEFAULT true
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_limit integer := least(25, greatest(1, coalesce(p_limit, 12)));
  v_review integer;
  v_jobs jsonb;
BEGIN
  WITH overdue AS (
    SELECT job.id FROM public.listing_waitlist_delivery AS job
    WHERE job.status IN ('queued', 'leased', 'sending') AND job.due_at <= v_now AND job.expires_at <= v_now
    ORDER BY job.due_at, job.id LIMIT 100 FOR UPDATE SKIP LOCKED
  )
  UPDATE public.listing_waitlist_delivery AS job
    SET status = 'review', due_at = NULL, lease_token = NULL
  FROM overdue WHERE job.id = overdue.id;
  GET DIAGNOSTICS v_review = ROW_COUNT;

  WITH due AS (
    SELECT job.id FROM public.listing_waitlist_delivery AS job
    WHERE job.status IN ('queued', 'leased', 'sending') AND job.due_at <= v_now AND job.expires_at > v_now
      AND (p_email_enabled IS TRUE OR job.kind = 'available_in_app')
    ORDER BY job.due_at, job.id LIMIT v_limit FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.listing_waitlist_delivery AS job
    SET status = 'leased', due_at = v_now + interval '2 minutes', lease_token = gen_random_uuid()
    FROM due WHERE job.id = due.id RETURNING job.id, job.lease_token
  )
  SELECT coalesce(jsonb_agg(to_jsonb(claimed) ORDER BY claimed.id), '[]'::jsonb) INTO v_jobs FROM claimed;
  RETURN jsonb_build_object('jobs', v_jobs, 'review', v_review);
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_listing_waitlist_notified(p_entry_id uuid, p_cycle_id uuid)
RETURNS void LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  UPDATE public.listing_waitlist AS entry SET notified_at = coalesce(entry.notified_at, clock_timestamp()),
    is_active = entry.is_active IS TRUE AND EXISTS (
      SELECT 1 FROM public.listing_waitlist_delivery AS job
      WHERE job.entry_id = p_entry_id AND job.cycle_id = p_cycle_id
        AND job.kind IN ('available_email', 'available_in_app') AND job.status IN ('queued', 'leased', 'sending'))
  WHERE entry.id = p_entry_id AND entry.cycle_id = p_cycle_id AND EXISTS (
    SELECT 1 FROM public.listing_waitlist_delivery AS job
    WHERE job.entry_id = p_entry_id AND job.cycle_id = p_cycle_id
      AND job.kind IN ('available_email', 'available_in_app') AND job.status = 'sent');
$$;

CREATE OR REPLACE FUNCTION public.begin_listing_waitlist_delivery(p_id uuid, p_lease_token uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_listing_id uuid;
  v_entry_id uuid;
  v_listing public.listings%ROWTYPE;
  v_entry public.listing_waitlist%ROWTYPE;
  v_job public.listing_waitlist_delivery%ROWTYPE;
  v_now timestamptz;
  v_status text;
BEGIN
  SELECT entry.id, entry.listing_id INTO v_entry_id, v_listing_id
  FROM public.listing_waitlist_delivery AS job
  JOIN public.listing_waitlist AS entry ON entry.id = job.entry_id WHERE job.id = p_id;
  -- Share the listing lock order with enrollment, withdrawal and relisting.
  SELECT * INTO v_listing FROM public.listings WHERE id = v_listing_id FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'stale'); END IF;
  SELECT * INTO v_entry FROM public.listing_waitlist WHERE id = v_entry_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'stale'); END IF;
  SELECT * INTO v_job FROM public.listing_waitlist_delivery
  WHERE id = p_id AND lease_token = p_lease_token AND status = 'leased' FOR UPDATE;
  v_now := clock_timestamp();
  IF NOT FOUND OR v_job.due_at <= v_now OR v_job.expires_at <= v_now THEN
    RETURN jsonb_build_object('status', 'stale');
  END IF;

  IF v_entry.cycle_id IS DISTINCT FROM v_job.cycle_id OR v_entry.is_active IS NOT TRUE
    OR (v_entry.user_id IS NOT NULL AND NOT public.rent_notice_actor_active(v_entry.user_id))
    OR (v_job.kind = 'confirmation' AND (v_entry.email_confirmed_at IS NOT NULL
      OR v_listing.status IS NULL OR v_listing.status NOT IN ('active', 'paused', 'rented')))
    OR (v_job.kind <> 'confirmation' AND (v_entry.email_confirmed_at IS NULL OR v_listing.status IS DISTINCT FROM 'active'))
    OR (v_job.kind = 'available_in_app' AND v_entry.user_id IS NULL) THEN
    v_status := CASE WHEN v_job.dispatch_unresolved AND v_job.kind <> 'confirmation' THEN 'review' ELSE 'cancelled' END;
    UPDATE public.listing_waitlist_delivery SET status = v_status, due_at = NULL, lease_token = NULL WHERE id = p_id;
    PERFORM public.mark_listing_waitlist_notified(v_entry.id, v_job.cycle_id);
    RETURN jsonb_build_object('status', v_status);
  END IF;

  IF v_job.kind = 'available_in_app' THEN
    -- The normal saved-rental trigger might already have posted the same
    -- account's alert during this activation. Preserve only one in-app item.
    IF NOT EXISTS (SELECT 1 FROM public.notifications AS notification
      WHERE notification.user_id = v_entry.user_id AND notification.type = 'listing_status_change'
        AND notification.entity_type = 'listing' AND notification.entity_id = v_entry.listing_id
        AND notification.created_at >= v_job.activation_at
        AND notification.metadata->>'new_status' = 'active') THEN
      INSERT INTO public.notifications (user_id, user_role, type, title, message, entity_type, entity_id, metadata)
      VALUES (v_entry.user_id, 'customer', 'listing_status_change',
        v_job.listing_title || ' is back on MitaSafi', 'The rental you were waiting for has been relisted.',
        'listing', v_entry.listing_id, jsonb_build_object('listing_title', v_job.listing_title, 'new_status', 'active'));
    END IF;
    UPDATE public.listing_waitlist_delivery
      SET status = 'sent', due_at = NULL, lease_token = NULL, attempt_count = attempt_count + 1
    WHERE id = p_id;
    PERFORM public.mark_listing_waitlist_notified(v_entry.id, v_job.cycle_id);
    RETURN jsonb_build_object('status', 'sent');
  END IF;

  UPDATE public.listing_waitlist_delivery SET status = 'sending', dispatch_unresolved = true,
    attempt_count = attempt_count + 1, due_at = v_now + interval '2 minutes' WHERE id = p_id;
  RETURN jsonb_build_object('status', 'ready', 'kind', v_job.kind, 'entry_id', v_entry.id,
    'cycle_id', v_job.cycle_id, 'listing_id', v_listing.id, 'listing_title', v_job.listing_title,
    'email', v_entry.email, 'created_at', v_job.created_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_listing_waitlist_delivery(
  p_id uuid, p_lease_token uuid, p_outcome text, p_provider_id text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_listing_id uuid;
  v_entry_id uuid;
  v_listing public.listings%ROWTYPE;
  v_entry public.listing_waitlist%ROWTYPE;
  v_job public.listing_waitlist_delivery%ROWTYPE;
  v_now timestamptz;
  v_next timestamptz;
  v_status text;
  v_delays interval[] := ARRAY[interval '1 minute', interval '5 minutes', interval '15 minutes', interval '1 hour'];
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('accepted', 'retry', 'failed', 'uncertain')
    OR (p_outcome = 'accepted' AND (p_provider_id IS NULL
      OR p_provider_id COLLATE "C" !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'))
  THEN RETURN jsonb_build_object('status', 'stale'); END IF;
  SELECT entry.id, entry.listing_id INTO v_entry_id, v_listing_id
  FROM public.listing_waitlist_delivery AS job
  JOIN public.listing_waitlist AS entry ON entry.id = job.entry_id WHERE job.id = p_id;
  SELECT * INTO v_listing FROM public.listings WHERE id = v_listing_id FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'stale'); END IF;
  SELECT * INTO v_entry FROM public.listing_waitlist WHERE id = v_entry_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'stale'); END IF;
  SELECT * INTO v_job FROM public.listing_waitlist_delivery
  WHERE id = p_id AND lease_token = p_lease_token AND status = 'sending' FOR UPDATE;
  v_now := clock_timestamp();
  IF NOT FOUND OR v_job.due_at <= v_now THEN RETURN jsonb_build_object('status', 'stale'); END IF;

  IF p_outcome = 'accepted' THEN
    v_status := 'sent';
  ELSIF p_outcome = 'failed' THEN
    v_status := 'failed';
  ELSIF p_outcome = 'retry' THEN
    v_next := v_now + v_delays[least(v_job.attempt_count, cardinality(v_delays))];
    IF v_next < v_job.expires_at AND v_entry.cycle_id = v_job.cycle_id AND v_entry.is_active IS TRUE
      AND ((v_job.kind = 'confirmation' AND v_entry.email_confirmed_at IS NULL
        AND v_listing.status IN ('paused', 'rented', 'active'))
        OR (v_job.kind = 'available_email' AND v_listing.status = 'active')) THEN
      UPDATE public.listing_waitlist_delivery SET status = 'queued', due_at = v_next, lease_token = NULL
      WHERE id = p_id;
      RETURN jsonb_build_object('status', 'queued');
    END IF;
    v_status := 'review';
  ELSE
    v_status := 'review';
  END IF;
  UPDATE public.listing_waitlist_delivery SET status = v_status, due_at = NULL, lease_token = NULL,
    dispatch_unresolved = false, provider_id = CASE WHEN v_status = 'sent' THEN p_provider_id END
  WHERE id = p_id;
  IF v_job.kind = 'available_email' THEN PERFORM public.mark_listing_waitlist_notified(v_entry.id, v_job.cycle_id); END IF;
  RETURN jsonb_build_object('status', v_status);
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_listing_waitlist_availability(uuid, uuid, text, timestamptz),
  public.mark_listing_waitlist_notified(uuid, uuid), public.notify_waitlist_on_listing_active(),
  public.join_listing_waitlist(uuid, text, uuid), public.get_listing_waitlist_status(uuid, uuid),
  public.leave_listing_waitlist(uuid, uuid), public.apply_listing_waitlist_link(uuid, uuid, text),
  public.claim_listing_waitlist_delivery(integer, boolean), public.begin_listing_waitlist_delivery(uuid, uuid),
  public.finish_listing_waitlist_delivery(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.join_listing_waitlist(uuid, text, uuid), public.get_listing_waitlist_status(uuid, uuid),
  public.leave_listing_waitlist(uuid, uuid), public.apply_listing_waitlist_link(uuid, uuid, text),
  public.claim_listing_waitlist_delivery(integer, boolean), public.begin_listing_waitlist_delivery(uuid, uuid),
  public.finish_listing_waitlist_delivery(uuid, uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
