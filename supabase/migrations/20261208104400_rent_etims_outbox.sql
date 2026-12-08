-- Operator-reviewed eTIMS activation is lease-specific. The certified
-- connector resolves opaque references to the approved taxpayer and item.
CREATE TABLE IF NOT EXISTS public.rent_etims_enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES public.leases(id) ON DELETE RESTRICT,
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  renter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  account_key text NOT NULL CHECK (account_key COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$'),
  item_key text NOT NULL CHECK (item_key COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$'),
  active_from date NOT NULL CHECK (isfinite(active_from)),
  verified_at timestamptz NOT NULL CHECK (isfinite(verified_at)),
  enabled boolean NOT NULL DEFAULT false,
  enabled_at timestamptz CHECK (enabled_at IS NULL OR isfinite(enabled_at)),
  CHECK (enabled = (enabled_at IS NOT NULL)),
  CHECK (landlord_id <> renter_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS rent_etims_one_enrollment ON public.rent_etims_enrollments (lease_id) WHERE enabled;
CREATE INDEX IF NOT EXISTS rent_etims_enrollment_landlord ON public.rent_etims_enrollments (landlord_id,lease_id);

-- The source document is the issued rent bill. Installments, receipts, and
-- credits do not create new tax documents or change the frozen original total.
CREATE TABLE IF NOT EXISTS public.rent_etims_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id uuid NOT NULL UNIQUE REFERENCES public.rent_bills(id) ON DELETE RESTRICT,
  enrollment_id uuid NOT NULL REFERENCES public.rent_etims_enrollments(id) ON DELETE RESTRICT,
  lease_id uuid NOT NULL REFERENCES public.leases(id) ON DELETE RESTRICT,
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  renter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  period_start date NOT NULL CHECK (isfinite(period_start) AND extract(day FROM period_start) = 1),
  bill_issued_at timestamptz NOT NULL CHECK (isfinite(bill_issued_at)),
  amount numeric(12,2) NOT NULL CHECK (amount > 0 AND amount < 'Infinity'::numeric),
  currency text NOT NULL CHECK (currency = 'KES'),
  account_key text NOT NULL CHECK (account_key COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$'),
  item_key text NOT NULL CHECK (item_key COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$'),
  active_from date NOT NULL CHECK (isfinite(active_from)),
  verified_at timestamptz NOT NULL CHECK (isfinite(verified_at)),
  enrollment_enabled_at timestamptz NOT NULL CHECK (isfinite(enrollment_enabled_at)),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','submitting','processing','issued','review')),
  review_reason text CHECK (review_reason IN ('enrollment_changed','provider_review','evidence_conflict','check_exhausted')),
  invoice_number text CHECK (invoice_number COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9./_:-]{0,119}$'),
  issued_on date CHECK (issued_on IS NULL OR isfinite(issued_on)),
  verification_code text CHECK (verification_code COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9./_:-]{0,159}$'),
  submission_started_at timestamptz,
  review_reopened_at timestamptz,
  check_attempts integer NOT NULL DEFAULT 0 CHECK (check_attempts BETWEEN 0 AND 8),
  claim_token uuid,
  claim_until timestamptz,
  next_check_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((claim_token IS NULL) = (claim_until IS NULL)),
  CHECK (state IN ('submitting','processing') OR claim_token IS NULL),
  CHECK (state <> 'submitting' OR claim_token IS NOT NULL),
  CHECK (state NOT IN ('submitting','processing','issued') OR submission_started_at IS NOT NULL),
  CHECK ((state = 'issued' AND invoice_number IS NOT NULL AND issued_on IS NOT NULL)
    OR (state <> 'issued' AND invoice_number IS NULL AND issued_on IS NULL AND verification_code IS NULL)),
  CHECK ((state = 'review') = (review_reason IS NOT NULL))
);
-- The connector returns the globally verifiable Control Unit Invoice Number.
CREATE UNIQUE INDEX IF NOT EXISTS rent_etims_official_invoice ON public.rent_etims_invoices (invoice_number)
  WHERE invoice_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS rent_etims_due_invoices ON public.rent_etims_invoices (next_check_at,id)
  WHERE state IN ('queued','submitting','processing');
CREATE INDEX IF NOT EXISTS rent_etims_invoice_owner_recent ON public.rent_etims_invoices (landlord_id,period_start DESC,id DESC);
CREATE INDEX IF NOT EXISTS rent_etims_invoice_renter_recent ON public.rent_etims_invoices (renter_id,period_start DESC,id DESC);
CREATE INDEX IF NOT EXISTS rent_etims_invoice_enrollment ON public.rent_etims_invoices (enrollment_id);

ALTER TABLE public.rent_etims_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rent_etims_invoices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rent_etims_enrollments,public.rent_etims_invoices FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.rent_etims_enrollment_current(p_enrollment public.rent_etims_enrollments,p_now timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT p_enrollment.enabled AND p_enrollment.verified_at <= p_now AND p_enrollment.enabled_at <= p_now
    AND p_enrollment.active_from <= (p_now AT TIME ZONE 'Africa/Nairobi')::date
    AND public.rent_notice_actor_active(p_enrollment.landlord_id) AND public.rent_notice_actor_active(p_enrollment.renter_id)
    AND EXISTS (SELECT 1 FROM public.user_roles AS role WHERE role.user_id = p_enrollment.landlord_id
      AND role.role = 'landlord' AND role.is_active)
    AND EXISTS (SELECT 1 FROM public.leases AS lease
      JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = lease.landlord_id
      JOIN public.units AS unit ON unit.id = lease.unit_id AND unit.landlord_id = lease.landlord_id
      WHERE lease.id = p_enrollment.lease_id AND lease.landlord_id = p_enrollment.landlord_id
        AND tenant.id = p_enrollment.tenant_id AND tenant.user_id = p_enrollment.renter_id AND tenant.status = 'active'
        AND (unit.building_id IS NULL OR EXISTS (SELECT 1 FROM public.buildings AS building
          WHERE building.id = unit.building_id AND building.landlord_id = lease.landlord_id)));
$$;

CREATE OR REPLACE FUNCTION public.guard_rent_etims_enrollment()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND ROW(OLD.id,OLD.lease_id,OLD.landlord_id,OLD.tenant_id,OLD.renter_id,OLD.account_key,
    OLD.item_key,OLD.active_from,OLD.verified_at) IS DISTINCT FROM ROW(NEW.id,NEW.lease_id,NEW.landlord_id,NEW.tenant_id,
    NEW.renter_id,NEW.account_key,NEW.item_key,NEW.active_from,NEW.verified_at) THEN
    RAISE EXCEPTION 'Retire the prior eTIMS enrollment before changing its reviewed scope.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' OR NEW.enabled THEN
    IF NOT EXISTS (SELECT 1 FROM public.leases AS lease JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
      WHERE lease.id = NEW.lease_id AND lease.landlord_id = NEW.landlord_id AND tenant.id = NEW.tenant_id
        AND tenant.created_by = NEW.landlord_id AND tenant.user_id = NEW.renter_id) THEN
      RAISE EXCEPTION 'The eTIMS enrollment must name the original linked parties.' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NOT NEW.enabled THEN
    NEW.enabled_at := NULL;
  ELSIF TG_OP = 'INSERT' THEN
    NEW.enabled_at := clock_timestamp();
  ELSIF NOT OLD.enabled THEN
    NEW.enabled_at := clock_timestamp();
  ELSE
    NEW.enabled_at := OLD.enabled_at;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_rent_etims_enrollment ON public.rent_etims_enrollments;
CREATE TRIGGER guard_rent_etims_enrollment BEFORE INSERT OR UPDATE ON public.rent_etims_enrollments
  FOR EACH ROW EXECUTE FUNCTION public.guard_rent_etims_enrollment();

CREATE OR REPLACE FUNCTION public.guard_rent_etims_invoice()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF OLD.state = 'issued' OR ROW(OLD.id,OLD.bill_id,OLD.enrollment_id,OLD.lease_id,
    OLD.landlord_id,OLD.tenant_id,OLD.renter_id,OLD.period_start,OLD.bill_issued_at,OLD.amount,
    OLD.currency,OLD.account_key,OLD.item_key,OLD.active_from,OLD.verified_at,OLD.enrollment_enabled_at,OLD.created_at)
    IS DISTINCT FROM ROW(NEW.id,NEW.bill_id,NEW.enrollment_id,NEW.lease_id,NEW.landlord_id,NEW.tenant_id,
    NEW.renter_id,NEW.period_start,NEW.bill_issued_at,NEW.amount,NEW.currency,NEW.account_key,NEW.item_key,
    NEW.active_from,NEW.verified_at,NEW.enrollment_enabled_at,NEW.created_at) THEN
    RAISE EXCEPTION 'The eTIMS invoice snapshot is immutable.' USING ERRCODE = '23514';
  END IF;
  IF OLD.state = 'review' THEN
    IF OLD.submission_started_at IS NULL OR NEW.state <> 'processing' OR NEW.claim_token IS NOT NULL
      OR NEW.check_attempts <> 0 OR NEW.review_reopened_at IS NULL OR NEW.review_reopened_at <= coalesce(OLD.review_reopened_at,OLD.submission_started_at) THEN
      RAISE EXCEPTION 'Only submitted eTIMS invoices can resume a read-only review.' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.review_reopened_at IS DISTINCT FROM OLD.review_reopened_at THEN
    RAISE EXCEPTION 'Open eTIMS evidence cannot reset its recovery window.' USING ERRCODE = '23514';
  END IF;
  IF (OLD.submission_started_at IS NOT NULL AND NEW.submission_started_at IS DISTINCT FROM OLD.submission_started_at)
    OR (OLD.state <> 'queued' AND NEW.state = 'queued') OR (OLD.state = 'processing' AND NEW.state = 'submitting') THEN
    RAISE EXCEPTION 'An eTIMS submission cannot be restarted.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_rent_etims_invoice ON public.rent_etims_invoices;
CREATE TRIGGER guard_rent_etims_invoice BEFORE UPDATE ON public.rent_etims_invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_rent_etims_invoice();

CREATE OR REPLACE FUNCTION public.queue_rent_etims_invoices(p_limit integer DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  now_at constant timestamptz := clock_timestamp();
  today constant date := (now_at AT TIME ZONE 'Africa/Nairobi')::date;
  result jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Choose an eTIMS queue batch from 1 through 200.' USING ERRCODE = '22023';
  END IF;
  WITH ready AS MATERIALIZED (
    SELECT bill.id AS bill_id,enrollment.id AS enrollment_id,bill.lease_id,bill.landlord_id,bill.tenant_id,
      enrollment.renter_id,bill.period_start,bill.issued_at,bill.amount,bill.currency,enrollment.account_key,
      enrollment.item_key,enrollment.active_from,enrollment.verified_at,enrollment.enabled_at
    FROM public.rent_etims_enrollments AS enrollment
    JOIN public.rent_bills AS bill ON bill.lease_id = enrollment.lease_id AND bill.landlord_id = enrollment.landlord_id
      AND bill.tenant_id = enrollment.tenant_id AND bill.currency = 'KES'
    JOIN public.leases AS lease ON lease.id = bill.lease_id AND lease.unit_id = bill.unit_id
    WHERE enrollment.enabled AND public.rent_etims_enrollment_current(enrollment,now_at)
      AND bill.issued_at >= greatest(enrollment.verified_at,enrollment.enabled_at) AND bill.issued_at <= now_at
      AND bill.issued_at >= (enrollment.active_from::timestamp AT TIME ZONE 'Africa/Nairobi')
      AND bill.period_start >= date_trunc('month',enrollment.active_from::timestamp)::date
      AND bill.period_start <= date_trunc('month',today::timestamp)::date
      AND public.rent_bill_matches_lease_dates(lease,bill.period_start,today)
      AND NOT EXISTS (SELECT 1 FROM public.rent_etims_invoices AS invoice WHERE invoice.bill_id = bill.id)
    ORDER BY bill.issued_at,bill.id LIMIT (p_limit+1)
  ), inserted AS (
    INSERT INTO public.rent_etims_invoices (bill_id,enrollment_id,lease_id,landlord_id,tenant_id,renter_id,
      period_start,bill_issued_at,amount,currency,account_key,item_key,active_from,verified_at,enrollment_enabled_at)
    SELECT bill_id,enrollment_id,lease_id,landlord_id,tenant_id,renter_id,period_start,issued_at,amount,currency,
      account_key,item_key,active_from,verified_at,enabled_at FROM ready ORDER BY issued_at,bill_id LIMIT p_limit
    ON CONFLICT (bill_id) DO NOTHING RETURNING id
  )
  SELECT jsonb_build_object('queued',(SELECT count(*) FROM inserted),'remaining',(SELECT count(*) FROM ready) > p_limit)
  INTO result;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_rent_etims_invoices(p_limit integer DEFAULT 12)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  now_at constant timestamptz := clock_timestamp();
  today constant date := (now_at AT TIME ZONE 'Africa/Nairobi')::date;
  lease_until constant timestamptz := now_at + interval '15 minutes';
  invoice public.rent_etims_invoices%ROWTYPE;
  enrollment public.rent_etims_enrollments%ROWTYPE;
  operation text;
  result jsonb := '[]'::jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Choose an eTIMS claim batch from 1 through 50.' USING ERRCODE = '22023';
  END IF;
  FOR invoice IN SELECT job.* FROM public.rent_etims_invoices AS job
    WHERE job.state IN ('queued','submitting','processing') AND job.next_check_at <= now_at
      AND (job.claim_until IS NULL OR job.claim_until <= now_at)
    ORDER BY job.next_check_at,job.id LIMIT p_limit FOR UPDATE SKIP LOCKED
  LOOP
    IF invoice.state = 'queued' THEN
      SELECT * INTO STRICT enrollment FROM public.rent_etims_enrollments WHERE id = invoice.enrollment_id FOR SHARE;
      PERFORM 1 FROM public.tenants WHERE id = invoice.tenant_id FOR SHARE;
      IF public.rent_etims_enrollment_current(enrollment,now_at) IS NOT TRUE
        OR enrollment.enabled_at IS DISTINCT FROM invoice.enrollment_enabled_at OR NOT EXISTS (
        SELECT 1 FROM public.rent_bills AS bill JOIN public.leases AS lease ON lease.id = bill.lease_id
          AND lease.unit_id = bill.unit_id
        WHERE bill.id = invoice.bill_id AND public.rent_bill_matches_lease_dates(lease,bill.period_start,today)
      ) THEN
        UPDATE public.rent_etims_invoices SET state = 'review',review_reason = 'enrollment_changed',updated_at = now_at
        WHERE id = invoice.id;
        CONTINUE;
      END IF;
      operation := 'issue';
      UPDATE public.rent_etims_invoices SET state = 'submitting',submission_started_at = now_at,
        claim_token = gen_random_uuid(),claim_until = lease_until,next_check_at = lease_until,updated_at = now_at
      WHERE id = invoice.id RETURNING * INTO invoice;
    ELSIF invoice.check_attempts >= 8 OR coalesce(invoice.review_reopened_at,invoice.submission_started_at) <= now_at - interval '168 hours' THEN
      UPDATE public.rent_etims_invoices SET state = 'review',review_reason = 'check_exhausted',
        claim_token = NULL,claim_until = NULL,updated_at = now_at WHERE id = invoice.id;
      CONTINUE;
    ELSE
      -- An expired POST claim is ambiguous: check the existing correlation ID.
      -- Disabled or relinked enrollments still reconcile a possible prior POST.
      operation := 'check';
      UPDATE public.rent_etims_invoices SET state = 'processing',check_attempts = check_attempts + 1,
        claim_token = gen_random_uuid(),claim_until = lease_until,next_check_at = lease_until,updated_at = now_at
      WHERE id = invoice.id RETURNING * INTO invoice;
    END IF;
    result := result || jsonb_build_array(jsonb_build_object('id',invoice.id,'token',invoice.claim_token,
      'operation',operation,'account_key',invoice.account_key,'item_key',invoice.item_key,'bill_id',invoice.bill_id,
      'period',to_char(invoice.period_start,'YYYY-MM'),'amount',invoice.amount,'currency',invoice.currency,
      'issued_on',(invoice.bill_issued_at AT TIME ZONE 'Africa/Nairobi')::date));
  END LOOP;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_rent_etims_invoice(p_id uuid,p_token uuid,p_status text,
  p_invoice_number text DEFAULT NULL,p_issued_on date DEFAULT NULL,p_verification_code text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  now_at constant timestamptz := clock_timestamp();
  invoice public.rent_etims_invoices%ROWTYPE;
  new_state text;
  reason text;
  retry_after interval;
BEGIN
  IF p_id IS NULL OR p_token IS NULL OR p_status IS NULL OR p_status NOT IN ('pending','issued','review') THEN RETURN NULL; END IF;
  SELECT * INTO invoice FROM public.rent_etims_invoices WHERE id = p_id AND state IN ('submitting','processing')
    AND claim_token = p_token FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_status = 'issued' THEN
    IF p_invoice_number IS NULL OR p_invoice_number COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9./_:-]{0,119}$'
      OR p_issued_on IS NULL OR NOT isfinite(p_issued_on)
      OR p_issued_on < (invoice.bill_issued_at AT TIME ZONE 'Africa/Nairobi')::date
      OR p_issued_on > (now_at AT TIME ZONE 'Africa/Nairobi')::date
      OR (p_verification_code IS NOT NULL AND p_verification_code COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9./_:-]{0,159}$') THEN
      new_state := 'review'; reason := 'evidence_conflict';
    ELSE
      BEGIN
        UPDATE public.rent_etims_invoices SET state = 'issued',invoice_number = p_invoice_number,issued_on = p_issued_on,
          verification_code = p_verification_code,claim_token = NULL,claim_until = NULL,updated_at = now_at WHERE id = invoice.id;
        RETURN jsonb_build_object('state','issued');
      EXCEPTION WHEN unique_violation THEN
        new_state := 'review'; reason := 'evidence_conflict';
      END;
    END IF;
  ELSIF p_status = 'review' THEN
    new_state := 'review'; reason := 'provider_review';
  ELSIF invoice.check_attempts >= 8 OR coalesce(invoice.review_reopened_at,invoice.submission_started_at) <= now_at - interval '168 hours' THEN
    new_state := 'review'; reason := 'check_exhausted';
  ELSE
    new_state := 'processing';
  END IF;

  retry_after := CASE WHEN invoice.check_attempts < 2 THEN interval '5 minutes'
    WHEN invoice.check_attempts < 4 THEN interval '30 minutes'
    WHEN invoice.check_attempts < 6 THEN interval '4 hours' ELSE interval '24 hours' END;
  UPDATE public.rent_etims_invoices SET state = new_state,review_reason = reason,
    claim_token = NULL,claim_until = NULL,next_check_at = now_at + retry_after,updated_at = now_at WHERE id = invoice.id;
  RETURN jsonb_build_object('state',new_state);
END;
$$;

CREATE OR REPLACE FUNCTION public.recheck_rent_etims_invoice(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  now_at constant timestamptz := clock_timestamp();
BEGIN
  UPDATE public.rent_etims_invoices SET state = 'processing',review_reason = NULL,check_attempts = 0,
    review_reopened_at = now_at,next_check_at = now_at,updated_at = now_at
  WHERE id = p_id AND state = 'review' AND submission_started_at IS NOT NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('state','processing');
END;
$$;

CREATE OR REPLACE FUNCTION public.rent_etims_invoice_unit(p_invoice public.rent_etims_invoices,p_actor_id uuid,p_side text)
RETURNS TABLE (unit_label text) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT unit.unit_number FROM public.rent_bills AS bill
  JOIN public.leases AS lease ON lease.id = bill.lease_id AND lease.id = p_invoice.lease_id
    AND lease.landlord_id = p_invoice.landlord_id AND lease.tenant_id = p_invoice.tenant_id AND lease.unit_id = bill.unit_id
  JOIN public.units AS unit ON unit.id = bill.unit_id AND unit.landlord_id = p_invoice.landlord_id
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = p_invoice.landlord_id
  WHERE bill.id = p_invoice.bill_id AND bill.landlord_id = p_invoice.landlord_id AND bill.tenant_id = p_invoice.tenant_id
    AND public.rent_notice_actor_active(p_actor_id)
    AND ((p_side IN ('landlord','either') AND p_invoice.landlord_id = p_actor_id
        AND EXISTS (SELECT 1 FROM public.user_roles AS role WHERE role.user_id = p_actor_id AND role.role = 'landlord' AND role.is_active))
      OR (p_side IN ('tenant','either') AND p_invoice.renter_id = p_actor_id AND tenant.user_id = p_actor_id));
$$;

CREATE OR REPLACE FUNCTION public.rent_etims_invoice_display(p_invoice public.rent_etims_invoices,p_unit_label text,p_tenant boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT jsonb_build_object('id',p_invoice.id,'bill_id',p_invoice.bill_id,
    'month',to_char(p_invoice.period_start,'YYYY-MM'),'amount',p_invoice.amount,'currency',p_invoice.currency,
    'unit_label',p_unit_label,'state',CASE WHEN p_invoice.state = 'submitting' THEN 'processing' ELSE p_invoice.state END,
    'invoice_number',p_invoice.invoice_number,'issued_on',p_invoice.issued_on,
    'bill_issued_on',(p_invoice.bill_issued_at AT TIME ZONE 'Africa/Nairobi')::date)
    || CASE WHEN p_tenant THEN jsonb_build_object('verification_code',p_invoice.verification_code) ELSE '{}'::jsonb END;
$$;

CREATE OR REPLACE FUNCTION public.rent_etims_invoice_page(p_actor_id uuid,p_side text,p_limit integer,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000 THEN
    RAISE EXCEPTION 'Choose a valid eTIMS invoice page.' USING ERRCODE = '22023';
  END IF;
  WITH scoped AS MATERIALIZED (
    SELECT invoice,unit.unit_label,invoice.period_start,invoice.id
    FROM public.rent_etims_invoices AS invoice
    CROSS JOIN LATERAL public.rent_etims_invoice_unit(invoice,p_actor_id,p_side) AS unit
    WHERE (p_side = 'landlord' AND invoice.landlord_id = p_actor_id) OR (p_side = 'tenant' AND invoice.renter_id = p_actor_id)
  ), page AS (
    SELECT * FROM scoped ORDER BY period_start DESC,id DESC LIMIT p_limit OFFSET p_offset
  )
  SELECT jsonb_build_object('count',(SELECT count(*) FROM scoped),
    'rows',coalesce(jsonb_agg(public.rent_etims_invoice_display(page.invoice,page.unit_label,p_side = 'tenant')
      ORDER BY page.period_start DESC,page.id DESC),'[]'::jsonb)) INTO result FROM page;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_landlord_rent_etims(p_actor_id uuid,p_limit integer DEFAULT 25,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN NULL; END IF;
  RETURN public.rent_etims_invoice_page(p_actor_id,'landlord',p_limit,p_offset) || jsonb_build_object('configured_leases',(
    SELECT count(*) FROM public.rent_etims_enrollments AS enrollment WHERE enrollment.landlord_id = p_actor_id
      AND public.rent_etims_enrollment_current(enrollment,clock_timestamp())));
END;
$$;

CREATE OR REPLACE FUNCTION public.get_tenant_rent_etims(p_actor_id uuid,p_bill_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.rent_etims_invoice_display(invoice,unit.unit_label,true)
  FROM public.rent_etims_invoices AS invoice
  CROSS JOIN LATERAL public.rent_etims_invoice_unit(invoice,p_actor_id,'tenant') AS unit
  WHERE invoice.bill_id = p_bill_id AND invoice.renter_id = p_actor_id;
$$;

CREATE OR REPLACE FUNCTION public.get_tenant_rent_etims_list(p_actor_id uuid,p_limit integer DEFAULT 25,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.rent_etims_invoice_page(p_actor_id,'tenant',p_limit,p_offset) WHERE public.rent_notice_actor_active(p_actor_id);
$$;

CREATE OR REPLACE FUNCTION public.get_rent_etims_document(p_actor_id uuid,p_bill_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object('id',invoice.id,'invoice_number',invoice.invoice_number)
  FROM public.rent_etims_invoices AS invoice
  CROSS JOIN LATERAL public.rent_etims_invoice_unit(invoice,p_actor_id,'either') AS unit
  WHERE invoice.bill_id = p_bill_id AND invoice.state = 'issued';
$$;

REVOKE ALL ON FUNCTION public.rent_etims_enrollment_current(public.rent_etims_enrollments,timestamptz),
  public.guard_rent_etims_enrollment(),public.guard_rent_etims_invoice(),public.queue_rent_etims_invoices(integer),
  public.claim_rent_etims_invoices(integer),public.finish_rent_etims_invoice(uuid,uuid,text,text,date,text),
  public.recheck_rent_etims_invoice(uuid),
  public.rent_etims_invoice_unit(public.rent_etims_invoices,uuid,text),
  public.rent_etims_invoice_display(public.rent_etims_invoices,text,boolean),
  public.rent_etims_invoice_page(uuid,text,integer,integer),public.get_landlord_rent_etims(uuid,integer,integer),
  public.get_tenant_rent_etims(uuid,uuid),public.get_tenant_rent_etims_list(uuid,integer,integer),
  public.get_rent_etims_document(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.queue_rent_etims_invoices(integer),public.claim_rent_etims_invoices(integer),
  public.finish_rent_etims_invoice(uuid,uuid,text,text,date,text),public.get_landlord_rent_etims(uuid,integer,integer),
  public.get_tenant_rent_etims(uuid,uuid),public.get_tenant_rent_etims_list(uuid,integer,integer),
  public.get_rent_etims_document(uuid,uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
