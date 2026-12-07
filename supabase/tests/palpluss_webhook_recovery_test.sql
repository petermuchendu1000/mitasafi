DO $$
DECLARE claimed integer;
BEGIN
  IF has_table_privilege('authenticated','public.palpluss_webhook_deliveries','SELECT')
     OR has_table_privilege('anon','public.palpluss_webhook_deliveries','INSERT')
     OR has_function_privilege('authenticated','public.claim_palpluss_webhook_deliveries(integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Webhook recovery widened browser access';
  END IF;

  SET LOCAL ROLE service_role;
  INSERT INTO public.palpluss_webhook_deliveries(id, evidence, next_check_at) VALUES
    ('msg_fixture_due', '{"status":"SUCCESS"}'::jsonb, now() - interval '1 minute'),
    ('msg_fixture_later', '{"status":"SUCCESS"}'::jsonb, now() + interval '1 minute');

  SELECT count(*) INTO claimed FROM public.claim_palpluss_webhook_deliveries(6) WHERE id = 'msg_fixture_due';
  IF claimed <> 1 OR EXISTS (SELECT 1 FROM public.claim_palpluss_webhook_deliveries(6)) THEN
    RAISE EXCEPTION 'Webhook delivery was claimed twice or before its due time';
  END IF;

  UPDATE public.palpluss_webhook_deliveries SET evidence = NULL, completed_at = now() WHERE id = 'msg_fixture_due';
  INSERT INTO public.palpluss_webhook_deliveries(id, evidence) VALUES ('msg_fixture_due', '{"status":"SUCCESS"}'::jsonb) ON CONFLICT DO NOTHING;
  IF EXISTS (SELECT 1 FROM public.palpluss_webhook_deliveries WHERE id = 'msg_fixture_due' AND evidence IS NOT NULL) THEN
    RAISE EXCEPTION 'A replay re-added evidence to a completed delivery';
  END IF;
  RESET ROLE;
  RAISE EXCEPTION 'PALPLUSS_WEBHOOK_RECOVERY_RESULT pass=3 fail=0';
END $$;
