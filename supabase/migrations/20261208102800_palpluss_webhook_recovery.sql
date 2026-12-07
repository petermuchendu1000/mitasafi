-- Keep the payment evidence Palpluss sends only in its signed callback. If the
-- authoritative lookup is temporarily unavailable, the worker can retry it.
CREATE TABLE IF NOT EXISTS public.palpluss_webhook_deliveries (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{1,160}$'),
  evidence jsonb CHECK (evidence IS NULL OR jsonb_typeof(evidence) = 'object'),
  received_at timestamptz NOT NULL DEFAULT now(),
  next_check_at timestamptz NOT NULL DEFAULT now() + interval '30 seconds',
  completed_at timestamptz,
  CHECK ((evidence IS NULL) = (completed_at IS NOT NULL))
);

ALTER TABLE public.palpluss_webhook_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.palpluss_webhook_deliveries FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.palpluss_webhook_deliveries TO service_role;

CREATE INDEX IF NOT EXISTS palpluss_webhook_due ON public.palpluss_webhook_deliveries (next_check_at, id) WHERE completed_at IS NULL;

CREATE OR REPLACE FUNCTION public.claim_palpluss_webhook_deliveries(p_limit integer DEFAULT 6)
RETURNS TABLE (id text, evidence jsonb)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
  WITH due AS (
    SELECT delivery.id FROM public.palpluss_webhook_deliveries AS delivery
    WHERE delivery.completed_at IS NULL AND delivery.next_check_at <= statement_timestamp()
    ORDER BY delivery.next_check_at, delivery.id
    LIMIT least(greatest(coalesce(p_limit, 1), 1), 10)
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.palpluss_webhook_deliveries AS delivery
    SET next_check_at = statement_timestamp() + interval '20 minutes'
  FROM due WHERE delivery.id = due.id
  RETURNING delivery.id, delivery.evidence;
$$;

REVOKE ALL ON FUNCTION public.claim_palpluss_webhook_deliveries(integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_palpluss_webhook_deliveries(integer) TO service_role;
