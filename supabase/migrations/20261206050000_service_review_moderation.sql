-- Reports are private moderation records; reviews remain the public content.
CREATE TABLE IF NOT EXISTS public.review_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id uuid NOT NULL REFERENCES public.reviews(id) ON DELETE CASCADE,
  reporter_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (reason ~ '[^[:space:]]'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'kept', 'hidden', 'warned', 'restored')),
  reported_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  decision_reason text,
  warning_target text CHECK (warning_target IN ('reviewer', 'provider')),
  reviewed_evidence jsonb,
  restored_at timestamptz,
  restored_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  restore_reason text,
  CONSTRAINT review_reports_decision_state CHECK (
    (status = 'pending' AND decided_at IS NULL AND decided_by IS NULL AND decision_reason IS NULL)
    OR (status <> 'pending' AND decided_at IS NOT NULL)
  ),
  CONSTRAINT review_reports_warning_state CHECK (
    (status = 'warned' AND warning_target IS NOT NULL) OR (status <> 'warned' AND warning_target IS NULL)
  ),
  CONSTRAINT review_reports_restore_state CHECK (
    (status = 'restored' AND restored_at IS NOT NULL AND COALESCE(restore_reason ~ '[^[:space:]]', false))
    OR (status <> 'restored' AND restored_at IS NULL AND restored_by IS NULL AND restore_reason IS NULL)
  )
);

-- The first submission stays on the case. Other reporters share that case but
-- keep their own private reason and submission time.
CREATE TABLE IF NOT EXISTS public.review_report_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES public.review_reports(id) ON DELETE CASCADE,
  reporter_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (reason ~ '[^[:space:]]'),
  reported_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (report_id, reporter_id)
);

ALTER TABLE public.review_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_report_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.review_reports, public.review_report_submissions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.review_reports TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.review_report_submissions TO service_role;

CREATE UNIQUE INDEX IF NOT EXISTS review_reports_one_pending_per_review
  ON public.review_reports (review_id) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS review_reports_one_hidden_per_review
  ON public.review_reports (review_id) WHERE status = 'hidden';
CREATE INDEX IF NOT EXISTS review_reports_queue
  ON public.review_reports (status, reported_at, id);
CREATE INDEX IF NOT EXISTS review_reports_review_history ON public.review_reports (review_id);
CREATE INDEX IF NOT EXISTS review_reports_reporter ON public.review_reports (reporter_id)
  WHERE reporter_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS review_reports_decider ON public.review_reports (decided_by)
  WHERE decided_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS review_reports_restorer ON public.review_reports (restored_by)
  WHERE restored_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS review_report_submissions_reporter ON public.review_report_submissions (reporter_id)
  WHERE reporter_id IS NOT NULL;

DO $migration$
BEGIN
  -- Stop older writers between copying the reasons and clearing the public column.
  LOCK TABLE public.reviews IN SHARE ROW EXCLUSIVE MODE;

  INSERT INTO public.review_reports (review_id, reason, status, reported_at, decided_at)
  SELECT review.id,
    COALESCE(NULLIF(regexp_replace(review.flag_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g'), ''), 'Reason unavailable'),
    CASE
      WHEN review.is_hidden IS NOT FALSE THEN 'hidden'
      WHEN review.is_flagged IS TRUE THEN 'pending'
      ELSE 'kept'
    END,
    COALESCE(review.updated_at, review.created_at, now()),
    CASE WHEN review.is_hidden IS NOT FALSE OR review.is_flagged IS NOT TRUE
      THEN COALESCE(review.updated_at, review.created_at, now())
    END
  FROM public.reviews AS review
  WHERE (review.is_flagged IS TRUE OR review.flag_reason IS NOT NULL)
    AND NOT EXISTS (
      SELECT 1 FROM public.review_reports AS report WHERE report.review_id = review.id
    );

  UPDATE public.reviews SET flag_reason = NULL, is_flagged = false
  WHERE flag_reason IS NOT NULL OR is_flagged IS TRUE;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.reviews'::regclass AND conname = 'reviews_flag_reason_is_private'
  ) THEN
    ALTER TABLE public.reviews ADD CONSTRAINT reviews_flag_reason_is_private CHECK (flag_reason IS NULL);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.reviews'::regclass AND conname = 'reviews_flag_status_is_private'
  ) THEN
    ALTER TABLE public.reviews ADD CONSTRAINT reviews_flag_status_is_private CHECK (is_flagged IS NOT TRUE);
  END IF;
END
$migration$;

COMMENT ON COLUMN public.reviews.is_flagged IS 'Deprecated. Moderation report status is private.';
COMMENT ON COLUMN public.reviews.flag_reason IS 'Deprecated. Report reasons are stored in private review_reports.';

CREATE OR REPLACE FUNCTION public.report_service_review(
  p_review_id uuid,
  p_reporter_id uuid,
  p_reason text
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  report_reason text := NULLIF(regexp_replace(p_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  reported_provider_id uuid;
  pending_report_id uuid;
  first_reporter_id uuid;
BEGIN
  IF report_reason IS NULL THEN
    RAISE EXCEPTION 'Please provide a reason for reporting.';
  END IF;
  IF length(report_reason) > 500 THEN
    RAISE EXCEPTION 'Reason must be 500 characters or fewer.';
  END IF;

  -- Synchronize with the profile scrub so a report cannot relink an erased account.
  PERFORM 1 FROM public.profiles
  WHERE id = p_reporter_id AND (
    metadata->>'erased_at' IS NULL
    OR email IS DISTINCT FROM ('erased-' || replace(id::text, '-', '') || '@erased.invalid')
  )
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'You must be signed in to report a review.';
  END IF;

  SELECT provider_id INTO reported_provider_id
  FROM public.reviews WHERE id = p_review_id AND is_hidden IS FALSE FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This review is no longer available to report.';
  END IF;
  PERFORM 1 FROM public.service_providers
  WHERE id = reported_provider_id AND account_status = 'active'
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This review is no longer available to report.';
  END IF;

  -- Reopening is allowed for a new concern, not a retransmission of a reason
  -- copied from this reporter's history. The review lock serializes both cases.
  IF EXISTS (
    SELECT 1 FROM public.review_reports
    WHERE review_id = p_review_id AND reporter_id = p_reporter_id AND reason = report_reason
  ) OR EXISTS (
    SELECT 1 FROM public.review_report_submissions AS submission
    JOIN public.review_reports AS report ON report.id = submission.report_id
    WHERE report.review_id = p_review_id
      AND submission.reporter_id = p_reporter_id AND submission.reason = report_reason
  ) THEN
    RETURN false;
  END IF;

  SELECT id, reporter_id INTO pending_report_id, first_reporter_id
  FROM public.review_reports WHERE review_id = p_review_id AND status = 'pending' FOR UPDATE;
  IF FOUND THEN
    IF first_reporter_id = p_reporter_id THEN
      RETURN false;
    END IF;

    INSERT INTO public.review_report_submissions (report_id, reporter_id, reason)
    VALUES (pending_report_id, p_reporter_id, report_reason)
    ON CONFLICT (report_id, reporter_id) DO NOTHING;
    RETURN FOUND;
  END IF;

  INSERT INTO public.review_reports (review_id, reporter_id, reason)
  VALUES (p_review_id, p_reporter_id, report_reason)
  ON CONFLICT (review_id) WHERE status = 'pending' DO NOTHING;
  RETURN FOUND;
END
$$;

CREATE OR REPLACE FUNCTION public.decide_service_review_report(
  p_report_id uuid,
  p_admin_id uuid,
  p_action text,
  p_reason text DEFAULT NULL,
  p_warning_target text DEFAULT NULL,
  p_expected_review_updated_at timestamptz DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  target_review_id uuid;
  target_review public.reviews%ROWTYPE;
  decision_note text := NULLIF(regexp_replace(p_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  source_status text := CASE WHEN p_action = 'restored' THEN 'hidden' ELSE 'pending' END;
  warning_user_id uuid;
  warning_account_available boolean := false;
BEGIN
  PERFORM 1 FROM public.user_roles
  WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;

  IF p_action IS NULL OR p_action NOT IN ('kept', 'hidden', 'warned', 'restored') THEN
    RAISE EXCEPTION 'Choose a review moderation decision.';
  END IF;
  IF p_action = 'warned' THEN
    IF p_warning_target IS NULL OR p_warning_target NOT IN ('reviewer', 'provider') THEN
      RAISE EXCEPTION 'Choose who should receive the warning.';
    END IF;
  ELSIF p_warning_target IS NOT NULL THEN
    RAISE EXCEPTION 'Choose a warning recipient only when issuing a warning.';
  END IF;
  IF length(decision_note) > 500 THEN
    RAISE EXCEPTION 'Decision reason must be 500 characters or fewer.';
  END IF;

  SELECT review_id INTO target_review_id FROM public.review_reports
  WHERE id = p_report_id AND status = source_status;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF p_action = 'warned' THEN
    SELECT CASE WHEN p_warning_target = 'reviewer' THEN review.reviewer_id ELSE provider.user_id END
    INTO warning_user_id
    FROM public.reviews AS review
    JOIN public.service_providers AS provider ON provider.id = review.provider_id
    WHERE review.id = target_review_id;

    -- Take the recipient lock before the review/report locks, as reporting does.
    -- An account erasure also takes the profile lock before editing reports.
    PERFORM 1 FROM public.profiles
    WHERE id = warning_user_id AND (
      metadata->>'erased_at' IS NULL
      OR email IS DISTINCT FROM ('erased-' || replace(id::text, '-', '') || '@erased.invalid')
    )
    FOR SHARE;
    warning_account_available := FOUND;
  END IF;

  SELECT * INTO target_review FROM public.reviews WHERE id = target_review_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF p_expected_review_updated_at IS NOT NULL
    AND target_review.updated_at IS DISTINCT FROM p_expected_review_updated_at THEN
    RETURN false;
  END IF;

  PERFORM 1 FROM public.review_reports WHERE id = p_report_id AND status = source_status FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF p_action = 'restored' THEN
    IF target_review.is_hidden IS NOT TRUE THEN
      RETURN false;
    END IF;
    IF decision_note IS NULL THEN
      RAISE EXCEPTION 'Provide a reason for restoring this review.';
    END IF;

    UPDATE public.review_reports SET
      status = 'restored', restored_at = now(), restored_by = p_admin_id, restore_reason = decision_note
    WHERE id = p_report_id;

    UPDATE public.reviews SET is_hidden = false WHERE id = target_review_id;
    RETURN true;
  END IF;

  IF p_action = 'hidden' AND decision_note IS NULL THEN
    RAISE EXCEPTION 'Provide a reason for hiding this review.';
  END IF;
  IF p_action = 'warned' THEN
    IF decision_note IS NULL THEN
      RAISE EXCEPTION 'Provide a reason for warning this account.';
    END IF;
    IF p_warning_target = 'provider' AND NOT COALESCE(target_review.provider_response ~ '[^[:space:]]', false) THEN
      RAISE EXCEPTION 'This review has no provider response to warn about.';
    END IF;
    IF NOT warning_account_available
      OR (p_warning_target = 'reviewer' AND target_review.reviewer_id IS DISTINCT FROM warning_user_id)
      OR (p_warning_target = 'provider' AND NOT EXISTS (
        SELECT 1 FROM public.service_providers
        WHERE id = target_review.provider_id AND user_id = warning_user_id
      )) THEN
      RAISE EXCEPTION 'This warning recipient is no longer available.';
    END IF;
  END IF;

  UPDATE public.review_reports SET
    status = p_action,
    decided_at = now(),
    decided_by = p_admin_id,
    decision_reason = decision_note,
    warning_target = p_warning_target,
    reviewed_evidence = jsonb_build_object(
      'rating', target_review.rating,
      'title', target_review.title,
      'review_text', target_review.review_text,
      'review_photos', target_review.review_photos,
      'provider_response', target_review.provider_response
    )
  WHERE id = p_report_id;

  IF p_action = 'hidden' THEN
    UPDATE public.reviews SET is_hidden = true WHERE id = target_review_id;
  ELSIF p_action = 'warned' THEN
    INSERT INTO public.notifications (
      user_id, user_role, type, title, message, booking_id, provider_id, review_id, action_url, in_app, email, sms
    ) VALUES (
      warning_user_id, CASE WHEN p_warning_target = 'reviewer' THEN 'customer' ELSE 'provider' END,
      'system', 'Review moderation warning', decision_note,
      target_review.booking_id, target_review.provider_id, target_review.id,
      CASE WHEN p_warning_target = 'reviewer' THEN '/dashboard/bookings/' || target_review.booking_id::text
           ELSE '/dashboard/provider/reviews' END,
      true, false, false
    );
  END IF;

  RETURN true;
END
$$;

-- Serialize the aggregate with a lock that stays compatible with review FK checks.
CREATE OR REPLACE FUNCTION public.refresh_service_review_rating()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  target_provider_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.provider_id ELSE NEW.provider_id END;
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.rating IS NOT DISTINCT FROM NEW.rating
    AND OLD.is_hidden IS NOT DISTINCT FROM NEW.is_hidden THEN
    RETURN NULL;
  END IF;

  PERFORM 1 FROM public.service_providers WHERE id = target_provider_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NULL; -- Provider deletion cascades to its reviews.
  END IF;

  UPDATE public.service_providers SET (average_rating, total_reviews) = (
    SELECT round(avg(review.rating::text::numeric), 2), count(*)::integer
    FROM public.reviews AS review
    WHERE review.provider_id = target_provider_id AND review.is_hidden IS FALSE
  )
  WHERE id = target_provider_id;

  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS refresh_service_review_rating ON public.reviews;
CREATE TRIGGER refresh_service_review_rating
  AFTER INSERT OR DELETE OR UPDATE OF rating, is_hidden ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.refresh_service_review_rating();

DO $migration$
BEGIN
  -- Install the ongoing trigger before reconciling existing rows, and wait
  -- for concurrent review writes before taking the initial aggregate snapshot.
  LOCK TABLE public.reviews IN SHARE ROW EXCLUSIVE MODE;

  WITH review_totals AS (
    SELECT provider_id,
      count(*) FILTER (WHERE is_hidden IS FALSE)::integer AS total_reviews,
      round(avg(rating::text::numeric) FILTER (WHERE is_hidden IS FALSE), 2) AS average_rating
    FROM public.reviews
    GROUP BY provider_id
  )
  UPDATE public.service_providers AS provider SET
    average_rating = totals.average_rating, total_reviews = totals.total_reviews
  FROM review_totals AS totals
  WHERE provider.id = totals.provider_id
    AND (provider.average_rating, provider.total_reviews)
      IS DISTINCT FROM (totals.average_rating, totals.total_reviews);
END
$migration$;

-- Account erasure tombstones the profile in place, so the FK alone is insufficient.
CREATE OR REPLACE FUNCTION public.detach_erased_review_report_actors()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    UPDATE public.review_reports SET reporter_id = NULL WHERE reporter_id = NEW.id;
    UPDATE public.review_reports SET decided_by = NULL WHERE decided_by = NEW.id;
    UPDATE public.review_reports SET restored_by = NULL WHERE restored_by = NEW.id;
    UPDATE public.review_report_submissions SET reporter_id = NULL WHERE reporter_id = NEW.id;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS detach_erased_review_report_actors ON public.profiles;
CREATE TRIGGER detach_erased_review_report_actors
  AFTER UPDATE OF metadata ON public.profiles
  FOR EACH ROW WHEN (
    OLD.metadata->>'erased_at' IS NULL AND NEW.metadata->>'erased_at' IS NOT NULL
    AND NEW.email = 'erased-' || replace(NEW.id::text, '-', '') || '@erased.invalid'
  ) EXECUTE FUNCTION public.detach_erased_review_report_actors();

REVOKE ALL ON FUNCTION public.report_service_review(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.decide_service_review_report(uuid, uuid, text, text, text, timestamptz)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refresh_service_review_rating(), public.detach_erased_review_report_actors()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_service_review(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.decide_service_review_report(uuid, uuid, text, text, text, timestamptz) TO service_role;
