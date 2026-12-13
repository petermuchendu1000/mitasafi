DO $suite$
DECLARE
  creator uuid := gen_random_uuid();
  draft_post uuid;
  deliverable_post uuid;
  uncertain_post uuid;
  cancelled_post uuid;
  publish_time timestamptz;
  delivery_token uuid;
  uncertain_token uuid;
  pass integer := 0;
BEGIN
  IF has_table_privilege('anon', 'public.social_publication_posts', 'SELECT')
    OR has_table_privilege('authenticated', 'public.social_publication_posts', 'UPDATE')
    OR has_function_privilege('authenticated', 'public.claim_social_publications(integer)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.finish_social_publication(uuid,uuid,text,text,text)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.claim_social_publications(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL private social queue permissions';
  END IF;
  pass := pass + 1;

  INSERT INTO auth.users (id, email) VALUES (creator, 'social-operator@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES (creator, 'social-operator@test.invalid');
  SET LOCAL ROLE service_role;

  INSERT INTO public.social_publication_posts (channel_id, text, created_by)
  VALUES ('test-channel', 'Save this announcement for review.', creator) RETURNING id INTO draft_post;
  INSERT INTO public.social_publication_posts (channel_id, text, created_by)
  VALUES ('test-channel', 'Post with a confirmed receipt.', creator) RETURNING id INTO deliverable_post;
  INSERT INTO public.social_publication_posts (channel_id, text, created_by)
  VALUES ('test-channel', 'Post whose worker will stop.', creator) RETURNING id INTO uncertain_post;
  INSERT INTO public.social_publication_posts (channel_id, text, created_by)
  VALUES ('test-channel', 'This post is cancelled.', creator) RETURNING id INTO cancelled_post;

  publish_time := clock_timestamp() + interval '3 seconds';
  BEGIN
    UPDATE public.social_publication_posts SET status = 'scheduled', scheduled_at = publish_time,
      approved_by = creator, text = 'Different from the reviewed draft.' WHERE id = draft_post;
    RAISE EXCEPTION 'FAIL scheduling changed reviewed content';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  pass := pass + 1;

  UPDATE public.social_publication_posts SET status = 'scheduled', scheduled_at = publish_time,
    approved_by = creator WHERE id IN (deliverable_post, uncertain_post, cancelled_post);
  UPDATE public.social_publication_posts SET status = 'cancelled' WHERE id = cancelled_post;
  BEGIN
    UPDATE public.social_publication_posts SET channel_id = 'another-channel' WHERE id = deliverable_post;
    RAISE EXCEPTION 'FAIL approved destination changed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF public.count_due_social_publications() <> 0 OR EXISTS (SELECT 1 FROM public.claim_social_publications(10)) THEN
    RAISE EXCEPTION 'FAIL worker claimed a future or unapproved post';
  END IF;
  pass := pass + 1;

  PERFORM pg_sleep(greatest(0, extract(epoch FROM publish_time - clock_timestamp())) + 0.1);
  IF public.count_due_social_publications() <> 2 THEN
    RAISE EXCEPTION 'FAIL due preview did not exclude draft and cancelled posts';
  END IF;
  CREATE TEMP TABLE claimed_social_test_posts ON COMMIT DROP AS SELECT * FROM public.claim_social_publications(2);
  SELECT claim_token INTO STRICT delivery_token FROM claimed_social_test_posts WHERE id = deliverable_post;
  SELECT claim_token INTO STRICT uncertain_token FROM claimed_social_test_posts WHERE id = uncertain_post;
  IF delivery_token IS NULL OR uncertain_token IS NULL OR delivery_token = uncertain_token
    OR EXISTS (SELECT 1 FROM public.claim_social_publications(10)) THEN
    RAISE EXCEPTION 'FAIL worker claims were not exclusive';
  END IF;
  pass := pass + 1;

  IF public.finish_social_publication(deliverable_post, uncertain_token, 'submitted', 'remote-1', NULL) THEN
    RAISE EXCEPTION 'FAIL a different claim token finished the post';
  END IF;
  IF NOT public.finish_social_publication(deliverable_post, delivery_token, 'submitted', 'remote-1', NULL) THEN
    RAISE EXCEPTION 'FAIL the active claim could not save its submission receipt';
  END IF;
  IF public.finish_social_publication(deliverable_post, delivery_token, 'submitted', 'remote-2', NULL)
    OR NOT EXISTS (SELECT 1 FROM public.social_publication_posts AS post
      WHERE post.id = deliverable_post AND post.status = 'submitted' AND post.published_at IS NULL) THEN
    RAISE EXCEPTION 'FAIL posting receipt did not preserve claim and submission semantics';
  END IF;
  pass := pass + 1;

  IF NOT EXISTS (SELECT 1 FROM public.get_social_publications_to_sync(10) AS pending
    WHERE pending.id = deliverable_post AND pending.remote_post_id = 'remote-1') THEN
    RAISE EXCEPTION 'FAIL the submitted post was not due for a status check';
  END IF;
  IF EXISTS (SELECT 1 FROM public.get_social_publications_to_sync(10))
    OR public.sync_social_publication(deliverable_post, 'wrong-remote', 'published', NULL) THEN
    RAISE EXCEPTION 'FAIL a recent status check or mismatched remote ID was accepted';
  END IF;
  IF NOT public.sync_social_publication(deliverable_post, 'remote-1', 'published', NULL) THEN
    RAISE EXCEPTION 'FAIL the provider publication result did not update the post';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.social_publication_posts AS post
      WHERE post.id = deliverable_post AND post.status = 'published' AND post.published_at IS NOT NULL) THEN
    RAISE EXCEPTION 'FAIL provider status polling or published receipt';
  END IF;
  pass := pass + 1;

  UPDATE public.social_publication_posts SET claim_expires_at = clock_timestamp() - interval '1 second'
  WHERE id = uncertain_post;
  PERFORM public.claim_social_publications(0);
  IF EXISTS (SELECT 1 FROM public.claim_social_publications(10))
    OR public.finish_social_publication(uncertain_post, uncertain_token, 'submitted', 'late-remote', NULL)
    OR NOT EXISTS (SELECT 1 FROM public.social_publication_posts AS post
      WHERE post.id = uncertain_post AND post.status = 'needs_review' AND post.error_code = 'claim_expired') THEN
    RAISE EXCEPTION 'FAIL an ambiguous delivery was automatically replayed';
  END IF;
  pass := pass + 1;

  RESET ROLE;
  RAISE EXCEPTION 'SOCIAL_PUBLICATION_QUEUE_RESULT pass=% fail=0', pass;
END;
$suite$;
