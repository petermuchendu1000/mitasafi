-- One durable digest per alert and channel. The exact payload and provider
-- key (digest ID) stay fixed until acceptance or an explicit terminal state.
CREATE TABLE IF NOT EXISTS public.search_alert_digests (
  alert_id uuid NOT NULL REFERENCES public.search_alerts(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email', 'sms')),
  id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  contact_digest bytea NOT NULL CHECK (octet_length(contact_digest) = 32),
  expected_cursor timestamptz CHECK (isfinite(expected_cursor)),
  next_cursor timestamptz NOT NULL CHECK (isfinite(next_cursor)),
  payload jsonb,
  listing_count integer NOT NULL CHECK (listing_count BETWEEN 1 AND 2000),
  status text NOT NULL CHECK (status IN ('queued', 'leased', 'sending', 'sent', 'review', 'failed', 'cancelled')),
  due_at timestamptz,
  lease_token uuid,
  created_at timestamptz NOT NULL CHECK (isfinite(created_at)),
  window_expires_at timestamptz NOT NULL CHECK (isfinite(window_expires_at) AND window_expires_at > created_at),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  PRIMARY KEY (alert_id, channel),
  CHECK ((status IN ('queued', 'leased', 'sending')) = (payload IS NOT NULL)),
  CHECK ((status IN ('queued', 'leased', 'sending')) = (due_at IS NOT NULL)),
  CHECK ((status IN ('leased', 'sending')) = (lease_token IS NOT NULL))
);
ALTER TABLE public.search_alert_digests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.search_alert_digests FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS search_alert_digests_due_idx ON public.search_alert_digests (due_at, alert_id)
  WHERE status IN ('queued', 'leased', 'sending');

CREATE OR REPLACE FUNCTION public.search_alert_verified_contact(p_alert public.search_alerts, p_channel text)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT CASE
    WHEN p_channel = 'email' AND p_alert.notify_email IS TRUE AND p_alert.email_confirmed_at IS NOT NULL
      AND p_alert.email_delivery_needs_review IS FALSE THEN p_alert.email
    WHEN p_channel = 'sms' AND p_alert.notify_sms IS TRUE AND p_alert.sms_confirmed_at IS NOT NULL
      AND p_alert.sms_delivery_needs_review IS FALSE AND EXISTS (
        SELECT 1 FROM public.rent_notice_contact(p_alert.user_id, 'sms') AS current_contact
        WHERE current_contact.address = p_alert.phone) THEN p_alert.phone
    END
  WHERE p_alert.is_active IS TRUE AND (p_alert.user_id IS NULL OR public.rent_notice_actor_active(p_alert.user_id));
$$;
REVOKE ALL ON FUNCTION public.search_alert_verified_contact(public.search_alerts, text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reserve_search_alert_digest(
  p_alert_id uuid, p_channel text, p_expected_cursor timestamptz, p_next_cursor timestamptz, p_payload jsonb
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_alert public.search_alerts%ROWTYPE;
  v_previous public.search_alert_digests%ROWTYPE;
  v_contact text;
  v_now timestamptz;
  v_count integer;
BEGIN
  IF p_channel NOT IN ('email', 'sms') OR p_channel IS NULL OR p_next_cursor IS NULL OR NOT isfinite(p_next_cursor)
    OR (p_expected_cursor IS NOT NULL AND (NOT isfinite(p_expected_cursor) OR p_next_cursor <= p_expected_cursor))
    OR coalesce(jsonb_typeof(p_payload), '') <> 'object' OR octet_length(p_payload::text) > 98304
    OR coalesce(jsonb_typeof(p_payload->'listings'), '') <> 'array'
    OR coalesce(jsonb_typeof(p_payload->'text'), '') <> 'string' OR nullif(p_payload->>'text', '') IS NULL
    OR coalesce(jsonb_typeof(p_payload->'unsubscribe_url'), '') <> 'string'
    OR nullif(p_payload->>'unsubscribe_url', '') IS NULL
  THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  v_count := jsonb_array_length(p_payload->'listings');
  IF v_count NOT BETWEEN 1 AND 2000 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(p_payload->'listings') AS item(value)
    WHERE value IS NULL OR value COLLATE "C" !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  ) THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;

  SELECT * INTO v_alert FROM public.search_alerts WHERE id = p_alert_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  IF (p_channel = 'email' AND v_alert.email_delivery_needs_review)
    OR (p_channel = 'sms' AND v_alert.sms_delivery_needs_review)
  THEN RETURN jsonb_build_object('status', 'review'); END IF;
  v_contact := public.search_alert_verified_contact(v_alert, p_channel);
  IF v_contact IS NULL THEN RETURN jsonb_build_object('status', 'unavailable'); END IF;
  IF (CASE WHEN p_channel = 'email' THEN v_alert.last_notified_at ELSE v_alert.last_sms_notified_at END)
    IS DISTINCT FROM p_expected_cursor THEN RETURN jsonb_build_object('status', 'stale'); END IF;

  SELECT * INTO v_previous FROM public.search_alert_digests WHERE alert_id = p_alert_id AND channel = p_channel FOR UPDATE;
  IF FOUND AND v_previous.status IN ('queued', 'leased', 'sending') THEN RETURN jsonb_build_object('status', 'busy'); END IF;
  v_now := clock_timestamp();
  INSERT INTO public.search_alert_digests (alert_id, channel, contact_digest, expected_cursor, next_cursor,
    payload, listing_count, status, due_at, created_at, window_expires_at)
  VALUES (p_alert_id, p_channel, sha256(convert_to(v_contact, 'UTF8')), p_expected_cursor, p_next_cursor,
    p_payload, v_count, 'queued', v_now, v_now, v_now + interval '23 hours')
  ON CONFLICT (alert_id, channel) DO UPDATE SET id = excluded.id, contact_digest = excluded.contact_digest,
    expected_cursor = excluded.expected_cursor, next_cursor = excluded.next_cursor, payload = excluded.payload,
    listing_count = excluded.listing_count, status = excluded.status, due_at = excluded.due_at, lease_token = NULL,
    created_at = excluded.created_at, window_expires_at = excluded.window_expires_at, attempt_count = 0;
  RETURN jsonb_build_object('status', 'queued');
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_search_alert_digest(p_frequency text, p_channels text[], p_limit integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_alert public.search_alerts%ROWTYPE;
  v_digest public.search_alert_digests%ROWTYPE;
  v_candidate record;
  v_contact text;
  v_token uuid;
  v_now timestamptz := clock_timestamp();
  v_jobs jsonb := '[]'::jsonb;
  v_review integer := 0;
  v_count integer := 0;
  v_limit integer := least(25, greatest(1, coalesce(p_limit, 10)));
BEGIN
  IF p_frequency IS NULL OR p_frequency NOT IN ('instant', 'daily', 'weekly', 'recovery') THEN
    RETURN jsonb_build_object('jobs', v_jobs, 'review', v_review);
  END IF;
  FOR v_candidate IN
    SELECT digest.id, digest.alert_id
    FROM public.search_alert_digests AS digest JOIN public.search_alerts AS alert ON alert.id = digest.alert_id
    WHERE (p_frequency = 'recovery' OR alert.frequency = p_frequency)
      AND digest.status IN ('queued', 'leased', 'sending') AND digest.due_at <= v_now
      AND (digest.window_expires_at <= v_now OR (digest.status = 'sending' AND digest.channel = 'sms')
        OR (alert.is_active IS TRUE AND digest.channel = ANY(p_channels)
          AND ((digest.channel = 'email' AND alert.notify_email IS TRUE AND alert.email_confirmed_at IS NOT NULL
                AND alert.email_delivery_needs_review IS FALSE)
            OR (digest.channel = 'sms' AND alert.notify_sms IS TRUE AND alert.sms_confirmed_at IS NOT NULL
                AND alert.sms_delivery_needs_review IS FALSE))))
    ORDER BY (digest.window_expires_at <= v_now OR (digest.status = 'sending' AND digest.channel = 'sms')) DESC,
      digest.due_at, digest.id LIMIT 250
  LOOP
    -- The parent row always locks first, including while the user pauses or
    -- deletes an alert. A competing worker can move to another alert.
    SELECT * INTO v_alert FROM public.search_alerts WHERE id = v_candidate.alert_id FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN CONTINUE; END IF;
    SELECT * INTO v_digest FROM public.search_alert_digests WHERE id = v_candidate.id FOR UPDATE SKIP LOCKED;
    IF NOT FOUND OR v_digest.status NOT IN ('queued', 'leased', 'sending') OR v_digest.due_at > v_now THEN CONTINUE; END IF;

    IF (v_digest.status = 'sending' AND v_digest.channel = 'sms')
      OR (v_digest.window_expires_at <= v_now AND v_digest.attempt_count > 0) THEN
      UPDATE public.search_alert_digests SET status = 'review', payload = NULL, due_at = NULL, lease_token = NULL
      WHERE id = v_digest.id;
      UPDATE public.search_alerts SET
        email_delivery_needs_review = email_delivery_needs_review OR v_digest.channel = 'email',
        sms_delivery_needs_review = sms_delivery_needs_review OR v_digest.channel = 'sms'
      WHERE id = v_alert.id;
      v_review := v_review + 1;
      CONTINUE;
    END IF;
    IF v_digest.window_expires_at <= v_now THEN
      UPDATE public.search_alert_digests SET status = 'cancelled', payload = NULL, due_at = NULL, lease_token = NULL
      WHERE id = v_digest.id;
      CONTINUE;
    END IF;
    IF v_digest.channel <> ALL(coalesce(p_channels, '{}'::text[])) THEN CONTINUE; END IF;
    IF p_frequency <> 'recovery' AND v_alert.frequency IS DISTINCT FROM p_frequency THEN CONTINUE; END IF;
    v_contact := public.search_alert_verified_contact(v_alert, v_digest.channel);
    IF v_contact IS NULL THEN CONTINUE; END IF;
    IF sha256(convert_to(v_contact, 'UTF8')) IS DISTINCT FROM v_digest.contact_digest
      OR (CASE WHEN v_digest.channel = 'email' THEN v_alert.last_notified_at ELSE v_alert.last_sms_notified_at END)
        IS DISTINCT FROM v_digest.expected_cursor THEN
      UPDATE public.search_alert_digests SET status = 'cancelled', payload = NULL, due_at = NULL, lease_token = NULL
      WHERE id = v_digest.id;
      CONTINUE;
    END IF;

    v_token := gen_random_uuid();
    UPDATE public.search_alert_digests SET status = 'leased', due_at = v_now + interval '2 minutes', lease_token = v_token
    WHERE id = v_digest.id;
    v_jobs := v_jobs || jsonb_build_array(jsonb_build_object('id', v_digest.id, 'lease_token', v_token,
      'alert_id', v_alert.id, 'channel', v_digest.channel, 'contact', v_contact, 'payload', v_digest.payload,
      'window_expires_at', v_digest.window_expires_at));
    v_count := v_count + 1;
    EXIT WHEN v_count >= v_limit;
  END LOOP;
  RETURN jsonb_build_object('jobs', v_jobs, 'review', v_review);
END;
$$;

CREATE OR REPLACE FUNCTION public.begin_search_alert_digest(p_id uuid, p_lease_token uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_alert public.search_alerts%ROWTYPE;
  v_digest public.search_alert_digests%ROWTYPE;
  v_alert_id uuid;
  v_contact text;
  v_now timestamptz;
BEGIN
  SELECT alert_id INTO v_alert_id FROM public.search_alert_digests WHERE id = p_id;
  SELECT * INTO v_alert FROM public.search_alerts WHERE id = v_alert_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'stale'); END IF;
  SELECT * INTO v_digest FROM public.search_alert_digests
  WHERE id = p_id AND lease_token = p_lease_token AND status = 'leased' FOR UPDATE;
  v_now := clock_timestamp();
  IF NOT FOUND OR v_digest.due_at <= v_now OR v_digest.window_expires_at <= v_now THEN
    RETURN jsonb_build_object('status', 'stale');
  END IF;
  v_contact := public.search_alert_verified_contact(v_alert, v_digest.channel);
  IF v_contact IS NULL OR sha256(convert_to(v_contact, 'UTF8')) IS DISTINCT FROM v_digest.contact_digest
    OR (CASE WHEN v_digest.channel = 'email' THEN v_alert.last_notified_at ELSE v_alert.last_sms_notified_at END)
      IS DISTINCT FROM v_digest.expected_cursor
  THEN RETURN jsonb_build_object('status', 'stale'); END IF;
  -- A queued snapshot may become stale before its first delivery. Discard a
  -- never-started digest if any public listing disappeared, leaving the
  -- cursor unchanged so the next scan can rebuild from remaining matches.
  -- Provider retries for a possibly sent digest always reuse its exact body.
  IF v_digest.attempt_count = 0 AND EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(v_digest.payload->'listings') AS item(id)
    WHERE NOT EXISTS (SELECT 1 FROM public.listings_public AS listing
      WHERE listing.id = item.id::uuid AND listing.status = 'active')
  ) THEN
    UPDATE public.search_alert_digests SET status = 'cancelled', payload = NULL, due_at = NULL, lease_token = NULL
    WHERE id = p_id;
    RETURN jsonb_build_object('status', 'stale');
  END IF;
  UPDATE public.search_alert_digests SET status = 'sending', attempt_count = attempt_count + 1,
    due_at = v_now + interval '2 minutes' WHERE id = p_id;
  RETURN jsonb_build_object('status', 'ready');
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_search_alert_digest(p_id uuid, p_lease_token uuid, p_outcome text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  v_alert public.search_alerts%ROWTYPE;
  v_digest public.search_alert_digests%ROWTYPE;
  v_alert_id uuid;
  v_now timestamptz;
  v_next timestamptz;
  v_result text;
  v_delays interval[] := ARRAY[interval '1 minute', interval '5 minutes', interval '15 minutes', interval '1 hour'];
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('accepted', 'retry', 'failed', 'uncertain') THEN
    RETURN jsonb_build_object('status', 'stale');
  END IF;
  SELECT alert_id INTO v_alert_id FROM public.search_alert_digests WHERE id = p_id;
  SELECT * INTO v_alert FROM public.search_alerts WHERE id = v_alert_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'stale'); END IF;
  SELECT * INTO v_digest FROM public.search_alert_digests
  WHERE id = p_id AND lease_token = p_lease_token AND status = 'sending' FOR UPDATE;
  v_now := clock_timestamp();
  IF NOT FOUND OR v_digest.due_at <= v_now THEN RETURN jsonb_build_object('status', 'stale'); END IF;

  IF p_outcome = 'accepted' THEN
    UPDATE public.search_alerts SET
      last_notified_at = CASE WHEN v_digest.channel = 'email' THEN greatest(last_notified_at, v_digest.next_cursor) ELSE last_notified_at END,
      last_sms_notified_at = CASE WHEN v_digest.channel = 'sms' THEN greatest(last_sms_notified_at, v_digest.next_cursor) ELSE last_sms_notified_at END,
      last_email_sent_at = CASE WHEN v_digest.channel = 'email' THEN v_now ELSE last_email_sent_at END,
      last_sms_sent_at = CASE WHEN v_digest.channel = 'sms' THEN v_now ELSE last_sms_sent_at END,
      last_sent_at = greatest(last_sent_at, v_now),
      matches_count = least(2147483647, coalesce(matches_count, 0)::bigint +
        CASE WHEN v_digest.channel = 'email' OR notify_email IS NOT TRUE OR email_confirmed_at IS NULL
          THEN v_digest.listing_count ELSE 0 END)::integer
    WHERE id = v_alert.id;
    v_result := 'sent';
  ELSIF p_outcome = 'retry' THEN
    v_next := v_now + v_delays[least(v_digest.attempt_count, cardinality(v_delays))];
    IF v_next < v_digest.window_expires_at THEN
      UPDATE public.search_alert_digests SET status = 'queued', lease_token = NULL, due_at = v_next WHERE id = p_id;
      RETURN jsonb_build_object('status', 'queued');
    END IF;
    v_result := 'review';
  ELSIF p_outcome = 'failed' THEN
    v_result := 'failed';
  ELSE
    v_result := 'review';
  END IF;

  IF v_result <> 'sent' THEN
    UPDATE public.search_alerts SET
      email_delivery_needs_review = email_delivery_needs_review OR v_digest.channel = 'email',
      sms_delivery_needs_review = sms_delivery_needs_review OR v_digest.channel = 'sms'
    WHERE id = v_alert.id;
  END IF;
  UPDATE public.search_alert_digests SET status = v_result, payload = NULL, due_at = NULL, lease_token = NULL
  WHERE id = p_id;
  RETURN jsonb_build_object('status', v_result);
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_search_alert_digest(uuid, text, timestamptz, timestamptz, jsonb),
  public.claim_search_alert_digest(text, text[], integer), public.begin_search_alert_digest(uuid, uuid),
  public.finish_search_alert_digest(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reserve_search_alert_digest(uuid, text, timestamptz, timestamptz, jsonb),
  public.claim_search_alert_digest(text, text[], integer), public.begin_search_alert_digest(uuid, uuid),
  public.finish_search_alert_digest(uuid, uuid, text) TO service_role;
NOTIFY pgrst, 'reload schema';
