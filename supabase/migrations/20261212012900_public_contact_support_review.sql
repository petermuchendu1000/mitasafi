ALTER TABLE public.public_contact_submissions
  ADD COLUMN IF NOT EXISTS review_outcome text,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.public_contact_submissions'::regclass
      AND conname = 'public_contact_submissions_reviewed_by_fkey'
  ) THEN
    ALTER TABLE public.public_contact_submissions
      ADD CONSTRAINT public_contact_submissions_reviewed_by_fkey
      FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;
  END IF;

  ALTER TABLE public.public_contact_submissions
    DROP CONSTRAINT IF EXISTS public_contact_support_review_complete;
  ALTER TABLE public.public_contact_submissions
    ADD CONSTRAINT public_contact_support_review_complete CHECK (
      (review_outcome IS NULL AND reviewed_at IS NULL AND reviewed_by IS NULL)
      OR (status = 'failed' AND review_outcome IS NOT NULL
        AND review_outcome IN ('follow_up', 'handled')
        AND reviewed_at IS NOT NULL AND isfinite(reviewed_at)
        AND reviewed_at >= accepted_at)
    );
END;
$constraint$;

CREATE INDEX IF NOT EXISTS public_contact_support_review_idx
  ON public.public_contact_submissions
    ((coalesce(review_outcome, 'needs_review')), accepted_at, submission_id)
  WHERE status = 'failed';

CREATE INDEX IF NOT EXISTS public_contact_submissions_reviewed_by_idx
  ON public.public_contact_submissions (reviewed_by) WHERE reviewed_by IS NOT NULL;

CREATE OR REPLACE FUNCTION public.list_public_contact_support_review(
  p_admin_id uuid, p_state text, p_limit integer DEFAULT 21,
  p_after_at timestamptz DEFAULT NULL, p_after_id uuid DEFAULT NULL
)
RETURNS TABLE (
  submission_id uuid, topic text, accepted_at timestamptz,
  attempt_count integer, review_outcome text, reviewed_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $list$
BEGIN
  IF NOT public.admin_audit_live_profile(p_admin_id) OR NOT EXISTS (
    SELECT 1 FROM public.user_roles role
    WHERE role.user_id = p_admin_id AND role.role = 'admin' AND role.is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  IF p_state IS NULL OR p_state NOT IN ('needs_review', 'follow_up', 'handled')
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 21
    OR (p_after_at IS NULL) <> (p_after_id IS NULL)
    OR (p_after_at IS NOT NULL AND NOT isfinite(p_after_at))
  THEN
    RAISE EXCEPTION 'Invalid contact queue filters.' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT contact.submission_id, contact.topic, contact.accepted_at,
    contact.attempt_count, contact.review_outcome, contact.reviewed_at
  FROM public.public_contact_submissions contact
  WHERE contact.status = 'failed'
    AND contact.accepted_at > statement_timestamp() - interval '7 days'
    AND coalesce(contact.review_outcome, 'needs_review') = p_state
    AND (p_after_at IS NULL OR (contact.accepted_at, contact.submission_id) > (p_after_at, p_after_id))
  ORDER BY contact.accepted_at, contact.submission_id
  LIMIT p_limit;
END;
$list$;

CREATE OR REPLACE FUNCTION public.get_public_contact_support_review(
  p_admin_id uuid, p_submission_id uuid
)
RETURNS TABLE (
  submission_id uuid, topic text, status text, accepted_at timestamptz,
  available_at timestamptz, sent_at timestamptz, attempt_count integer,
  review_outcome text, reviewed_at timestamptz, reviewed_by uuid,
  name text, email text, message text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $detail$
BEGIN
  IF NOT public.admin_audit_live_profile(p_admin_id) OR NOT EXISTS (
    SELECT 1 FROM public.user_roles role
    WHERE role.user_id = p_admin_id AND role.role = 'admin' AND role.is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT contact.submission_id, contact.topic, contact.status, contact.accepted_at,
    contact.available_at, contact.sent_at, contact.attempt_count,
    contact.review_outcome, contact.reviewed_at, contact.reviewed_by,
    CASE WHEN contact.status = 'failed' THEN contact.name END,
    CASE WHEN contact.status = 'failed' THEN contact.email END,
    CASE WHEN contact.status = 'failed' THEN contact.message END
  FROM public.public_contact_submissions contact
  WHERE contact.submission_id = p_submission_id
    AND contact.accepted_at > statement_timestamp() - interval '7 days';
END;
$detail$;

CREATE OR REPLACE FUNCTION public.record_public_contact_support_review(
  p_admin_id uuid, p_submission_id uuid, p_expected_state text, p_outcome text
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
SET lock_timeout = '3s'
AS $review$
DECLARE
  v_contact public.public_contact_submissions%ROWTYPE;
  v_now timestamptz;
BEGIN
  PERFORM 1 FROM public.user_roles role
  WHERE role.user_id = p_admin_id AND role.role = 'admin' AND role.is_active IS TRUE
  FOR SHARE;
  IF NOT FOUND OR NOT public.admin_audit_live_profile(p_admin_id) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  IF p_expected_state IS NULL OR p_expected_state NOT IN ('needs_review', 'follow_up', 'handled')
    OR p_outcome IS NULL OR p_outcome NOT IN ('follow_up', 'handled')
  THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  SELECT contact.* INTO v_contact
  FROM public.public_contact_submissions contact
  WHERE contact.submission_id = p_submission_id AND contact.status = 'failed'
  FOR UPDATE;
  v_now := clock_timestamp();
  IF NOT FOUND OR v_contact.accepted_at <= v_now - interval '7 days' THEN
    RETURN jsonb_build_object('status', 'unavailable');
  END IF;

  IF v_contact.review_outcome IS NOT DISTINCT FROM p_outcome THEN
    RETURN jsonb_build_object('status', 'unchanged');
  END IF;
  IF coalesce(v_contact.review_outcome, 'needs_review') <> p_expected_state
    OR v_contact.review_outcome = 'handled'
  THEN
    RETURN jsonb_build_object('status', 'changed');
  END IF;

  UPDATE public.public_contact_submissions
    SET review_outcome = p_outcome, reviewed_at = v_now, reviewed_by = p_admin_id
    WHERE submission_id = p_submission_id;

  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id, details, created_at)
  VALUES (p_admin_id, 'admin', 'public_contact_review_recorded', 'public_contact_submission',
    p_submission_id, jsonb_build_object('previous_outcome', v_contact.review_outcome, 'outcome', p_outcome), v_now);

  RETURN jsonb_build_object('status', 'saved');
END;
$review$;

REVOKE ALL ON FUNCTION public.list_public_contact_support_review(uuid, text, integer, timestamptz, uuid),
  public.get_public_contact_support_review(uuid, uuid),
  public.record_public_contact_support_review(uuid, uuid, text, text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_public_contact_support_review(uuid, text, integer, timestamptz, uuid),
  public.get_public_contact_support_review(uuid, uuid),
  public.record_public_contact_support_review(uuid, uuid, text, text)
TO service_role;

NOTIFY pgrst, 'reload schema';
