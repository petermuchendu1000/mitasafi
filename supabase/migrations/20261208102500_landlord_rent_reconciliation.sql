-- Pasted messages are landlord-provided receipt details. Staging one does not
-- confirm money arrived or write the rent ledger. Keep prior records intact.
ALTER TABLE public.mpesa_inbox ADD COLUMN IF NOT EXISTS receipt_date date;

CREATE INDEX IF NOT EXISTS rent_normalized_mpesa_receipt
  ON public.payments (upper(btrim(mpesa_receipt))) WHERE payment_method = 'mpesa' AND mpesa_receipt IS NOT NULL;
CREATE INDEX IF NOT EXISTS rent_legacy_mpesa_reference
  ON public.payments (upper(btrim(reference_number))) WHERE payment_method = 'mpesa' AND mpesa_receipt IS NULL;

CREATE OR REPLACE FUNCTION public.landlord_rent_receipt(p_receipt text)
RETURNS text
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path = ''
AS $$
  SELECT CASE WHEN btrim(p_receipt) COLLATE "C" ~ '^[A-Za-z0-9]{10}$'
    AND btrim(p_receipt) COLLATE "C" ~ '[A-Za-z]' THEN upper(btrim(p_receipt) COLLATE "C") END;
$$;

CREATE OR REPLACE FUNCTION public.require_landlord_rent_actor(p_actor_id uuid)
RETURNS void
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF NOT public.admin_audit_live_profile(p_actor_id) OR NOT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_actor_id AND role = 'landlord' AND is_active IS TRUE
  ) THEN RAISE EXCEPTION 'Landlord access required.' USING ERRCODE = '42501'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.landlord_rent_receipt_candidates(p_actor_id uuid, p_receipt text)
RETURNS SETOF public.payments
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT payment.* FROM public.payments AS payment
  JOIN public.leases AS lease ON lease.id = payment.lease_id AND lease.landlord_id = p_actor_id
  WHERE payment.payment_method = 'mpesa' AND (
    upper(btrim(payment.mpesa_receipt)) = p_receipt
    OR (payment.mpesa_receipt IS NULL AND upper(btrim(payment.reference_number)) = p_receipt)
  )
  ORDER BY payment.id LIMIT 2;
$$;

CREATE OR REPLACE FUNCTION public.import_landlord_mpesa_rent(
  p_actor_id uuid, p_receipt text, p_amount numeric, p_receipt_date date DEFAULT NULL,
  p_bill_ref text DEFAULT NULL, p_phone text DEFAULT NULL, p_payer_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  receipt text := public.landlord_rent_receipt(p_receipt);
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  entry public.mpesa_inbox%ROWTYPE;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF receipt IS NULL OR p_amount IS NULL OR p_amount::text IN ('NaN', 'Infinity', '-Infinity')
    OR p_amount <= 0 OR p_amount > 10000000 OR p_amount <> round(p_amount, 2)
    OR (p_receipt_date IS NOT NULL AND (NOT isfinite(p_receipt_date) OR p_receipt_date NOT BETWEEN date '2007-03-01' AND today))
    OR length(p_bill_ref) > 120 OR length(p_phone) > 20 OR length(p_payer_name) > 120 THEN
    RAISE EXCEPTION 'Enter valid M-Pesa receipt details.' USING ERRCODE = '22023';
  END IF;

  -- Same order everywhere: receipt lock, then inbox row, then lease when needed.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_actor_id::text || ':' || receipt, 9042701));
  SELECT * INTO entry FROM public.mpesa_inbox AS inbox
  WHERE inbox.landlord_id = p_actor_id AND upper(btrim(inbox.trans_id)) = receipt;
  IF FOUND THEN
    RETURN jsonb_build_object('outcome', CASE WHEN entry.trans_amount <> p_amount OR
      (entry.receipt_date IS NOT NULL AND p_receipt_date IS NOT NULL AND entry.receipt_date <> p_receipt_date)
      THEN 'conflict' ELSE 'duplicate' END, 'inbox_id', entry.id, 'payment_id', NULL);
  END IF;

  INSERT INTO public.mpesa_inbox (landlord_id, trans_id, trans_amount, receipt_date, bill_ref, payer_name, source, status)
  VALUES (p_actor_id, receipt, p_amount, p_receipt_date, NULLIF(btrim(p_bill_ref), ''),
    NULLIF(btrim(p_payer_name), ''), 'pasted', 'unmatched') RETURNING * INTO entry;
  RETURN jsonb_build_object('outcome', 'staged', 'inbox_id', entry.id, 'payment_id', NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.act_on_landlord_mpesa_rent(
  p_actor_id uuid, p_inbox_id uuid, p_action text, p_lease_id uuid DEFAULT NULL,
  p_paid_on date DEFAULT NULL, p_period_year integer DEFAULT NULL, p_period_month integer DEFAULT NULL,
  p_verified boolean DEFAULT false, p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  receipt text;
  entry public.mpesa_inbox%ROWTYPE;
  lease public.leases%ROWTYPE;
  receipt_payment public.payments%ROWTYPE;
  target_lease_id uuid;
  candidate_ids uuid[];
  period_start date;
  payment_id uuid;
  outcome text;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF p_inbox_id IS NULL OR p_action IS NULL OR p_action NOT IN ('assign', 'link_existing', 'ignore', 'reopen')
    OR length(p_reason) > 200 OR (p_action IN ('assign', 'link_existing') AND p_verified IS NOT TRUE) THEN
    RAISE EXCEPTION 'Confirm the receipt and choose a valid action.' USING ERRCODE = '22023';
  END IF;
  IF p_action = 'assign' AND (p_lease_id IS NULL OR p_paid_on IS NULL OR NOT isfinite(p_paid_on)
    OR p_paid_on NOT BETWEEN date '2007-03-01' AND today OR p_period_year IS NULL OR p_period_month IS NULL
    OR p_period_year NOT BETWEEN 2007 AND 2100
    OR p_period_month NOT BETWEEN 1 AND 12) THEN
    RAISE EXCEPTION 'Choose the lease, payment date and rent month.' USING ERRCODE = '22023';
  END IF;

  SELECT upper(btrim(inbox.trans_id)) INTO receipt FROM public.mpesa_inbox AS inbox
  WHERE inbox.id = p_inbox_id AND inbox.landlord_id = p_actor_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unavailable', 'inbox_id', NULL, 'payment_id', NULL); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_actor_id::text || ':' || receipt, 9042701));
  SELECT * INTO entry FROM public.mpesa_inbox AS inbox
  WHERE inbox.id = p_inbox_id AND inbox.landlord_id = p_actor_id AND upper(btrim(inbox.trans_id)) = receipt FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unavailable', 'inbox_id', NULL, 'payment_id', NULL); END IF;

  IF p_action IN ('ignore', 'reopen') THEN
    IF entry.status = 'matched' OR entry.matched_payment_id IS NOT NULL OR entry.matched_lease_id IS NOT NULL THEN
      outcome := 'conflict';
    ELSIF p_action = 'ignore' THEN
      UPDATE public.mpesa_inbox SET status = 'ignored', match_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'Set aside by you.')
      WHERE id = entry.id AND status = 'unmatched';
      outcome := 'ignored';
    ELSE
      UPDATE public.mpesa_inbox SET status = 'unmatched', match_reason = 'Reopened for review.'
      WHERE id = entry.id AND status = 'ignored';
      outcome := 'reopened';
    END IF;
    RETURN jsonb_build_object('outcome', outcome, 'inbox_id', entry.id, 'payment_id', NULL);
  END IF;

  IF entry.status = 'ignored' OR public.landlord_rent_receipt(receipt) IS NULL THEN
    RETURN jsonb_build_object('outcome', 'conflict', 'inbox_id', entry.id, 'payment_id', NULL);
  END IF;
  SELECT array_agg(candidate.id) INTO candidate_ids
  FROM public.landlord_rent_receipt_candidates(p_actor_id, receipt) AS candidate;
  IF cardinality(candidate_ids) = 1 THEN
    SELECT * INTO receipt_payment FROM public.payments WHERE id = candidate_ids[1] FOR UPDATE;
  END IF;

  IF entry.status = 'matched' THEN
    IF receipt_payment.id IS NOT NULL AND receipt_payment.id = entry.matched_payment_id
      AND receipt_payment.lease_id = entry.matched_lease_id AND receipt_payment.status = 'confirmed'
      AND receipt_payment.payment_type = 'rent' AND receipt_payment.amount = entry.trans_amount
      AND (entry.receipt_date IS NULL OR receipt_payment.payment_date = entry.receipt_date)
      AND (p_action <> 'assign' OR (receipt_payment.lease_id = p_lease_id AND receipt_payment.payment_date = p_paid_on
        AND receipt_payment.period_year = p_period_year AND receipt_payment.period_month = p_period_month)) THEN
      RETURN jsonb_build_object('outcome', 'already_matched', 'inbox_id', entry.id, 'payment_id', receipt_payment.id);
    END IF;
    RETURN jsonb_build_object('outcome', 'conflict', 'inbox_id', entry.id, 'payment_id', NULL);
  END IF;
  IF entry.matched_payment_id IS NOT NULL OR entry.matched_lease_id IS NOT NULL THEN
    RETURN jsonb_build_object('outcome', 'conflict', 'inbox_id', entry.id, 'payment_id', NULL);
  END IF;

  IF p_action = 'link_existing' THEN
    IF receipt_payment.id IS NULL OR receipt_payment.status IS DISTINCT FROM 'confirmed'
      OR receipt_payment.payment_type <> 'rent' OR receipt_payment.amount <> entry.trans_amount
      OR (entry.receipt_date IS NOT NULL AND receipt_payment.payment_date <> entry.receipt_date)
      OR EXISTS (SELECT 1 FROM public.mpesa_inbox WHERE matched_payment_id = receipt_payment.id AND id <> entry.id) THEN
      RETURN jsonb_build_object('outcome', 'conflict', 'inbox_id', entry.id, 'payment_id', NULL);
    END IF;
    target_lease_id := receipt_payment.lease_id;
  ELSE
    IF candidate_ids IS NOT NULL THEN
      RETURN jsonb_build_object('outcome', 'conflict', 'inbox_id', entry.id, 'payment_id', NULL);
    END IF;
    IF entry.receipt_date IS NOT NULL AND entry.receipt_date <> p_paid_on THEN
      RETURN jsonb_build_object('outcome', 'date_conflict', 'inbox_id', entry.id, 'payment_id', NULL);
    END IF;
    target_lease_id := p_lease_id;
  END IF;

  SELECT owned.* INTO lease FROM public.leases AS owned
  JOIN public.units AS unit ON unit.id = owned.unit_id AND unit.landlord_id = p_actor_id
  WHERE owned.id = target_lease_id AND owned.landlord_id = p_actor_id
    AND upper(btrim(unit.currency)) = 'KES'
    AND (p_action <> 'assign' OR owned.status IN ('active', 'pending_signature', 'expired', 'terminated', 'renewed'))
    AND (unit.building_id IS NULL OR EXISTS (SELECT 1 FROM public.buildings AS building
      WHERE building.id = unit.building_id AND building.landlord_id = p_actor_id))
  FOR UPDATE OF owned;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unavailable', 'inbox_id', entry.id, 'payment_id', NULL); END IF;

  IF p_action = 'assign' THEN
    period_start := make_date(p_period_year, p_period_month, 1);
    IF lease.start_date >= period_start + interval '1 month' OR lease.end_date < period_start THEN
      RETURN jsonb_build_object('outcome', 'outside_lease', 'inbox_id', entry.id, 'payment_id', NULL);
    END IF;
    INSERT INTO public.payments (lease_id, amount, payment_type, payment_method, payment_date, period_year, period_month,
      mpesa_receipt, mpesa_phone, mpesa_name, reference_number, status, confirmed_at, confirmed_by, auto_matched)
    VALUES (lease.id, entry.trans_amount, 'rent', 'mpesa', p_paid_on, p_period_year, p_period_month,
      receipt, entry.msisdn, entry.payer_name, entry.bill_ref, 'confirmed', statement_timestamp(), p_actor_id, false)
    RETURNING id INTO payment_id;
    outcome := 'posted';
  ELSE
    payment_id := receipt_payment.id;
    outcome := 'linked';
  END IF;

  UPDATE public.mpesa_inbox SET status = 'matched', matched_lease_id = lease.id, matched_payment_id = payment_id,
    matched_by = p_actor_id, matched_at = statement_timestamp(), match_reason = CASE outcome
      WHEN 'posted' THEN 'Confirmed and posted by you.' ELSE 'Linked to a recorded payment.' END
  WHERE id = entry.id;
  RETURN jsonb_build_object('outcome', outcome, 'inbox_id', entry.id, 'payment_id', payment_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_landlord_rent_payment(
  p_actor_id uuid, p_lease_id uuid, p_amount numeric, p_payment_type text, p_payment_method text, p_payment_date date,
  p_period_year integer DEFAULT NULL, p_period_month integer DEFAULT NULL, p_reference text DEFAULT NULL,
  p_notes text DEFAULT NULL, p_receipt text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date;
  receipt text := public.landlord_rent_receipt(p_receipt);
  needs_period boolean := p_payment_type IN ('rent', 'service_charge', 'water', 'electricity', 'late_fee');
  existing public.payments%ROWTYPE;
  candidate_ids uuid[];
  payment_id uuid;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF p_lease_id IS NULL OR p_amount IS NULL OR p_amount::text IN ('NaN', 'Infinity', '-Infinity')
    OR p_amount <= 0 OR p_amount > 10000000 OR p_amount <> round(p_amount, 2)
    OR p_payment_type IS NULL OR p_payment_type NOT IN ('rent', 'service_charge', 'water', 'electricity',
      'late_fee', 'repair_deduction', 'other', 'deposit', 'deposit_refund')
    OR p_payment_method IS NULL OR p_payment_method NOT IN ('mpesa', 'bank', 'cash', 'cheque', 'other')
    OR p_payment_date IS NULL OR NOT isfinite(p_payment_date) OR p_payment_date > today
    OR EXTRACT(YEAR FROM p_payment_date) < EXTRACT(YEAR FROM today) - 20
    OR (needs_period AND (p_period_year IS NULL OR p_period_month IS NULL OR p_period_month NOT BETWEEN 1 AND 12
      OR p_period_year NOT BETWEEN EXTRACT(YEAR FROM today)::integer - 20 AND EXTRACT(YEAR FROM today)::integer + 2))
    OR (NOT needs_period AND (p_period_year IS NOT NULL OR p_period_month IS NOT NULL))
    OR length(p_reference) > 60 OR length(p_notes) > 2000
    OR (p_receipt IS NOT NULL AND (receipt IS NULL OR p_payment_method <> 'mpesa'))
    OR (p_payment_method = 'mpesa' AND p_payment_type = 'rent' AND receipt IS NULL) THEN
    RAISE EXCEPTION 'Enter valid payment, date, period and receipt details.' USING ERRCODE = '22023';
  END IF;

  -- Older manual writes may have stored a genuine receipt as the reference.
  IF p_payment_method = 'mpesa' AND receipt IS NULL THEN receipt := public.landlord_rent_receipt(p_reference); END IF;
  IF receipt IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_actor_id::text || ':' || receipt, 9042701));
  END IF;

  PERFORM 1 FROM public.leases AS lease JOIN public.units AS unit ON unit.id = lease.unit_id AND unit.landlord_id = p_actor_id
  WHERE lease.id = p_lease_id AND lease.landlord_id = p_actor_id
    AND (unit.building_id IS NULL OR EXISTS (SELECT 1 FROM public.buildings AS building
      WHERE building.id = unit.building_id AND building.landlord_id = p_actor_id))
  FOR UPDATE OF lease;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unavailable', 'payment_id', NULL); END IF;

  IF receipt IS NOT NULL THEN
    SELECT array_agg(candidate.id) INTO candidate_ids FROM public.landlord_rent_receipt_candidates(p_actor_id, receipt) AS candidate;
    IF cardinality(candidate_ids) = 1 THEN
      SELECT * INTO existing FROM public.payments WHERE id = candidate_ids[1] FOR UPDATE;
      IF existing.lease_id = p_lease_id AND existing.amount = p_amount AND existing.payment_type = p_payment_type
        AND existing.status = 'confirmed' AND existing.payment_date = p_payment_date
        AND existing.period_year IS NOT DISTINCT FROM p_period_year AND existing.period_month IS NOT DISTINCT FROM p_period_month THEN
        RETURN jsonb_build_object('outcome', 'duplicate', 'payment_id', existing.id);
      END IF;
    END IF;
    IF candidate_ids IS NOT NULL OR EXISTS (SELECT 1 FROM public.mpesa_inbox AS inbox
      WHERE inbox.landlord_id = p_actor_id AND upper(btrim(inbox.trans_id)) = receipt
        AND (inbox.status <> 'ignored' OR inbox.matched_lease_id IS NOT NULL OR inbox.matched_payment_id IS NOT NULL)) THEN
      RETURN jsonb_build_object('outcome', 'conflict', 'payment_id', NULL);
    END IF;
  END IF;

  INSERT INTO public.payments (lease_id, amount, payment_type, payment_method, payment_date, period_year, period_month,
    mpesa_receipt, reference_number, notes, status, confirmed_at, confirmed_by, auto_matched)
  VALUES (p_lease_id, p_amount, p_payment_type, p_payment_method, p_payment_date, p_period_year, p_period_month,
    receipt, NULLIF(btrim(p_reference), ''), NULLIF(btrim(p_notes), ''), 'confirmed', statement_timestamp(), p_actor_id, false)
  RETURNING id INTO payment_id;
  RETURN jsonb_build_object('outcome', 'recorded', 'payment_id', payment_id);
END;
$$;

-- The queue can explain when a recorded receipt exists without returning its
-- amount, payer, notes or any other payment fields. Posting repeats the checks.
CREATE OR REPLACE FUNCTION public.find_landlord_mpesa_rent_matches(p_actor_id uuid, p_inbox_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF p_inbox_ids IS NULL OR cardinality(p_inbox_ids) > 30 THEN
    RAISE EXCEPTION 'Choose up to 30 receipt entries.' USING ERRCODE = '22023';
  END IF;
  WITH candidate_sets AS (
    SELECT inbox.id, inbox.trans_amount, inbox.receipt_date, code.receipt,
      peers.ids, peers.candidate_count
    FROM public.mpesa_inbox AS inbox
    CROSS JOIN LATERAL (SELECT public.landlord_rent_receipt(inbox.trans_id) AS receipt) AS code
    CROSS JOIN LATERAL (SELECT array_agg(candidate.id) AS ids, count(*) AS candidate_count
      FROM public.landlord_rent_receipt_candidates(p_actor_id, code.receipt) AS candidate) AS peers
    WHERE inbox.id = ANY(p_inbox_ids) AND inbox.landlord_id = p_actor_id AND inbox.status = 'unmatched'
  ), assessed AS (
    SELECT candidate.id AS inbox_id, payment.lease_id, payment.payment_date, payment.period_year, payment.period_month,
      CASE WHEN candidate.receipt IS NULL THEN 'conflict'
        WHEN candidate.candidate_count = 0 THEN 'none'
        WHEN payment.id IS NOT NULL AND payment.status = 'confirmed' AND payment.payment_type = 'rent'
          AND payment.amount = candidate.trans_amount AND (candidate.receipt_date IS NULL OR payment.payment_date = candidate.receipt_date)
          AND unit.id IS NOT NULL AND upper(btrim(unit.currency)) = 'KES'
          AND (unit.building_id IS NULL OR EXISTS (SELECT 1 FROM public.buildings AS building
            WHERE building.id = unit.building_id AND building.landlord_id = p_actor_id))
          AND NOT EXISTS (SELECT 1 FROM public.mpesa_inbox AS linked
            WHERE linked.matched_payment_id = payment.id AND linked.id <> candidate.id) THEN 'exact'
        ELSE 'conflict' END AS outcome
    FROM candidate_sets AS candidate LEFT JOIN public.payments AS payment ON candidate.candidate_count = 1 AND payment.id = candidate.ids[1]
    LEFT JOIN public.leases AS lease ON lease.id = payment.lease_id AND lease.landlord_id = p_actor_id
    LEFT JOIN public.units AS unit ON unit.id = lease.unit_id AND unit.landlord_id = p_actor_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('inbox_id', inbox_id, 'outcome', outcome,
    'lease_id', CASE WHEN outcome = 'exact' THEN lease_id END,
    'payment_date', CASE WHEN outcome = 'exact' THEN payment_date END,
    'period_year', CASE WHEN outcome = 'exact' THEN period_year END,
    'period_month', CASE WHEN outcome = 'exact' THEN period_month END) ORDER BY inbox_id), '[]'::jsonb)
  INTO result FROM assessed;
  RETURN result;
END;
$$;

-- The old inbox used column grants. Revoke the column privileges as well as
-- table privileges so no direct write can bypass receipt locking or decisions.
DO $grants$
DECLARE columns text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ') INTO columns FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'mpesa_inbox';
  EXECUTE format('REVOKE INSERT (%1$s), UPDATE (%1$s) ON public.mpesa_inbox FROM PUBLIC, anon, authenticated, service_role', columns);
END;
$grants$;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.mpesa_inbox, public.payments FROM PUBLIC, anon, authenticated, service_role;

-- A staged confirmation has no building scope, so invoice access for staff
-- cannot confer access to the raw landlord-wide receipt queue.
DROP POLICY IF EXISTS mpesa_inbox_staff_read ON public.mpesa_inbox;
DROP POLICY IF EXISTS mpesa_inbox_landlord_all ON public.mpesa_inbox;
DROP POLICY IF EXISTS mpesa_inbox_owner_read ON public.mpesa_inbox;
CREATE POLICY mpesa_inbox_owner_read ON public.mpesa_inbox FOR SELECT TO authenticated
  USING (landlord_id = auth.uid() AND public.current_user_has_role('landlord'));

REVOKE ALL ON FUNCTION public.landlord_rent_receipt(text), public.require_landlord_rent_actor(uuid),
  public.landlord_rent_receipt_candidates(uuid, text),
  public.import_landlord_mpesa_rent(uuid, text, numeric, date, text, text, text),
  public.act_on_landlord_mpesa_rent(uuid, uuid, text, uuid, date, integer, integer, boolean, text),
  public.record_landlord_rent_payment(uuid, uuid, numeric, text, text, date, integer, integer, text, text, text),
  public.find_landlord_mpesa_rent_matches(uuid, uuid[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.import_landlord_mpesa_rent(uuid, text, numeric, date, text, text, text),
  public.act_on_landlord_mpesa_rent(uuid, uuid, text, uuid, date, integer, integer, boolean, text),
  public.record_landlord_rent_payment(uuid, uuid, numeric, text, text, date, integer, integer, text, text, text),
  public.find_landlord_mpesa_rent_matches(uuid, uuid[]) TO service_role;

NOTIFY pgrst, 'reload schema';
