-- Domestic rental-income preparation groups received cash by civil payment date.
-- Receipts corroborate ledger rows. Bills, tax documents, payment credits and
-- settlement entries do not become additional collections.
CREATE INDEX IF NOT EXISTS landlord_erits_rent_cash_month
  ON public.payments (lease_id,payment_date,id) WHERE payment_type = 'rent';
CREATE INDEX IF NOT EXISTS landlord_erits_confirmed_mpesa_receipt
  ON public.payments (public.landlord_rent_receipt(coalesce(mpesa_receipt,reference_number)),lease_id,id)
  WHERE payment_type = 'rent' AND payment_method = 'mpesa' AND status = 'confirmed';

CREATE OR REPLACE FUNCTION public.landlord_erits_properties(p_actor_id uuid)
RETURNS TABLE (property_key text,property_label text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT 'building:' || building.id,left(coalesce(nullif(btrim(building.name),''),'Building'),200)
  FROM public.buildings AS building WHERE building.landlord_id = p_actor_id
  UNION ALL
  SELECT 'unit:' || unit.id,left(coalesce(nullif(btrim(unit.unit_number),''),'Unit'),200)
  FROM public.units AS unit WHERE unit.landlord_id = p_actor_id AND unit.building_id IS NULL;
$$;

CREATE OR REPLACE FUNCTION public.landlord_erits_collection_rows(
  p_actor_id uuid,p_month date,p_scope text DEFAULT NULL
)
RETURNS TABLE (
  id uuid,received_on date,period text,property_key text,property_label text,unit_label text,
  amount numeric,source text,needs_review boolean,included boolean,currency_basis text,exclusion_reason text
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH ledger AS (
    SELECT payment.id,payment.lease_id,payment.payment_date,payment.amount,payment.status,payment.payment_method,
      CASE WHEN payment.period_year BETWEEN 2000 AND 9999 AND payment.period_month BETWEEN 1 AND 12
        THEN make_date(payment.period_year,payment.period_month,1) END AS rent_month,
      lease.tenant_id,
      unit.id AS unit_id,unit.currency AS unit_currency,
      left(coalesce(nullif(btrim(unit.unit_number),''),'Unit'),200) AS unit_label,
      CASE WHEN building.id IS NOT NULL THEN 'building:' || building.id
        WHEN unit.building_id IS NULL AND unit.id IS NOT NULL THEN 'unit:' || unit.id END AS property_key,
      CASE WHEN building.id IS NOT NULL THEN left(coalesce(nullif(btrim(building.name),''),'Building'),200)
        WHEN unit.building_id IS NULL AND unit.id IS NOT NULL
          THEN left(coalesce(nullif(btrim(unit.unit_number),''),'Unit'),200) END AS property_label,
      public.landlord_rent_receipt(coalesce(payment.mpesa_receipt,payment.reference_number)) AS receipt_code
    FROM public.leases AS lease
    JOIN public.payments AS payment ON payment.lease_id = lease.id AND payment.payment_type = 'rent'
    LEFT JOIN public.units AS unit ON unit.id = lease.unit_id AND unit.landlord_id = p_actor_id
    LEFT JOIN public.buildings AS building ON building.id = unit.building_id AND building.landlord_id = p_actor_id
    WHERE lease.landlord_id = p_actor_id AND payment.payment_date >= p_month
      AND payment.payment_date < (p_month + interval '1 month')::date
  ), evidence AS (
    SELECT ledger.*,proof.attempt_id,
      coalesce(attempt.landlord_id = p_actor_id AND attempt.lease_id = ledger.lease_id
        AND attempt.payment_id = ledger.id AND attempt.provider_transaction_id IS NOT NULL
        AND ledger.payment_method = 'mpesa' AND proof.amount = ledger.amount
        AND proof.paid_on = ledger.payment_date AND proof.receipt = ledger.receipt_code
        AND make_date(proof.period_year,proof.period_month,1) = ledger.rent_month
        AND (proof.bill_id IS NULL OR (proof.bill_id = bill.id AND bill.landlord_id = p_actor_id
          AND bill.tenant_id = ledger.tenant_id AND bill.unit_id = ledger.unit_id)),false) AS proof_matches,
      proof.currency AS proof_currency,
      bill.id AS bill_id,bill.currency AS bill_currency,
      coalesce(bill.landlord_id = p_actor_id AND bill.tenant_id = ledger.tenant_id AND bill.unit_id = ledger.unit_id,false) AS bill_matches,
      -- A later bill's currency cannot establish which currency an earlier manual receipt used.
      (bill.issued_at AT TIME ZONE 'Africa/Nairobi')::date <= ledger.payment_date AS bill_precedes_cash,
      attempt.review_reason IS NOT NULL OR (attempt.id IS NOT NULL
        AND public.rent_credit_reversal_submitted(attempt.id)) AS provider_review,
      -- A legacy receipt can be duplicated across properties or cash months.
      -- The original verified settlement identifies one row; otherwise the
      -- matching rows are ambiguous and cannot be admitted as confirmed cash.
      (ledger.payment_method = 'mpesa' AND ledger.status = 'confirmed' AND ledger.receipt_code IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.payments AS duplicate
          JOIN public.leases AS same_owner ON same_owner.id = duplicate.lease_id AND same_owner.landlord_id = p_actor_id
          WHERE duplicate.id <> ledger.id AND duplicate.payment_type = 'rent'
            AND duplicate.payment_method = 'mpesa' AND duplicate.status = 'confirmed'
            AND public.landlord_rent_receipt(coalesce(duplicate.mpesa_receipt,duplicate.reference_number)) = ledger.receipt_code
        )) AS duplicated_receipt
    FROM ledger
    LEFT JOIN public.rent_bills AS bill ON bill.lease_id = ledger.lease_id AND bill.period_start = ledger.rent_month
    LEFT JOIN public.tenant_rent_receipts AS proof ON proof.payment_id = ledger.id
    LEFT JOIN public.tenant_rent_payment_attempts AS attempt ON attempt.id = proof.attempt_id AND attempt.landlord_id = p_actor_id
    WHERE p_scope IS NULL OR ledger.property_key = p_scope
  ), classified AS (
    SELECT evidence.*,
      CASE WHEN proof_matches THEN proof_currency
        WHEN attempt_id IS NOT NULL THEN NULL
        WHEN bill_matches AND bill_precedes_cash THEN bill_currency
        WHEN bill_id IS NOT NULL AND NOT bill_matches THEN NULL
        WHEN rent_month IS NOT NULL THEN upper(btrim(unit_currency)) END AS evidence_currency,
      CASE WHEN proof_matches THEN 'palpluss'
        WHEN attempt_id IS NOT NULL THEN NULL
        WHEN bill_matches AND bill_precedes_cash THEN 'bill'
        WHEN bill_id IS NOT NULL AND NOT bill_matches THEN NULL
        WHEN rent_month IS NOT NULL AND unit_currency IS NOT NULL THEN 'legacy_unit' END AS basis
    FROM evidence
  ), reviewed AS (
    SELECT classified.*,
      CASE WHEN status IS DISTINCT FROM 'confirmed' THEN 'unresolved'
        WHEN property_key IS NULL THEN 'property_mismatch'
        WHEN payment_date > (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date THEN 'future_date'
        WHEN NOT (amount > 0 AND amount < 'Infinity'::numeric) THEN 'invalid_amount'
        WHEN attempt_id IS NOT NULL AND NOT proof_matches THEN 'proof_mismatch'
        WHEN duplicated_receipt AND NOT proof_matches THEN 'duplicate_receipt'
        WHEN evidence_currency IS NULL OR evidence_currency COLLATE "C" !~ '^[A-Z]{3}$' THEN 'unknown_currency'
        WHEN evidence_currency <> 'KES' THEN 'non_kes' END AS reason
    FROM classified
  )
  SELECT id,payment_date,to_char(rent_month,'YYYY-MM'),property_key,property_label,unit_label,amount,
    CASE WHEN proof_matches THEN 'palpluss' ELSE 'ledger' END,
    coalesce(basis = 'legacy_unit' OR provider_review OR duplicated_receipt,false),reason IS NULL,basis,reason
  FROM reviewed;
$$;

CREATE OR REPLACE FUNCTION public.landlord_erits_collection_report(
  p_actor_id uuid,p_month date,p_limit integer,p_offset integer,p_scope text,p_export boolean
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF NOT public.landlord_rent_settlement_month_valid(p_month) OR p_month > DATE '2099-12-01'
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000
  THEN
    RAISE EXCEPTION 'Choose a valid reporting month and page.' USING ERRCODE = '22023';
  END IF;
  IF p_scope IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.landlord_erits_properties(p_actor_id) AS property WHERE property.property_key = p_scope
  ) THEN RETURN NULL; END IF;

  WITH portfolio AS MATERIALIZED (
    SELECT * FROM public.landlord_erits_properties(p_actor_id)
  ), all_cash AS MATERIALIZED (
    SELECT * FROM public.landlord_erits_collection_rows(p_actor_id,p_month)
  ), scoped AS MATERIALIZED (
    SELECT * FROM all_cash WHERE p_scope IS NULL OR property_key = p_scope
  ), totals AS (
    SELECT count(*) FILTER (WHERE included) AS count,
      coalesce(sum(amount) FILTER (WHERE included),0) AS received,
      coalesce(sum(amount) FILTER (WHERE included AND source = 'palpluss'),0) AS palpluss,
      coalesce(sum(amount) FILTER (WHERE included AND source = 'ledger'),0) AS ledger,
      count(*) FILTER (WHERE included AND needs_review) AS flagged,
      count(*) FILTER (WHERE NOT included AND exclusion_reason <> 'unresolved') AS excluded,
      count(*) FILTER (WHERE exclusion_reason = 'unresolved') AS unresolved
    FROM scoped
  ), property_totals AS (
    SELECT property_key,sum(amount) AS received,count(*) AS count,count(*) FILTER (WHERE needs_review) AS flagged
    FROM all_cash WHERE included GROUP BY property_key
  ), properties AS (
    SELECT portfolio.property_key AS key,portfolio.property_label AS label,coalesce(property_totals.received,0) AS received,
      coalesce(property_totals.count,0) AS count,coalesce(property_totals.flagged,0) AS flagged
    FROM portfolio LEFT JOIN property_totals USING (property_key)
  )
  SELECT CASE WHEN p_export AND totals.count > 20000 THEN jsonb_build_object('too_large',true)
    ELSE jsonb_build_object('month',p_month,'scope',p_scope,'count',totals.count,'totals',to_jsonb(totals) - 'count',
      'properties',coalesce((SELECT jsonb_agg(to_jsonb(properties) ORDER BY properties.label,properties.key)
        FROM properties),'[]'::jsonb),
      'rows',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY page.received_on DESC,page.id DESC) FROM (
        SELECT id,received_on,period,property_label,unit_label,amount,source,needs_review,currency_basis
        FROM scoped WHERE included ORDER BY received_on DESC,id DESC
        LIMIT CASE WHEN p_export THEN 20000 ELSE p_limit END OFFSET p_offset
      ) AS page),'[]'::jsonb))
    END INTO result FROM totals;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_landlord_erits_collections(
  p_actor_id uuid,p_month date,p_limit integer DEFAULT 25,p_offset integer DEFAULT 0,p_scope text DEFAULT NULL
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.landlord_erits_collection_report(p_actor_id,p_month,p_limit,p_offset,p_scope,false);
$$;

CREATE OR REPLACE FUNCTION public.export_landlord_erits_collections(
  p_actor_id uuid,p_month date,p_scope text DEFAULT NULL
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.landlord_erits_collection_report(p_actor_id,p_month,100,0,p_scope,true);
$$;

REVOKE ALL ON FUNCTION public.landlord_erits_properties(uuid),
  public.landlord_erits_collection_rows(uuid,date,text),
  public.landlord_erits_collection_report(uuid,date,integer,integer,text,boolean),
  public.get_landlord_erits_collections(uuid,date,integer,integer,text),
  public.export_landlord_erits_collections(uuid,date,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_landlord_erits_collections(uuid,date,integer,integer,text),
  public.export_landlord_erits_collections(uuid,date,text) TO service_role;

NOTIFY pgrst, 'reload schema';
