-- Corrections are opt-in under the original certified enrollment and preserve
-- the original invoice, cash ledger, rent bill and ordinary rent credits.
ALTER TABLE public.rent_etims_enrollments ADD COLUMN IF NOT EXISTS credit_notes_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.rent_etims_credit_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.rent_etims_invoices(id) ON DELETE RESTRICT,
  requested_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  request_key uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('partial','full')),
  amount numeric(12,2) NOT NULL CHECK (amount > 0 AND amount < 'Infinity'::numeric),
  reason text NOT NULL CHECK (reason IN ('agreed_reduction','supply_cancelled','billing_error')),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','submitting','processing','issued','review','cancelled')),
  review_reason text CHECK (review_reason IN ('approval_changed','window_closed','provider_review','evidence_conflict','check_exhausted')),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  dispatch_started_at timestamptz,
  review_reopened_at timestamptz,
  check_attempts integer NOT NULL DEFAULT 0 CHECK (check_attempts BETWEEN 0 AND 8),
  claim_token uuid,
  claim_until timestamptz,
  next_check_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  note_number text CHECK (note_number COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9./_:-]{0,119}$'),
  issued_on date CHECK (issued_on IS NULL OR isfinite(issued_on)),
  verification_code text CHECK (verification_code COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9./_:-]{0,159}$'),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((claim_token IS NULL) = (claim_until IS NULL)),
  CHECK (state IN ('submitting','processing') OR claim_token IS NULL),
  CHECK (state <> 'submitting' OR claim_token IS NOT NULL),
  CHECK (state NOT IN ('submitting','processing','issued') OR dispatch_started_at IS NOT NULL),
  CHECK ((state = 'issued' AND note_number IS NOT NULL AND issued_on IS NOT NULL)
    OR (state <> 'issued' AND note_number IS NULL AND issued_on IS NULL AND verification_code IS NULL)),
  CHECK ((state = 'review') = (review_reason IS NOT NULL)),
  UNIQUE (requested_by,request_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS rent_etims_credit_note_live ON public.rent_etims_credit_notes (invoice_id)
  WHERE state IN ('queued','submitting','processing') OR (state = 'review' AND dispatch_started_at IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS rent_etims_credit_note_kind_issued ON public.rent_etims_credit_notes (invoice_id,kind)
  WHERE state = 'issued';
CREATE UNIQUE INDEX IF NOT EXISTS rent_etims_official_credit_note ON public.rent_etims_credit_notes (note_number)
  WHERE note_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS rent_etims_credit_invoice ON public.rent_etims_credit_notes (invoice_id,requested_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS rent_etims_credit_due ON public.rent_etims_credit_notes (next_check_at,id)
  WHERE state IN ('queued','submitting','processing');

ALTER TABLE public.rent_etims_credit_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rent_etims_credit_notes FROM PUBLIC,anon,authenticated,service_role;

-- One unique registry enforces Control Unit numbers across both document
-- kinds, including workers with different transaction snapshots.
CREATE TABLE IF NOT EXISTS public.rent_etims_document_numbers (
  document_number text PRIMARY KEY,
  invoice_id uuid UNIQUE REFERENCES public.rent_etims_invoices(id) ON DELETE RESTRICT,
  credit_note_id uuid UNIQUE REFERENCES public.rent_etims_credit_notes(id) ON DELETE RESTRICT,
  CHECK (num_nonnulls(invoice_id,credit_note_id) = 1)
);
ALTER TABLE public.rent_etims_document_numbers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rent_etims_document_numbers FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO public.rent_etims_document_numbers (document_number,invoice_id)
SELECT invoice_number,id FROM public.rent_etims_invoices WHERE state = 'issued' ON CONFLICT DO NOTHING;
INSERT INTO public.rent_etims_document_numbers (document_number,credit_note_id)
SELECT note_number,id FROM public.rent_etims_credit_notes WHERE state = 'issued' ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.guard_rent_etims_document_number()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_TABLE_NAME = 'rent_etims_invoices' THEN
    IF NEW.invoice_number IS NOT NULL THEN
      INSERT INTO public.rent_etims_document_numbers (document_number,invoice_id) VALUES (NEW.invoice_number,NEW.id);
    END IF;
  ELSE
    IF NEW.note_number IS NOT NULL THEN
      INSERT INTO public.rent_etims_document_numbers (document_number,credit_note_id) VALUES (NEW.note_number,NEW.id);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_rent_etims_invoice_number ON public.rent_etims_invoices;
CREATE TRIGGER guard_rent_etims_invoice_number AFTER INSERT OR UPDATE OF invoice_number ON public.rent_etims_invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_rent_etims_document_number();
DROP TRIGGER IF EXISTS guard_rent_etims_note_number ON public.rent_etims_credit_notes;
CREATE TRIGGER guard_rent_etims_note_number AFTER INSERT OR UPDATE OF note_number ON public.rent_etims_credit_notes
  FOR EACH ROW EXECUTE FUNCTION public.guard_rent_etims_document_number();

CREATE OR REPLACE FUNCTION public.guard_rent_etims_credit_note()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF OLD.state IN ('issued','cancelled') OR ROW(OLD.id,OLD.invoice_id,OLD.requested_by,OLD.request_key,OLD.kind,
    OLD.amount,OLD.reason,OLD.requested_at) IS DISTINCT FROM ROW(NEW.id,NEW.invoice_id,NEW.requested_by,
    NEW.request_key,NEW.kind,NEW.amount,NEW.reason,NEW.requested_at) THEN
    RAISE EXCEPTION 'The eTIMS credit note request is immutable.' USING ERRCODE = '23514';
  END IF;
  IF OLD.state = 'review' THEN
    IF OLD.dispatch_started_at IS NULL OR NEW.state <> 'processing' OR NEW.claim_token IS NOT NULL
      OR NEW.check_attempts <> 0 OR NEW.review_reopened_at IS NULL
      OR NEW.review_reopened_at <= coalesce(OLD.review_reopened_at,OLD.dispatch_started_at) THEN
      RAISE EXCEPTION 'Only a dispatched credit note can resume a read-only review.' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.review_reopened_at IS DISTINCT FROM OLD.review_reopened_at THEN
    RAISE EXCEPTION 'An open credit note cannot reset its recovery window.' USING ERRCODE = '23514';
  END IF;
  IF (OLD.dispatch_started_at IS NOT NULL AND NEW.dispatch_started_at IS DISTINCT FROM OLD.dispatch_started_at)
    OR (OLD.state <> 'queued' AND NEW.state IN ('queued','cancelled'))
    OR (OLD.state = 'processing' AND NEW.state = 'submitting') THEN
    RAISE EXCEPTION 'A dispatched credit note cannot be cancelled or submitted again.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_rent_etims_credit_note ON public.rent_etims_credit_notes;
CREATE TRIGGER guard_rent_etims_credit_note BEFORE UPDATE ON public.rent_etims_credit_notes
  FOR EACH ROW EXECUTE FUNCTION public.guard_rent_etims_credit_note();

CREATE OR REPLACE FUNCTION public.rent_etims_credit_note_window(p_invoice public.rent_etims_invoices,p_today date)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT p_invoice.state = 'issued' AND p_today BETWEEN p_invoice.issued_on AND (p_invoice.issued_on + interval '6 months')::date;
$$;

CREATE OR REPLACE FUNCTION public.rent_etims_credit_note_approved(p_invoice public.rent_etims_invoices,p_now timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.rent_etims_enrollments AS enrollment
    WHERE enrollment.id = p_invoice.enrollment_id AND enrollment.landlord_id = p_invoice.landlord_id
      AND enrollment.lease_id = p_invoice.lease_id AND enrollment.renter_id = p_invoice.renter_id
      AND enrollment.tenant_id = p_invoice.tenant_id AND enrollment.account_key = p_invoice.account_key
      AND enrollment.item_key = p_invoice.item_key AND enrollment.enabled_at = p_invoice.enrollment_enabled_at
      AND enrollment.credit_notes_enabled AND public.rent_etims_enrollment_current(enrollment,p_now));
$$;

CREATE OR REPLACE FUNCTION public.rent_etims_credit_note_room(p_invoice public.rent_etims_invoices)
RETURNS TABLE (remaining numeric, has_partial boolean, reserved boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT greatest(0,p_invoice.amount - coalesce(sum(note.amount) FILTER (WHERE state = 'issued'),0)),
    count(*) FILTER (WHERE state = 'issued' AND kind = 'partial') > 0,
    count(*) FILTER (WHERE state IN ('queued','submitting','processing') OR (state = 'review' AND dispatch_started_at IS NOT NULL)) > 0
  FROM public.rent_etims_credit_notes AS note WHERE note.invoice_id = p_invoice.id;
$$;

CREATE OR REPLACE FUNCTION public.request_rent_etims_credit_note(p_actor_id uuid,p_invoice_id uuid,p_kind text,
  p_amount numeric,p_reason text,p_request_key uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  now_at timestamptz;
  invoice public.rent_etims_invoices%ROWTYPE;
  note public.rent_etims_credit_notes%ROWTYPE;
  room record;
BEGIN
  IF p_actor_id IS NULL OR p_invoice_id IS NULL OR p_request_key IS NULL OR p_kind IS NULL
    OR p_kind NOT IN ('partial','full') OR p_reason IS NULL OR p_reason NOT IN ('agreed_reduction','supply_cancelled','billing_error')
    OR p_amount IS NULL OR p_amount <= 0 OR p_amount > 9999999999.99 OR p_amount <> round(p_amount,2) THEN
    RETURN jsonb_build_object('outcome','unavailable');
  END IF;
  SELECT original.* INTO invoice FROM public.rent_etims_invoices AS original
  CROSS JOIN LATERAL public.rent_etims_invoice_unit(original,p_actor_id,'landlord') AS unit
  WHERE original.id = p_invoice_id AND original.landlord_id = p_actor_id AND original.state = 'issued' FOR UPDATE OF original;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO note FROM public.rent_etims_credit_notes WHERE requested_by = p_actor_id AND request_key = p_request_key;
  IF FOUND THEN
    IF ROW(note.invoice_id,note.kind,note.amount,note.reason) IS DISTINCT FROM ROW(p_invoice_id,p_kind,p_amount,p_reason) THEN
      RETURN jsonb_build_object('outcome','conflict');
    END IF;
    RETURN jsonb_build_object('outcome','requested','note_id',note.id);
  END IF;

  PERFORM 1 FROM public.rent_etims_enrollments WHERE id = invoice.enrollment_id FOR SHARE;
  PERFORM 1 FROM public.tenants WHERE id = invoice.tenant_id FOR SHARE;
  now_at := clock_timestamp();
  IF NOT public.rent_etims_credit_note_window(invoice,(now_at AT TIME ZONE 'Africa/Nairobi')::date)
    OR NOT public.rent_etims_credit_note_approved(invoice,now_at) THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  SELECT * INTO room FROM public.rent_etims_credit_note_room(invoice);
  IF room.reserved OR room.remaining <= 0 OR (p_kind = 'partial' AND room.has_partial) THEN
    RETURN jsonb_build_object('outcome','conflict');
  END IF;
  IF (p_kind = 'full' AND p_amount IS DISTINCT FROM room.remaining) OR (p_kind = 'partial' AND p_amount >= room.remaining) THEN
    RETURN jsonb_build_object('outcome','stale');
  END IF;

  INSERT INTO public.rent_etims_credit_notes (invoice_id,requested_by,request_key,kind,amount,reason)
  VALUES (invoice.id,p_actor_id,p_request_key,p_kind,p_amount,p_reason)
  ON CONFLICT DO NOTHING RETURNING * INTO note;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','conflict'); END IF;
  RETURN jsonb_build_object('outcome','requested','note_id',note.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_rent_etims_credit_note(p_actor_id uuid,p_note_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  note public.rent_etims_credit_notes%ROWTYPE;
BEGIN
  SELECT correction.* INTO note FROM public.rent_etims_credit_notes AS correction
  JOIN public.rent_etims_invoices AS invoice ON invoice.id = correction.invoice_id AND invoice.landlord_id = p_actor_id
  CROSS JOIN LATERAL public.rent_etims_invoice_unit(invoice,p_actor_id,'landlord') AS unit
  WHERE correction.id = p_note_id AND correction.requested_by = p_actor_id FOR UPDATE OF correction;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF note.state = 'cancelled' THEN RETURN jsonb_build_object('outcome','cancelled','note_id',note.id); END IF;
  IF note.state <> 'queued' THEN RETURN jsonb_build_object('outcome','conflict','note_id',note.id); END IF;
  UPDATE public.rent_etims_credit_notes SET state = 'cancelled',updated_at = clock_timestamp() WHERE id = note.id;
  RETURN jsonb_build_object('outcome','cancelled','note_id',note.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_rent_etims_credit_notes(p_limit integer DEFAULT 12)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  now_at constant timestamptz := clock_timestamp();
  today constant date := (now_at AT TIME ZONE 'Africa/Nairobi')::date;
  lease_until constant timestamptz := now_at + interval '15 minutes';
  note public.rent_etims_credit_notes%ROWTYPE;
  invoice public.rent_etims_invoices%ROWTYPE;
  operation text;
  why text;
  result jsonb := '[]'::jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Choose an eTIMS credit note claim batch from 1 through 50.' USING ERRCODE = '22023';
  END IF;
  FOR note IN SELECT job.* FROM public.rent_etims_credit_notes AS job
    WHERE job.state IN ('queued','submitting','processing') AND job.next_check_at <= now_at
      AND (job.claim_until IS NULL OR job.claim_until <= now_at)
    ORDER BY job.next_check_at,job.id LIMIT p_limit FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO STRICT invoice FROM public.rent_etims_invoices WHERE id = note.invoice_id;
    IF note.state = 'queued' THEN
      PERFORM 1 FROM public.rent_etims_enrollments WHERE id = invoice.enrollment_id FOR SHARE;
      PERFORM 1 FROM public.tenants WHERE id = invoice.tenant_id FOR SHARE;
      why := CASE WHEN NOT public.rent_etims_credit_note_window(invoice,today) THEN 'window_closed'
        WHEN NOT public.rent_etims_credit_note_approved(invoice,now_at) THEN 'approval_changed' END;
      IF why IS NOT NULL THEN
        UPDATE public.rent_etims_credit_notes SET state = 'review',review_reason = why,updated_at = now_at WHERE id = note.id;
        CONTINUE;
      END IF;
      operation := 'issue';
      UPDATE public.rent_etims_credit_notes SET state = 'submitting',dispatch_started_at = now_at,
        claim_token = gen_random_uuid(),claim_until = lease_until,next_check_at = lease_until,updated_at = now_at
      WHERE id = note.id RETURNING * INTO note;
    ELSIF note.check_attempts >= 8 OR coalesce(note.review_reopened_at,note.dispatch_started_at) <= now_at - interval '168 hours' THEN
      UPDATE public.rent_etims_credit_notes SET state = 'review',review_reason = 'check_exhausted',
        claim_token = NULL,claim_until = NULL,updated_at = now_at WHERE id = note.id;
      CONTINUE;
    ELSE
      -- A previous dispatch may have succeeded. Only the original connector
      -- correlation can be checked, even if approval or the window changed.
      operation := 'check';
      UPDATE public.rent_etims_credit_notes SET state = 'processing',check_attempts = check_attempts + 1,
        claim_token = gen_random_uuid(),claim_until = lease_until,next_check_at = lease_until,updated_at = now_at
      WHERE id = note.id RETURNING * INTO note;
    END IF;
    result := result || jsonb_build_array(jsonb_build_object('id',note.id,'token',note.claim_token,
      'operation',operation,'account_key',invoice.account_key,'item_key',invoice.item_key,'bill_id',invoice.bill_id,
      'period',to_char(invoice.period_start,'YYYY-MM'),'amount',note.amount,'currency',invoice.currency,
      'original_invoice_number',invoice.invoice_number,'original_issued_on',invoice.issued_on,'kind',note.kind,'reason',note.reason));
  END LOOP;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_rent_etims_credit_note(p_id uuid,p_token uuid,p_status text,
  p_note_number text DEFAULT NULL,p_issued_on date DEFAULT NULL,p_verification_code text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  now_at constant timestamptz := clock_timestamp();
  note public.rent_etims_credit_notes%ROWTYPE;
  invoice public.rent_etims_invoices%ROWTYPE;
  new_state text;
  why text;
  retry_after interval;
BEGIN
  IF p_id IS NULL OR p_token IS NULL OR p_status IS NULL OR p_status NOT IN ('pending','issued','review') THEN RETURN NULL; END IF;
  SELECT * INTO note FROM public.rent_etims_credit_notes WHERE id = p_id AND state IN ('submitting','processing')
    AND claim_token = p_token FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_status = 'issued' THEN
    SELECT * INTO STRICT invoice FROM public.rent_etims_invoices WHERE id = note.invoice_id;
    IF p_note_number IS NULL OR p_note_number COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9./_:-]{0,119}$'
      OR p_issued_on IS NULL OR NOT isfinite(p_issued_on)
      OR NOT public.rent_etims_credit_note_window(invoice,p_issued_on)
      OR p_issued_on < (note.dispatch_started_at AT TIME ZONE 'Africa/Nairobi')::date
      OR p_issued_on > (now_at AT TIME ZONE 'Africa/Nairobi')::date
      OR (p_verification_code IS NOT NULL AND p_verification_code COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9./_:-]{0,159}$') THEN
      new_state := 'review'; why := 'evidence_conflict';
    ELSE
      BEGIN
        UPDATE public.rent_etims_credit_notes SET state = 'issued',note_number = p_note_number,issued_on = p_issued_on,
          verification_code = p_verification_code,claim_token = NULL,claim_until = NULL,updated_at = now_at WHERE id = note.id;
        RETURN jsonb_build_object('state','issued');
      EXCEPTION WHEN unique_violation THEN
        new_state := 'review'; why := 'evidence_conflict';
      END;
    END IF;
  ELSIF p_status = 'review' THEN
    new_state := 'review'; why := 'provider_review';
  ELSIF note.check_attempts >= 8 OR coalesce(note.review_reopened_at,note.dispatch_started_at) <= now_at - interval '168 hours' THEN
    new_state := 'review'; why := 'check_exhausted';
  ELSE
    new_state := 'processing';
  END IF;

  retry_after := CASE WHEN note.check_attempts < 2 THEN interval '5 minutes'
    WHEN note.check_attempts < 4 THEN interval '30 minutes'
    WHEN note.check_attempts < 6 THEN interval '4 hours' ELSE interval '24 hours' END;
  UPDATE public.rent_etims_credit_notes SET state = new_state,review_reason = why,
    claim_token = NULL,claim_until = NULL,next_check_at = now_at + retry_after,updated_at = now_at WHERE id = note.id;
  RETURN jsonb_build_object('state',new_state);
END;
$$;

CREATE OR REPLACE FUNCTION public.recheck_rent_etims_credit_note(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  now_at constant timestamptz := clock_timestamp();
BEGIN
  UPDATE public.rent_etims_credit_notes SET state = 'processing',review_reason = NULL,check_attempts = 0,
    review_reopened_at = now_at,next_check_at = now_at,updated_at = now_at
  WHERE id = p_id AND state = 'review' AND dispatch_started_at IS NOT NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('state','processing');
END;
$$;

CREATE OR REPLACE FUNCTION public.rent_etims_credit_notes_display(p_invoice_id uuid,p_issued_only boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',note.id,'kind',note.kind,'amount',note.amount,'reason',note.reason,
    'state',CASE WHEN note.state = 'submitting' THEN 'processing' ELSE note.state END,
    'requested_on',(note.requested_at AT TIME ZONE 'Africa/Nairobi')::date,'note_number',note.note_number,'issued_on',note.issued_on)
    ORDER BY note.requested_at DESC,note.id DESC),'[]'::jsonb)
  FROM (SELECT correction.* FROM public.rent_etims_credit_notes AS correction
    WHERE correction.invoice_id = p_invoice_id AND (NOT p_issued_only OR correction.state = 'issued')
    ORDER BY (correction.state IN ('queued','submitting','processing','issued')
      OR (correction.state = 'review' AND correction.dispatch_started_at IS NOT NULL)) DESC,
      correction.requested_at DESC,correction.id DESC
    LIMIT 50) AS note;
$$;

CREATE OR REPLACE FUNCTION public.get_landlord_rent_etims_credit_notes(p_actor_id uuid,p_invoice_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH instant AS (SELECT clock_timestamp() AS now_at)
  SELECT jsonb_build_object('invoice',jsonb_build_object('id',invoice.id,'bill_id',invoice.bill_id,
    'month',to_char(invoice.period_start,'YYYY-MM'),'amount',invoice.amount,'currency',invoice.currency,
    'unit_label',unit.unit_label,'invoice_number',invoice.invoice_number,'issued_on',invoice.issued_on),
    'remaining',room.remaining,'can_request_partial',eligibility.available AND NOT room.has_partial AND room.remaining > 0.01,
    'can_request_full',eligibility.available,'notes',public.rent_etims_credit_notes_display(invoice.id,false))
  FROM public.rent_etims_invoices AS invoice CROSS JOIN instant
  CROSS JOIN LATERAL public.rent_etims_invoice_unit(invoice,p_actor_id,'landlord') AS unit
  CROSS JOIN LATERAL public.rent_etims_credit_note_room(invoice) AS room
  CROSS JOIN LATERAL (SELECT NOT room.reserved AND room.remaining > 0
    AND public.rent_etims_credit_note_window(invoice,(instant.now_at AT TIME ZONE 'Africa/Nairobi')::date)
    AND public.rent_etims_credit_note_approved(invoice,instant.now_at) AS available) AS eligibility
  WHERE invoice.id = p_invoice_id AND invoice.landlord_id = p_actor_id AND invoice.state = 'issued';
$$;

CREATE OR REPLACE FUNCTION public.get_tenant_rent_etims_credit_notes(p_actor_id uuid,p_bill_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('notes',public.rent_etims_credit_notes_display(invoice.id,true))
  FROM public.rent_etims_invoices AS invoice
  CROSS JOIN LATERAL public.rent_etims_invoice_unit(invoice,p_actor_id,'tenant') AS unit
  WHERE invoice.bill_id = p_bill_id AND invoice.renter_id = p_actor_id AND invoice.state = 'issued';
$$;

CREATE OR REPLACE FUNCTION public.get_rent_etims_credit_note_document(p_actor_id uuid,p_note_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('id',note.id,'note_number',note.note_number)
  FROM public.rent_etims_credit_notes AS note
  JOIN public.rent_etims_invoices AS invoice ON invoice.id = note.invoice_id AND invoice.state = 'issued'
  CROSS JOIN LATERAL public.rent_etims_invoice_unit(invoice,p_actor_id,'either') AS unit
  WHERE note.id = p_note_id AND note.state = 'issued';
$$;

REVOKE ALL ON FUNCTION public.guard_rent_etims_document_number(),public.guard_rent_etims_credit_note(),
  public.rent_etims_credit_note_window(public.rent_etims_invoices,date),
  public.rent_etims_credit_note_approved(public.rent_etims_invoices,timestamptz),
  public.rent_etims_credit_note_room(public.rent_etims_invoices),
  public.request_rent_etims_credit_note(uuid,uuid,text,numeric,text,uuid),public.cancel_rent_etims_credit_note(uuid,uuid),
  public.claim_rent_etims_credit_notes(integer),public.finish_rent_etims_credit_note(uuid,uuid,text,text,date,text),
  public.recheck_rent_etims_credit_note(uuid),public.rent_etims_credit_notes_display(uuid,boolean),
  public.get_landlord_rent_etims_credit_notes(uuid,uuid),public.get_tenant_rent_etims_credit_notes(uuid,uuid),
  public.get_rent_etims_credit_note_document(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.request_rent_etims_credit_note(uuid,uuid,text,numeric,text,uuid),
  public.cancel_rent_etims_credit_note(uuid,uuid),public.claim_rent_etims_credit_notes(integer),
  public.finish_rent_etims_credit_note(uuid,uuid,text,text,date,text),public.get_landlord_rent_etims_credit_notes(uuid,uuid),
  public.get_tenant_rent_etims_credit_notes(uuid,uuid),public.get_rent_etims_credit_note_document(uuid,uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
