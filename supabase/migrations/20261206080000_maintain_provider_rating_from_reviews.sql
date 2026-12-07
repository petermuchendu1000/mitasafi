-- =============================================================================
-- service_providers.average_rating and total_reviews are maintained from reviews.
-- =============================================================================
-- WHAT WAS WRONG
--
-- Both columns exist, both are read by the provider cards, the provider
-- profile and search ordering, and nothing in the database ever wrote them. A
-- catalog sweep for functions mentioning average_rating returned zero rows, and
-- the only trigger on reviews was update_reviews_updated_at. A customer could
-- leave a five-star review and the provider's rating would not move: whatever
-- the column held at insert time was what it kept, which for every provider
-- created through the application is NULL and 0.
--
-- This was invisible while the platform had a handful of accounts and no
-- reviews. It is a silent one once reviews exist, because the number shown is
-- plausible rather than absent.
--
-- WHAT THIS DOES
--
-- An AFTER row trigger on reviews recomputes the two columns for the affected
-- provider, on insert, on delete, and on an update that touches the rating, the
-- provider, or the moderation flag. Hidden reviews are excluded: is_hidden is
-- how a review is withdrawn from display, and a withdrawn review must not go on
-- steering the average.
--
-- With no visible reviews a provider gets total_reviews = 0 and
-- average_rating = NULL, matching the column defaults. NULL and 0 mean
-- different things here and the distinction is kept: NULL is "not rated yet",
-- which the UI can say honestly, while 0 would be a rating of zero.
--
-- reviews.rating is the enum review_rating with labels '1' to '5', so the mean
-- goes through ::text::numeric. average_rating is numeric(3,2), hence round(,2).
--
-- The trigger function is SECURITY DEFINER. Writes to reviews are service_role
-- only today (20260329000000 revoked the client roles), but if a review ever
-- becomes writable under RLS, an invoker-rights trigger would silently fail to
-- update service_providers and leave the ratings stale again, which is the
-- exact defect being closed. Trigger functions are outside the definer sweep in
-- 20260336000000, which exempts functions returning trigger.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_reviews_sync_provider_rating()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_provider_ids uuid[];
  v_provider_id uuid;
BEGIN
  -- A DELETE has no NEW, an INSERT has no OLD, and an UPDATE can move a review
  -- from one provider to another, which leaves both of them wrong.
  SELECT array_agg(DISTINCT candidate)
    INTO v_provider_ids
    FROM unnest(ARRAY[
      CASE WHEN TG_OP <> 'DELETE' THEN NEW.provider_id END,
      CASE WHEN TG_OP <> 'INSERT' THEN OLD.provider_id END
    ]) AS candidate
   WHERE candidate IS NOT NULL;

  IF v_provider_ids IS NULL THEN
    RETURN NULL;
  END IF;

  FOREACH v_provider_id IN ARRAY v_provider_ids LOOP
    UPDATE public.service_providers AS provider
       SET total_reviews  = tally.visible_count,
           average_rating = tally.mean_rating
      FROM (
        SELECT count(*)::int AS visible_count,
               round(avg(review.rating::text::numeric), 2) AS mean_rating
          FROM public.reviews AS review
         WHERE review.provider_id = v_provider_id
           AND review.is_hidden IS NOT TRUE
      ) AS tally
     WHERE provider.id = v_provider_id
       -- Only write when something actually moved. service_providers carries a
       -- BEFORE UPDATE trigger that stamps updated_at, so an unconditional
       -- write would age every provider row on any review edit.
       AND (provider.total_reviews  IS DISTINCT FROM tally.visible_count
         OR provider.average_rating IS DISTINCT FROM tally.mean_rating);
  END LOOP;

  RETURN NULL; -- AFTER trigger: the return value is discarded
END
$$;

COMMENT ON FUNCTION public.fn_reviews_sync_provider_rating() IS
  'Keeps service_providers.average_rating and total_reviews in step with the '
  'visible rows in reviews. Hidden reviews do not count. No visible reviews '
  'means total_reviews = 0 and average_rating = NULL, which is "not rated yet".';

DROP TRIGGER IF EXISTS reviews_sync_provider_rating ON public.reviews;
CREATE TRIGGER reviews_sync_provider_rating
AFTER INSERT OR DELETE
    OR UPDATE OF rating, provider_id, is_hidden
ON public.reviews
FOR EACH ROW
EXECUTE FUNCTION public.fn_reviews_sync_provider_rating();

-- =============================================================================
-- Backfill. Every provider, not only the ones with reviews, so a provider whose
-- columns drifted back to a stale value is corrected too.
-- =============================================================================
UPDATE public.service_providers AS provider
   SET total_reviews  = tally.visible_count,
       average_rating = tally.mean_rating
  FROM (
    SELECT candidate.id,
           count(review.id)::int AS visible_count,
           round(avg(review.rating::text::numeric), 2) AS mean_rating
      FROM public.service_providers AS candidate
      LEFT JOIN public.reviews AS review
        ON review.provider_id = candidate.id
       AND review.is_hidden IS NOT TRUE
     GROUP BY candidate.id
  ) AS tally
 WHERE provider.id = tally.id
   AND (provider.total_reviews  IS DISTINCT FROM tally.visible_count
     OR provider.average_rating IS DISTINCT FROM tally.mean_rating);

-- =============================================================================
-- Self-checks. Each is capable of failing.
-- =============================================================================
DO $guard$
DECLARE
  v_trigger_count int;
  v_drifted text;
BEGIN
  SELECT count(*) INTO v_trigger_count
    FROM pg_trigger AS trigger
    JOIN pg_class AS table_ref ON table_ref.oid = trigger.tgrelid
   WHERE table_ref.relname = 'reviews'
     AND trigger.tgname = 'reviews_sync_provider_rating'
     AND NOT trigger.tgisinternal
     -- tgtype bits: 1 ROW, 2 BEFORE, 4 INSERT, 8 DELETE, 16 UPDATE. Row-level,
     -- not BEFORE, and firing on all three write kinds.
     AND (trigger.tgtype &  1) =  1
     AND (trigger.tgtype &  2) =  0
     AND (trigger.tgtype &  4) =  4
     AND (trigger.tgtype &  8) =  8
     AND (trigger.tgtype & 16) = 16;

  IF v_trigger_count <> 1 THEN
    RAISE EXCEPTION 'reviews_sync_provider_rating is not an AFTER row trigger on insert, delete and update (matched %)',
      v_trigger_count;
  END IF;

  -- No provider may disagree with its own visible reviews once the backfill ran.
  SELECT string_agg(provider.id::text, ', ') INTO v_drifted
    FROM public.service_providers AS provider
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS visible_count,
             round(avg(review.rating::text::numeric), 2) AS mean_rating
        FROM public.reviews AS review
       WHERE review.provider_id = provider.id
         AND review.is_hidden IS NOT TRUE
    ) AS tally
   WHERE provider.total_reviews  IS DISTINCT FROM tally.visible_count
      OR provider.average_rating IS DISTINCT FROM tally.mean_rating;

  IF v_drifted IS NOT NULL THEN
    RAISE EXCEPTION 'provider rating still disagrees with reviews for: %', v_drifted;
  END IF;

  RAISE NOTICE 'provider ratings are now maintained from reviews.';
END
$guard$;
