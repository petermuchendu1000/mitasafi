-- Recover approved submissions captured before the private review table existed.
WITH approved_history AS (
  SELECT document.provider_id,
    COALESCE(max(document.created_at), max(document.reviewed_at), max(document.updated_at), now()) AS submitted_at,
    GREATEST(max(document.reviewed_at), max(document.updated_at)) AS last_review_change
  FROM public.provider_documents AS document
  JOIN public.service_providers AS provider ON provider.id = document.provider_id
  WHERE document.status = 'approved'
    AND provider.is_verified IS TRUE
    AND NOT EXISTS (
      SELECT 1 FROM public.provider_verification_reviews AS review
      WHERE review.provider_id = document.provider_id
    )
  GROUP BY document.provider_id
)
INSERT INTO public.provider_verification_reviews (provider_id, status, submitted_at, updated_at)
SELECT provider_id, 'approved', submitted_at, GREATEST(submitted_at, last_review_change)
FROM approved_history
ON CONFLICT (provider_id) DO NOTHING;
