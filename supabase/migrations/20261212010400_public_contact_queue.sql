-- Private outbox for the public contact form. The application owns input
-- validation and abuse controls at the edge. These RPCs enforce the same
-- message bounds, durable deduplication and an independent email rate limit.
CREATE TABLE IF NOT EXISTS public.public_contact_submissions (
  submission_id uuid PRIMARY KEY,
  request_digest bytea NOT NULL CHECK (octet_length(request_digest) = 32),
  email_digest bytea NOT NULL CHECK (octet_length(email_digest) = 32),
  topic text NOT NULL CHECK (topic IN ('general', 'support', 'enterprise', 'partnership', 'press')),
  name text CHECK (char_length(name) BETWEEN 1 AND 120),
  email text CHECK (char_length(email) BETWEEN 6 AND 254),
  message text CHECK (char_length(message) BETWEEN 20 AND 4000),
  accepted_at timestamptz NOT NULL CHECK (isfinite(accepted_at)),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed')),
  available_at timestamptz CHECK (isfinite(available_at)),
  lease_token uuid,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  sent_at timestamptz CHECK (isfinite(sent_at) AND sent_at >= accepted_at),
  CHECK ((status IN ('queued', 'sending')) = (available_at IS NOT NULL)),
  CHECK ((status = 'sending') = (lease_token IS NOT NULL)),
  CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  CHECK (
    (status = 'sent' AND name IS NULL AND email IS NULL AND message IS NULL)
    OR (status <> 'sent' AND name IS NOT NULL AND email IS NOT NULL AND message IS NOT NULL)
  )
);

ALTER TABLE public.public_contact_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.public_contact_submissions FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS public_contact_submissions_due_idx
  ON public.public_contact_submissions (available_at, submission_id)
  WHERE status IN ('queued', 'sending');
CREATE INDEX IF NOT EXISTS public_contact_submissions_email_idx
  ON public.public_contact_submissions (email_digest, accepted_at);
CREATE INDEX IF NOT EXISTS public_contact_submissions_retention_idx
  ON public.public_contact_submissions (accepted_at, submission_id);

CREATE OR REPLACE FUNCTION public.submit_public_contact(
  p_submission_id uuid, p_topic text, p_name text, p_email text, p_message text
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '3s'
AS $$
DECLARE
  v_name text := btrim(p_name, E' \t\n\r\f\013');
  v_email text := lower(btrim(p_email, E' \t\n\r\f\013') COLLATE "C");
  v_message text := btrim(p_message, E' \t\n\r\f\013');
  v_request_digest bytea;
  v_email_digest bytea;
  v_existing_digest bytea;
  v_now timestamptz;
BEGIN
  IF p_submission_id IS NULL
    OR p_topic IS NULL OR p_topic NOT IN ('general', 'support', 'enterprise', 'partnership', 'press')
    OR v_name IS NULL OR char_length(v_name) NOT BETWEEN 1 AND 120 OR v_name ~ '[[:cntrl:]]'
    OR v_email IS NULL OR char_length(v_email) NOT BETWEEN 6 AND 254
    OR v_email COLLATE "C" !~ '^[a-z0-9.!#$%&''*+/=?^_\x60{|}~-]+@[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$'
    OR v_message IS NULL OR char_length(v_message) NOT BETWEEN 20 AND 4000
    OR translate(v_message, E'\t\n\r', '') ~ '[[:cntrl:]]'
  THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  v_request_digest := sha256(convert_to(jsonb_build_array(p_topic, v_name, v_email, v_message)::text, 'UTF8'));
  v_email_digest := sha256(convert_to(v_email, 'UTF8'));

  -- Always take the request lock before the separate email lock. Retrying an
  -- existing request never uses a new slot in the rolling limit.
  PERFORM pg_advisory_xact_lock(hashtext('mitasafi:public-contact:submission'), hashtext(p_submission_id::text));
  SELECT submission.request_digest INTO v_existing_digest
  FROM public.public_contact_submissions AS submission
  WHERE submission.submission_id = p_submission_id;
  IF FOUND THEN
    RETURN jsonb_build_object('status',
      CASE WHEN v_existing_digest = v_request_digest THEN 'received' ELSE 'conflict' END);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('mitasafi:public-contact:email'), hashtext(encode(v_email_digest, 'hex')));
  v_now := clock_timestamp();
  IF (SELECT count(*) FROM public.public_contact_submissions AS submission
        WHERE submission.email_digest = v_email_digest
          AND submission.accepted_at > v_now - interval '1 hour') >= 5 THEN
    RETURN jsonb_build_object('status', 'rate_limited');
  END IF;

  INSERT INTO public.public_contact_submissions (
    submission_id, request_digest, email_digest, topic, name, email, message, accepted_at, available_at
  ) VALUES (
    p_submission_id, v_request_digest, v_email_digest, p_topic, v_name, v_email, v_message, v_now, v_now
  );
  RETURN jsonb_build_object('status', 'received');
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_due_public_contact(
  p_limit integer DEFAULT 12, p_submission_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '3s'
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_limit integer := least(25, greatest(0, coalesce(p_limit, 12)));
  v_purged_pending integer := 0;
  v_expired integer := 0;
  v_rows jsonb;
BEGIN
  IF p_submission_id IS NULL THEN
    -- Batch workers also expire and purge old records. Each sweep is bounded
    -- and leaves a live sender's lease alone.
    WITH purgeable AS (
      SELECT submission.submission_id
      FROM public.public_contact_submissions AS submission
      WHERE submission.accepted_at <= v_now - interval '7 days'
        AND (submission.status <> 'sending' OR submission.available_at <= v_now)
      ORDER BY submission.accepted_at, submission.submission_id
      LIMIT 200 FOR UPDATE SKIP LOCKED
    ), purged AS (
      DELETE FROM public.public_contact_submissions AS submission
      USING purgeable WHERE submission.submission_id = purgeable.submission_id
      RETURNING submission.status
    )
    SELECT count(*) INTO v_purged_pending FROM purged WHERE status IN ('queued', 'sending');

    WITH overdue AS (
      SELECT submission.submission_id
      FROM public.public_contact_submissions AS submission
      WHERE submission.status IN ('queued', 'sending')
        AND submission.accepted_at <= v_now - interval '23 hours'
        AND (submission.status = 'queued' OR submission.available_at <= v_now)
      ORDER BY submission.accepted_at, submission.submission_id
      LIMIT 200 FOR UPDATE SKIP LOCKED
    )
    UPDATE public.public_contact_submissions AS submission
    SET status = 'failed', available_at = NULL, lease_token = NULL
    FROM overdue WHERE submission.submission_id = overdue.submission_id;
    GET DIAGNOSTICS v_expired = ROW_COUNT;
  END IF;

  WITH due AS (
    SELECT submission.submission_id
    FROM public.public_contact_submissions AS submission
    WHERE submission.status IN ('queued', 'sending')
      AND submission.available_at <= v_now
      AND submission.accepted_at > v_now - interval '23 hours'
      AND (p_submission_id IS NULL OR submission.submission_id = p_submission_id)
    ORDER BY submission.available_at, submission.submission_id
    LIMIT v_limit FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.public_contact_submissions AS submission
    SET status = 'sending', available_at = v_now + interval '2 minutes',
        lease_token = gen_random_uuid(), attempt_count = submission.attempt_count + 1
    FROM due WHERE submission.submission_id = due.submission_id
    RETURNING submission.submission_id, submission.lease_token,
      submission.name, submission.email, submission.topic, submission.message
  )
  SELECT coalesce(jsonb_agg(to_jsonb(claimed) ORDER BY claimed.submission_id), '[]'::jsonb)
  INTO v_rows FROM claimed;

  RETURN jsonb_build_object('rows', v_rows, 'expired', v_expired + v_purged_pending);
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_public_contact_delivery(
  p_submission_id uuid, p_lease_token uuid, p_outcome text
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '3s'
AS $$
DECLARE
  v_submission public.public_contact_submissions%ROWTYPE;
  v_now timestamptz;
  v_next_attempt timestamptz;
  v_status text;
  v_delays interval[] := ARRAY[interval '1 minute', interval '3 minutes', interval '10 minutes',
    interval '30 minutes', interval '1 hour'];
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('sent', 'retry') OR p_lease_token IS NULL THEN
    RETURN jsonb_build_object('status', 'stale');
  END IF;

  SELECT submission.* INTO v_submission
  FROM public.public_contact_submissions AS submission
  WHERE submission.submission_id = p_submission_id AND submission.status = 'sending'
    AND submission.lease_token = p_lease_token
  FOR UPDATE;
  v_now := clock_timestamp();
  IF NOT FOUND OR v_submission.available_at <= v_now THEN
    RETURN jsonb_build_object('status', 'stale');
  END IF;

  IF p_outcome = 'sent' THEN
    UPDATE public.public_contact_submissions
    SET status = 'sent', available_at = NULL, lease_token = NULL,
        sent_at = v_now, name = NULL, email = NULL, message = NULL
    WHERE submission_id = p_submission_id;
    RETURN jsonb_build_object('status', 'sent');
  END IF;

  v_next_attempt := v_now + v_delays[least(v_submission.attempt_count, cardinality(v_delays))];
  IF v_next_attempt >= v_submission.accepted_at + interval '23 hours' THEN
    v_status := 'failed';
    v_next_attempt := NULL;
  ELSE
    v_status := 'queued';
  END IF;

  UPDATE public.public_contact_submissions
  SET status = v_status, available_at = v_next_attempt, lease_token = NULL
  WHERE submission_id = p_submission_id;
  RETURN jsonb_build_object('status', v_status);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_public_contact(uuid, text, text, text, text),
  public.claim_due_public_contact(integer, uuid), public.finish_public_contact_delivery(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_public_contact(uuid, text, text, text, text),
  public.claim_due_public_contact(integer, uuid), public.finish_public_contact_delivery(uuid, uuid, text)
  TO service_role;
NOTIFY pgrst, 'reload schema';
