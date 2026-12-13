CREATE TABLE IF NOT EXISTS public.social_publication_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id text NOT NULL CHECK (channel_id ~ '^[A-Za-z0-9_:-]{1,128}$'),
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 5000 AND btrim(text) <> ''),
  media_url text CHECK (char_length(media_url) <= 2048 AND media_url LIKE 'https://%'),
  scheduled_at timestamptz CHECK (isfinite(scheduled_at)),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft', 'scheduled', 'processing', 'submitted', 'published', 'failed', 'needs_review', 'cancelled'
  )),
  error_code text CHECK (error_code ~ '^[a-z0-9_]{1,64}$'),
  remote_post_id text UNIQUE CHECK (remote_post_id ~ '^[A-Za-z0-9_:-]{1,128}$'),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at timestamptz,
  claim_token uuid,
  claim_expires_at timestamptz,
  last_checked_at timestamptz,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (status IN ('draft', 'cancelled') OR (scheduled_at IS NOT NULL AND approved_at IS NOT NULL)),
  CHECK ((status = 'processing') = (claim_token IS NOT NULL)),
  CHECK ((status = 'processing') = (claim_expires_at IS NOT NULL)),
  CHECK (status NOT IN ('submitted', 'published') OR remote_post_id IS NOT NULL),
  CHECK ((status = 'published') = (published_at IS NOT NULL)),
  CHECK ((status IN ('failed', 'needs_review')) = (error_code IS NOT NULL))
);

ALTER TABLE public.social_publication_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.social_publication_posts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.social_publication_posts TO service_role;

CREATE INDEX IF NOT EXISTS social_publications_due_idx
  ON public.social_publication_posts (scheduled_at, id) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS social_publications_expired_claim_idx
  ON public.social_publication_posts (claim_expires_at, id) WHERE status = 'processing';
CREATE INDEX IF NOT EXISTS social_publications_check_idx
  ON public.social_publication_posts (last_checked_at NULLS FIRST, id) WHERE status = 'submitted';

CREATE OR REPLACE FUNCTION public.guard_social_publication_update()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.approved_by IS NOT NULL OR NEW.approved_at IS NOT NULL THEN
      RAISE EXCEPTION 'Social posts must be created as drafts.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status <> 'draft' AND
    ROW(NEW.channel_id, NEW.text, NEW.media_url, NEW.scheduled_at) IS DISTINCT FROM
    ROW(OLD.channel_id, OLD.text, OLD.media_url, OLD.scheduled_at) THEN
    RAISE EXCEPTION 'Scheduled social post details are fixed.' USING ERRCODE = '23514';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'draft' AND NEW.status IN ('scheduled', 'cancelled'))
      OR (OLD.status = 'scheduled' AND NEW.status IN ('processing', 'cancelled'))
      OR (OLD.status = 'processing' AND NEW.status IN ('submitted', 'failed', 'needs_review'))
      OR (OLD.status = 'submitted' AND NEW.status IN ('published', 'failed'))
    ) THEN
      RAISE EXCEPTION 'Invalid social post status transition.' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'draft' AND NEW.status = 'scheduled' THEN
      IF NEW.approved_by IS NULL OR NEW.scheduled_at IS NULL OR NEW.scheduled_at <= clock_timestamp()
        OR ROW(NEW.channel_id, NEW.text, NEW.media_url) IS DISTINCT FROM
          ROW(OLD.channel_id, OLD.text, OLD.media_url) THEN
        RAISE EXCEPTION 'Scheduling requires reviewed content and a future publication time.' USING ERRCODE = '23514';
      END IF;
      NEW.approved_at := clock_timestamp();
    END IF;
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_social_publication_update() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER guard_social_publication_update
  BEFORE INSERT OR UPDATE ON public.social_publication_posts
  FOR EACH ROW EXECUTE FUNCTION public.guard_social_publication_update();

CREATE OR REPLACE FUNCTION public.count_due_social_publications()
RETURNS integer LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  SELECT count(*)::integer FROM public.social_publication_posts
  WHERE status = 'scheduled' AND scheduled_at <= clock_timestamp();
$$;

CREATE OR REPLACE FUNCTION public.claim_social_publications(p_limit integer)
RETURNS TABLE(id uuid, claim_token uuid, channel_id text, text text, media_url text)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' SET lock_timeout = '3s' AS $$
DECLARE
  claim_time timestamptz := clock_timestamp();
  batch_size integer := greatest(0, least(coalesce(p_limit, 0), 20));
BEGIN
  -- Buffer has no write idempotency key. A stopped worker may have reached
  -- Buffer before losing the response, so its expired claim needs review.
  WITH expired AS (
    SELECT post.id FROM public.social_publication_posts AS post
    WHERE post.status = 'processing' AND post.claim_expires_at <= claim_time
    ORDER BY post.claim_expires_at, post.id LIMIT 100 FOR UPDATE SKIP LOCKED
  )
  UPDATE public.social_publication_posts AS post SET
    status = 'needs_review', error_code = 'claim_expired', claim_token = NULL, claim_expires_at = NULL
  FROM expired WHERE post.id = expired.id;

  RETURN QUERY
  WITH due AS (
    SELECT post.id FROM public.social_publication_posts AS post
    WHERE post.status = 'scheduled' AND post.scheduled_at <= claim_time
    ORDER BY post.scheduled_at, post.id LIMIT batch_size FOR UPDATE SKIP LOCKED
  )
  UPDATE public.social_publication_posts AS post SET
    status = 'processing', claim_token = gen_random_uuid(),
    claim_expires_at = claim_time + interval '10 minutes'
  FROM due WHERE post.id = due.id
  RETURNING post.id, post.claim_token, post.channel_id, post.text, post.media_url;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_social_publication(
  p_id uuid, p_claim_token uuid, p_outcome text, p_remote_post_id text, p_error_code text
) RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  WITH changed AS (
    UPDATE public.social_publication_posts AS post SET
      status = p_outcome, claim_token = NULL, claim_expires_at = NULL,
      remote_post_id = CASE WHEN p_outcome = 'submitted' THEN p_remote_post_id END,
      error_code = CASE WHEN p_outcome <> 'submitted' THEN p_error_code END
    WHERE post.id = p_id AND post.status = 'processing' AND post.claim_token = p_claim_token
      AND (
        (p_outcome = 'submitted' AND p_remote_post_id IS NOT NULL AND p_error_code IS NULL)
        OR (p_outcome IN ('failed', 'needs_review') AND p_remote_post_id IS NULL AND p_error_code IS NOT NULL)
      )
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM changed);
$$;

CREATE OR REPLACE FUNCTION public.get_social_publications_to_sync(p_limit integer)
RETURNS TABLE(id uuid, remote_post_id text)
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' SET lock_timeout = '3s' AS $$
  WITH pending AS (
    SELECT post.id FROM public.social_publication_posts AS post
    WHERE post.status = 'submitted'
      AND (post.last_checked_at IS NULL OR post.last_checked_at <= now() - interval '2 minutes')
    ORDER BY post.last_checked_at NULLS FIRST, post.id
    LIMIT greatest(0, least(coalesce(p_limit, 0), 20)) FOR UPDATE SKIP LOCKED
  )
  UPDATE public.social_publication_posts AS post SET last_checked_at = clock_timestamp()
  FROM pending WHERE post.id = pending.id RETURNING post.id, post.remote_post_id;
$$;

CREATE OR REPLACE FUNCTION public.sync_social_publication(
  p_id uuid, p_remote_post_id text, p_outcome text, p_error_code text
) RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  WITH changed AS (
    UPDATE public.social_publication_posts AS post SET
      status = p_outcome, error_code = p_error_code,
      published_at = CASE WHEN p_outcome = 'published' THEN clock_timestamp() END
    WHERE post.id = p_id AND post.status = 'submitted' AND post.remote_post_id = p_remote_post_id
      AND ((p_outcome = 'published' AND p_error_code IS NULL) OR (p_outcome = 'failed' AND p_error_code IS NOT NULL))
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM changed);
$$;

REVOKE ALL ON FUNCTION public.count_due_social_publications(), public.claim_social_publications(integer),
  public.finish_social_publication(uuid, uuid, text, text, text), public.get_social_publications_to_sync(integer),
  public.sync_social_publication(uuid, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.count_due_social_publications(), public.claim_social_publications(integer),
  public.finish_social_publication(uuid, uuid, text, text, text), public.get_social_publications_to_sync(integer),
  public.sync_social_publication(uuid, text, text, text) TO service_role;
