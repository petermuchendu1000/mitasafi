-- Supersede the duplicate provider-rating trigger.
--
-- 20261206080000 (this branch) added reviews_sync_provider_rating to maintain
-- service_providers.average_rating and total_reviews, because nothing maintained them.
-- Codex's 20261206050000 adds refresh_service_review_rating, which does the same job as
-- part of the review moderation feature. Applying both leaves two aggregate maintainers on
-- public.reviews.
--
-- Triggers for the same event fire in alphabetical order, so reviews_sync_provider_rating
-- ran last and overwrote refresh_service_review_rating's result on every write. The two
-- differ on one case: mine counted a review with is_hidden IS NULL as visible
-- (is_hidden IS NOT TRUE); Codex's excludes it (is_hidden IS FALSE). Every list query in
-- the application filters .eq("is_hidden", false), which excludes NULL, so Codex's
-- definition is the one that agrees with what the site displays and mine is the one that
-- would publish a count no page could reproduce. is_hidden is nullable with no check
-- constraint, so that divergence is reachable.
--
-- Codex's trigger is kept. This one is removed. Nothing is lost: mine additionally fired on
-- UPDATE OF provider_id, and no application path writes reviews.provider_id after insert.
DROP TRIGGER IF EXISTS reviews_sync_provider_rating ON public.reviews;
DROP FUNCTION IF EXISTS public.fn_reviews_sync_provider_rating() CASCADE;

-- Reconcile the stored aggregates to the surviving trigger's own definition, so the first
-- write after this migration cannot appear to change a number that was already correct.
UPDATE public.service_providers sp SET (average_rating, total_reviews) = (
  SELECT round(avg(r.rating::text::numeric), 2), count(*)::integer
  FROM public.reviews r
  WHERE r.provider_id = sp.id AND r.is_hidden IS FALSE);
