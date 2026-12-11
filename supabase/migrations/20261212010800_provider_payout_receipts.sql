-- An authenticated callback supplies the M-Pesa receipt when the transaction
-- API omits it. It is never a substitute for transaction and wallet checks.
CREATE TABLE IF NOT EXISTS public.provider_payout_receipts (
  payout_id uuid PRIMARY KEY REFERENCES public.provider_payout_dispatches(payout_id) ON DELETE RESTRICT,
  transaction_id uuid NOT NULL,
  receipt text NOT NULL CHECK (receipt COLLATE "C" ~ '^[A-Z0-9]{10}$'),
  conflicted boolean NOT NULL DEFAULT false
);
ALTER TABLE public.provider_payout_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_payout_receipts FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.record_provider_payout_receipt(
  p_payout_id uuid, p_merchant_id uuid, p_transaction_id uuid, p_channel_id uuid,
  p_amount numeric, p_phone text, p_receipt text, p_created_at timestamptz, p_occurred_at timestamptz
)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  job public.provider_payout_dispatches%ROWTYPE;
  event public.provider_payout_receipts%ROWTYPE;
  now_at timestamptz := clock_timestamp();
BEGIN
  IF p_transaction_id IS NULL OR p_transaction_id = '00000000-0000-0000-0000-000000000000'
    OR p_receipt IS NULL OR public.landlord_rent_receipt(p_receipt) IS DISTINCT FROM p_receipt
    OR p_receipt COLLATE "C" ~ '[0-9]{9}'
    OR p_created_at IS NULL OR p_occurred_at IS NULL OR NOT isfinite(p_created_at)
    OR NOT isfinite(p_occurred_at) OR p_occurred_at < p_created_at
    OR p_occurred_at > now_at + interval '30 seconds'
  THEN RETURN 'ignored'; END IF;

  SELECT * INTO job FROM public.provider_payout_dispatches
  WHERE payout_id = p_payout_id AND merchant_id = p_merchant_id FOR UPDATE;
  IF NOT FOUND OR job.started_at IS NULL OR p_created_at < job.started_at
    OR (p_channel_id IS NOT NULL AND p_channel_id <> job.channel_id)
    OR p_amount IS DISTINCT FROM job.amount OR p_phone IS NULL
    OR p_phone IS DISTINCT FROM (
      SELECT public.provider_payout_canonical_phone(payout.mpesa_phone)
      FROM public.provider_payouts AS payout WHERE payout.id = p_payout_id
    )
  THEN RETURN 'ignored'; END IF;

  SELECT * INTO event FROM public.provider_payout_receipts WHERE payout_id = p_payout_id;
  IF (job.transaction_id IS NOT NULL AND job.transaction_id <> p_transaction_id)
    OR (job.receipt IS NOT NULL AND job.receipt <> p_receipt)
    OR (event.payout_id IS NOT NULL AND (event.conflicted OR event.transaction_id <> p_transaction_id
      OR event.receipt <> p_receipt))
  THEN
    INSERT INTO public.provider_payout_receipts(payout_id, transaction_id, receipt, conflicted)
    VALUES (p_payout_id, p_transaction_id, p_receipt, true)
    ON CONFLICT (payout_id) DO UPDATE SET conflicted = true;
    RETURN 'conflict';
  END IF;
  IF event.payout_id IS NOT NULL THEN RETURN 'duplicate'; END IF;

  INSERT INTO public.provider_payout_receipts(payout_id, transaction_id, receipt)
  VALUES (p_payout_id, p_transaction_id, p_receipt);
  UPDATE public.provider_payout_dispatches SET next_attempt_at = least(next_attempt_at, now_at)
  WHERE payout_id = p_payout_id AND state IN ('sending', 'pending_approval', 'submitted', 'review');
  RETURN 'recorded';
END;
$$;

CREATE OR REPLACE FUNCTION public.get_provider_payout_receipt(
  p_payout_id uuid, p_merchant_id uuid, p_transaction_id uuid
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce((
    SELECT jsonb_build_object(
      'receipt', CASE WHEN NOT event.conflicted AND event.transaction_id = p_transaction_id THEN event.receipt END,
      'conflict', event.conflicted OR event.transaction_id IS DISTINCT FROM p_transaction_id
    )
    FROM public.provider_payout_receipts AS event
    JOIN public.provider_payout_dispatches AS job ON job.payout_id = event.payout_id
    WHERE event.payout_id = p_payout_id AND job.merchant_id = p_merchant_id
  ), '{"receipt":null,"conflict":false}'::jsonb);
$$;

-- The worker can receive a contradictory callback while reading wallet proof.
-- Check receipt consistency again inside the same transaction as settlement.
CREATE OR REPLACE FUNCTION public.guard_provider_payout_signed_receipt()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.status IN ('completed', 'failed') AND NEW.status IS DISTINCT FROM OLD.status
    AND EXISTS (
      SELECT 1 FROM public.provider_payout_receipts AS event
      JOIN public.provider_payout_dispatches AS job ON job.payout_id = event.payout_id
      WHERE job.payout_id = OLD.id AND job.state IN ('paid', 'returned')
        AND (event.conflicted OR job.transaction_id IS DISTINCT FROM event.transaction_id
          OR job.receipt IS DISTINCT FROM event.receipt)
    )
  THEN
    RAISE EXCEPTION 'Signed PalPluss receipt conflicts with the payout evidence.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_provider_payout_signed_receipt ON public.provider_payouts;
CREATE TRIGGER guard_provider_payout_signed_receipt BEFORE UPDATE ON public.provider_payouts
FOR EACH ROW EXECUTE FUNCTION public.guard_provider_payout_signed_receipt();

REVOKE ALL ON FUNCTION public.record_provider_payout_receipt(uuid,uuid,uuid,uuid,numeric,text,text,timestamptz,timestamptz),
  public.get_provider_payout_receipt(uuid,uuid,uuid), public.guard_provider_payout_signed_receipt()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_provider_payout_receipt(uuid,uuid,uuid,uuid,numeric,text,text,timestamptz,timestamptz),
  public.get_provider_payout_receipt(uuid,uuid,uuid) TO service_role;
NOTIFY pgrst, 'reload schema';
