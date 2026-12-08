-- Provider collection receipts and statement posting evidence are separate
-- records. A destination can keep its historical evidence after rotation.
CREATE TABLE IF NOT EXISTS public.rent_settlement_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  channel_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('bank','paybill')),
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 100 AND label !~ '[[:cntrl:]]'),
  enabled boolean NOT NULL DEFAULT false,
  verified_at timestamptz NOT NULL CHECK (isfinite(verified_at)),
  accept_from date NOT NULL DEFAULT ((statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date) CHECK (isfinite(accept_from))
);
CREATE INDEX IF NOT EXISTS rent_settlement_sources_landlord ON public.rent_settlement_sources (landlord_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS rent_settlement_single_active_origin ON public.rent_settlement_sources (kind, channel_id)
  WHERE enabled;

CREATE TABLE IF NOT EXISTS public.rent_settlement_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES public.rent_settlement_sources(id) ON DELETE RESTRICT,
  external_id text NOT NULL CHECK (external_id COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$'),
  posted_on date NOT NULL CHECK (isfinite(posted_on)),
  amount numeric(12,2) NOT NULL CHECK (amount > 0 AND amount < 'Infinity'::numeric),
  currency text NOT NULL CHECK (currency = 'KES'),
  receipt text CHECK (receipt IS NULL OR public.landlord_rent_receipt(receipt) IS NOT DISTINCT FROM receipt),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (source_id, external_id)
);
CREATE INDEX IF NOT EXISTS rent_settlement_entries_source_posted ON public.rent_settlement_entries (source_id, posted_on, id);

CREATE TABLE IF NOT EXISTS public.rent_settlement_matches (
  entry_id uuid PRIMARY KEY REFERENCES public.rent_settlement_entries(id) ON DELETE RESTRICT,
  attempt_id uuid NOT NULL REFERENCES public.tenant_rent_receipts(attempt_id) ON DELETE RESTRICT,
  source_kind text NOT NULL CHECK (source_kind IN ('bank','paybill')),
  matched_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (attempt_id, source_kind)
);

CREATE TABLE IF NOT EXISTS public.rent_settlement_entry_review (
  entry_id uuid PRIMARY KEY REFERENCES public.rent_settlement_entries(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (reason IN ('missing_receipt','unmatched_receipt','receipt_out_of_scope','amount_mismatch',
    'date_mismatch','duplicate_claim')),
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  next_check_at timestamptz
);
CREATE INDEX IF NOT EXISTS rent_settlement_review_ready ON public.rent_settlement_entry_review (next_check_at, entry_id)
  WHERE next_check_at IS NOT NULL;

-- An upstream ID replay with changed financial data is a distinct exception.
-- Store bounded evidence of the first conflict without replacing a valid row.
CREATE TABLE IF NOT EXISTS public.rent_settlement_entry_conflicts (
  entry_id uuid PRIMARY KEY REFERENCES public.rent_settlement_entries(id) ON DELETE RESTRICT,
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE public.rent_settlement_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_settlement_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_settlement_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_settlement_entry_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_settlement_entry_conflicts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rent_settlement_sources, public.rent_settlement_entries, public.rent_settlement_matches,
  public.rent_settlement_entry_review, public.rent_settlement_entry_conflicts FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guard_rent_settlement_source()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM public.landlord_palpluss_channels AS channel
      WHERE channel.channel_id = NEW.channel_id AND channel.landlord_id = NEW.landlord_id
        AND channel.enabled AND channel.verified_at <= NEW.verified_at) THEN
      RAISE EXCEPTION 'Verify the settlement destination against the landlord channel before provisioning.' USING ERRCODE = '23514';
    END IF;
  ELSIF ROW(OLD.id,OLD.landlord_id,OLD.channel_id,OLD.kind,OLD.verified_at,OLD.accept_from)
    IS DISTINCT FROM ROW(NEW.id,NEW.landlord_id,NEW.channel_id,NEW.kind,NEW.verified_at,NEW.accept_from) THEN
    RAISE EXCEPTION 'Settlement destination identity cannot change.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_rent_settlement_source ON public.rent_settlement_sources;
CREATE TRIGGER guard_rent_settlement_source BEFORE INSERT OR UPDATE ON public.rent_settlement_sources
  FOR EACH ROW EXECUTE FUNCTION public.guard_rent_settlement_source();

CREATE OR REPLACE FUNCTION public.match_rent_settlement_entry(p_entry_id uuid)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  checked_at constant timestamptz := statement_timestamp();
  entry public.rent_settlement_entries%ROWTYPE;
  origin public.rent_settlement_sources%ROWTYPE;
  receipt public.tenant_rent_receipts%ROWTYPE;
  exception_reason text;
BEGIN
  SELECT * INTO entry FROM public.rent_settlement_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'unavailable'; END IF;
  IF EXISTS (SELECT 1 FROM public.rent_settlement_matches WHERE entry_id = entry.id) THEN RETURN 'matched'; END IF;
  SELECT * INTO STRICT origin FROM public.rent_settlement_sources WHERE id = entry.source_id;

  IF entry.receipt IS NULL THEN
    exception_reason := 'missing_receipt';
  ELSE
    -- Same lock as Palpluss receipt capture. Verified capture never takes an
    -- entry lock. Races therefore see either an existing receipt or retryable absence.
    PERFORM pg_advisory_xact_lock(hashtextextended(entry.receipt, 262121027));
    SELECT proof.* INTO receipt FROM public.tenant_rent_receipts AS proof WHERE proof.receipt = entry.receipt;
    IF NOT FOUND THEN
      exception_reason := 'unmatched_receipt';
    ELSIF NOT EXISTS (SELECT 1 FROM public.tenant_rent_payment_attempts AS attempt
      WHERE attempt.id = receipt.attempt_id AND attempt.landlord_id = origin.landlord_id
        AND attempt.channel_id = origin.channel_id AND attempt.provider_transaction_id IS NOT NULL AND attempt.status = 'paid') THEN
      exception_reason := 'receipt_out_of_scope';
    ELSIF receipt.amount <> entry.amount OR receipt.currency <> entry.currency THEN
      exception_reason := 'amount_mismatch';
    ELSIF receipt.paid_on > entry.posted_on THEN
      exception_reason := 'date_mismatch';
    ELSE
      INSERT INTO public.rent_settlement_matches (entry_id,attempt_id,source_kind)
      VALUES (entry.id,receipt.attempt_id,origin.kind) ON CONFLICT (attempt_id,source_kind) DO NOTHING;
      IF FOUND THEN
        DELETE FROM public.rent_settlement_entry_review WHERE entry_id = entry.id;
        RETURN 'matched';
      END IF;
      exception_reason := 'duplicate_claim';
    END IF;
  END IF;

  INSERT INTO public.rent_settlement_entry_review (entry_id,reason,checked_at,next_check_at)
  VALUES (entry.id,exception_reason,checked_at, CASE WHEN exception_reason = 'unmatched_receipt' THEN checked_at
    + CASE WHEN entry.recorded_at > checked_at - interval '24 hours' THEN interval '15 minutes'
      WHEN entry.recorded_at > checked_at - interval '168 hours' THEN interval '1 hour'
      ELSE interval '24 hours' END END)
  ON CONFLICT (entry_id) DO UPDATE SET reason = excluded.reason, checked_at = excluded.checked_at,
    next_check_at = excluded.next_check_at;
  RETURN 'review';
END;
$$;

CREATE OR REPLACE FUNCTION public.ingest_rent_settlement_entry(
  p_source_id uuid,p_external_id text,p_posted_on date,p_amount numeric,p_currency text,p_receipt text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today constant date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  source_row public.rent_settlement_sources%ROWTYPE;
  entry public.rent_settlement_entries%ROWTYPE;
  clean_receipt text := public.landlord_rent_receipt(p_receipt);
  clean_external_id text := btrim(p_external_id);
  created boolean;
BEGIN
  IF p_source_id IS NULL OR clean_external_id IS NULL OR clean_external_id COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$'
    OR p_posted_on IS NULL OR NOT isfinite(p_posted_on) OR p_posted_on > today
    OR p_amount IS NULL OR p_amount <= 0 OR p_amount > 9999999999.99 OR p_amount <> round(p_amount,2)
    OR p_currency IS DISTINCT FROM 'KES' OR (p_receipt IS NOT NULL AND clean_receipt IS NULL) THEN
    RETURN jsonb_build_object('outcome','unavailable');
  END IF;
  SELECT * INTO source_row FROM public.rent_settlement_sources
  WHERE id = p_source_id AND verified_at <= statement_timestamp() FOR SHARE;
  IF NOT FOUND OR NOT public.admin_audit_live_profile(source_row.landlord_id)
    OR NOT EXISTS (SELECT 1 FROM public.user_roles AS role
      WHERE role.user_id = source_row.landlord_id AND role.role = 'landlord' AND role.is_active) THEN
    RETURN jsonb_build_object('outcome','unavailable');
  END IF;
  IF NOT source_row.enabled THEN
    -- A retired connector can be retried in flight, but cannot create a new entry.
    SELECT * INTO entry FROM public.rent_settlement_entries WHERE source_id = p_source_id AND external_id = clean_external_id;
    IF FOUND AND ROW(entry.posted_on,entry.amount,entry.currency,entry.receipt)
      IS NOT DISTINCT FROM ROW(p_posted_on,p_amount,p_currency,clean_receipt) THEN
      RETURN jsonb_build_object('outcome','duplicate','id',entry.id);
    END IF;
    RETURN jsonb_build_object('outcome','unavailable');
  END IF;
  IF source_row.accept_from > p_posted_on THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  INSERT INTO public.rent_settlement_entries (source_id,external_id,posted_on,amount,currency,receipt)
  VALUES (p_source_id,clean_external_id,p_posted_on,p_amount,p_currency,clean_receipt)
  ON CONFLICT (source_id,external_id) DO NOTHING RETURNING * INTO entry;
  created := FOUND;
  IF NOT created THEN
    SELECT * INTO STRICT entry FROM public.rent_settlement_entries
    WHERE source_id = p_source_id AND external_id = clean_external_id FOR UPDATE;
    IF ROW(entry.posted_on,entry.amount,entry.currency,entry.receipt)
      IS DISTINCT FROM ROW(p_posted_on,p_amount,p_currency,clean_receipt) THEN
      INSERT INTO public.rent_settlement_entry_conflicts (entry_id) VALUES (entry.id) ON CONFLICT DO NOTHING;
      RETURN jsonb_build_object('outcome','conflict','id',entry.id);
    END IF;
  END IF;
  PERFORM public.match_rent_settlement_entry(entry.id);
  RETURN jsonb_build_object('outcome',CASE WHEN created THEN 'accepted' ELSE 'duplicate' END,'id',entry.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.reconcile_rent_settlement_entries(p_limit integer DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  entry_id uuid;
  checked integer := 0;
  matched integer := 0;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Choose a settlement reconciliation batch from 1 through 200.' USING ERRCODE = '22023';
  END IF;
  -- A single bounded batch may have several receipt locks. Do not let two
  -- overlapping scheduler workers hold those locks in a different order.
  IF NOT pg_try_advisory_xact_lock(262121038, 1) THEN
    RETURN jsonb_build_object('checked',0,'matched',0,'remaining',true);
  END IF;
  FOR entry_id IN SELECT evidence.id FROM public.rent_settlement_entry_review AS review
    JOIN public.rent_settlement_entries AS evidence ON evidence.id = review.entry_id
    WHERE review.next_check_at <= statement_timestamp()
    ORDER BY review.next_check_at, evidence.id LIMIT p_limit FOR UPDATE OF evidence SKIP LOCKED
  LOOP
    checked := checked + 1;
    IF public.match_rent_settlement_entry(entry_id) = 'matched' THEN matched := matched + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('checked',checked,'matched',matched,'remaining',EXISTS (
    SELECT 1 FROM public.rent_settlement_entry_review WHERE next_check_at <= statement_timestamp()));
END;
$$;

REVOKE ALL ON FUNCTION public.guard_rent_settlement_source(),public.match_rent_settlement_entry(uuid),
  public.ingest_rent_settlement_entry(uuid,text,date,numeric,text,text),public.reconcile_rent_settlement_entries(integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ingest_rent_settlement_entry(uuid,text,date,numeric,text,text),
  public.reconcile_rent_settlement_entries(integer) TO service_role;

NOTIFY pgrst, 'reload schema';
