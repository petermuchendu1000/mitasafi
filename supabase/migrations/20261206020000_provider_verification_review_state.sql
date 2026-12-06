-- Review state is private and independent of a provider's marketplace visibility.
CREATE TABLE IF NOT EXISTS public.provider_verification_reviews (
  provider_id uuid PRIMARY KEY REFERENCES public.service_providers(id) ON DELETE CASCADE,
  booking_id uuid REFERENCES public.bookings(id) ON DELETE SET NULL,
  status text NOT NULL CHECK (status IN ('pending', 'rejected', 'approved')),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.provider_verification_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_verification_reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.provider_verification_reviews TO authenticated;
GRANT SELECT ON public.provider_verification_reviews TO service_role;

DROP POLICY IF EXISTS read_own_provider_verification_review ON public.provider_verification_reviews;
CREATE POLICY read_own_provider_verification_review
  ON public.provider_verification_reviews FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.service_providers
    WHERE id = provider_id AND user_id = (SELECT auth.uid())
  ));

CREATE INDEX IF NOT EXISTS provider_verification_reviews_queue
  ON public.provider_verification_reviews (status, submitted_at);
CREATE INDEX IF NOT EXISTS provider_verification_reviews_booking
  ON public.provider_verification_reviews (booking_id) WHERE booking_id IS NOT NULL;

INSERT INTO public.provider_verification_reviews (provider_id, status, submitted_at)
SELECT p.id, CASE p.account_status WHEN 'rejected' THEN 'rejected' ELSE 'pending' END,
       COALESCE(p.updated_at, p.created_at, now())
FROM public.service_providers AS p
WHERE p.account_status = 'rejected' OR (
  p.account_status = 'pending_verification' AND EXISTS (
    SELECT 1 FROM public.provider_documents WHERE provider_id = p.id AND status = 'pending'
  )
)
ON CONFLICT (provider_id) DO NOTHING;

-- A legacy placeholder with no submitted files can restart verification.
UPDATE public.service_providers AS provider SET account_status = 'pending'
WHERE provider.account_status = 'pending_verification' AND provider.is_verified IS NOT TRUE
  AND NOT EXISTS (
    SELECT 1 FROM public.provider_verification_reviews WHERE provider_id = provider.id
  );

ALTER TABLE public.provider_documents DROP CONSTRAINT IF EXISTS provider_documents_status_check;
ALTER TABLE public.provider_documents
  ADD CONSTRAINT provider_documents_status_check
  CHECK (status IN ('draft', 'pending', 'approved', 'rejected'));
ALTER TABLE public.provider_documents ALTER COLUMN status SET DEFAULT 'draft';
REVOKE INSERT, UPDATE, DELETE ON public.provider_documents FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS provider_docs_insert_own ON public.provider_documents;
DROP POLICY IF EXISTS provider_docs_update_own ON public.provider_documents;
DROP POLICY IF EXISTS provider_docs_delete_own ON public.provider_documents;

CREATE OR REPLACE FUNCTION public.submit_provider_verification(
  p_provider_id uuid,
  p_user_id uuid,
  p_document_ids uuid[],
  p_booking_id uuid DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_provider public.service_providers%ROWTYPE;
  v_required text[];
  v_document_types text[];
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO v_provider
  FROM public.service_providers
  WHERE id = p_provider_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_provider.business_type IS NULL
    OR NOT COALESCE(v_provider.account_status IN ('active', 'pending', 'pending_verification', 'rejected'), false)
  THEN
    RAISE EXCEPTION 'Provider verification is unavailable.';
  END IF;

  IF v_provider.is_verified IS TRUE OR EXISTS (
    SELECT 1 FROM public.provider_verification_reviews
    WHERE provider_id = p_provider_id AND status = 'pending'
  ) THEN
    RETURN false;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM auth.users AS account
    WHERE id = p_user_id AND to_jsonb(account) ->> 'phone_confirmed_at' IS NOT NULL
      AND to_jsonb(account) ->> 'phone' ~ '^\+?(254|0)[17][0-9]{8}$'
  ) AND NOT EXISTS (
    SELECT 1 FROM public.phone_verifications
    WHERE user_id = p_user_id AND status = 'verified' AND verified_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Verify your phone before submitting documents.';
  END IF;

  IF p_booking_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.bookings WHERE id = p_booking_id AND provider_id = p_provider_id
  ) THEN
    RAISE EXCEPTION 'This booking is no longer assigned to your account.';
  END IF;

  v_required := CASE v_provider.business_type
    WHEN 'individual' THEN ARRAY['national_id', 'selfie_with_id']
    WHEN 'company' THEN ARRAY['business_registration', 'kra_certificate']
  END;
  SELECT array_agg(document_type) INTO v_document_types
  FROM public.provider_documents
  WHERE id = ANY(p_document_ids) AND provider_id = p_provider_id AND status = 'draft'
    AND split_part(document_url, '/', 1) = p_user_id::text;

  IF v_required IS NULL OR v_document_types IS NULL
    OR NOT (v_required <@ v_document_types AND v_document_types <@ (v_required || ARRAY['professional_license']))
    OR cardinality(p_document_ids) <> cardinality(v_document_types)
    OR cardinality(v_document_types) <> (SELECT count(DISTINCT type) FROM unnest(v_document_types) AS type)
  THEN
    RAISE EXCEPTION 'Upload the required documents before submitting.';
  END IF;

  UPDATE public.provider_documents SET status = 'draft', updated_at = v_now
  WHERE provider_id = p_provider_id AND status = 'pending';
  UPDATE public.provider_documents SET status = 'pending', updated_at = v_now
  WHERE provider_id = p_provider_id AND id = ANY(p_document_ids);

  INSERT INTO public.provider_verification_reviews (provider_id, booking_id, status, submitted_at, updated_at)
  VALUES (p_provider_id, p_booking_id, 'pending', v_now, v_now)
  ON CONFLICT (provider_id) DO UPDATE SET
    booking_id = COALESCE(EXCLUDED.booking_id, provider_verification_reviews.booking_id),
    status = EXCLUDED.status, submitted_at = EXCLUDED.submitted_at, updated_at = EXCLUDED.updated_at;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_provider_verification(
  p_provider_id uuid,
  p_reviewer_id uuid,
  p_submitted_at timestamptz,
  p_reasons jsonb DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_provider public.service_providers%ROWTYPE;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_reviewer_id AND role = 'admin' AND is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;

  SELECT * INTO v_provider FROM public.service_providers WHERE id = p_provider_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.provider_verification_reviews
    WHERE provider_id = p_provider_id AND status = 'pending' AND submitted_at = p_submitted_at
  ) THEN
    RETURN false;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.provider_documents WHERE provider_id = p_provider_id AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'No documents are available for this review.';
  END IF;

  IF p_reasons IS NOT NULL THEN
    IF jsonb_typeof(p_reasons) <> 'object' OR p_reasons = '{}'::jsonb THEN
      RAISE EXCEPTION 'Provide a reason for the requested corrections.';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_each_text(p_reasons) AS reason(key, value)
      WHERE NULLIF(btrim(value), '') IS NULL OR length(value) > 1000
        OR (key <> 'general' AND NOT EXISTS (
          SELECT 1 FROM public.provider_documents
          WHERE provider_id = p_provider_id AND status = 'pending' AND id::text = key
        ))
    ) THEN
      RAISE EXCEPTION 'Choose documents from the current review and provide a reason.';
    END IF;

    UPDATE public.provider_documents SET
      status = 'rejected',
      rejection_reason = COALESCE(p_reasons ->> id::text, p_reasons ->> 'general',
                                  'Include this document with your updated submission.'),
      reviewed_at = v_now, reviewed_by = p_reviewer_id, updated_at = v_now
    WHERE provider_id = p_provider_id AND status = 'pending';

    UPDATE public.provider_verification_reviews SET status = 'rejected', updated_at = v_now
    WHERE provider_id = p_provider_id;
  ELSE
    UPDATE public.provider_documents SET
      status = 'approved', reviewed_at = v_now, reviewed_by = p_reviewer_id, updated_at = v_now
    WHERE provider_id = p_provider_id AND status = 'pending';

    UPDATE public.service_providers SET
      is_verified = true,
      is_active = CASE WHEN account_status IN ('pending', 'pending_verification', 'rejected') THEN true ELSE is_active END,
      account_status = CASE WHEN account_status IN ('pending', 'pending_verification', 'rejected') THEN 'active' ELSE account_status END,
      updated_at = v_now
    WHERE id = p_provider_id;

    UPDATE public.profiles SET verification_level = 'full', updated_at = v_now
    WHERE id = v_provider.user_id;

    UPDATE public.provider_verification_reviews SET status = 'approved', updated_at = v_now
    WHERE provider_id = p_provider_id;
  END IF;

  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.submit_provider_verification(uuid, uuid, uuid[], uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.review_provider_verification(uuid, uuid, timestamptz, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_provider_verification(uuid, uuid, uuid[], uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.review_provider_verification(uuid, uuid, timestamptz, jsonb) TO service_role;
