-- Receipt dates belong to collections. Statement posting dates belong to
-- destination evidence. Report both views without double-counting the cash.
CREATE INDEX IF NOT EXISTS tenant_rent_receipt_paid_on ON public.tenant_rent_receipts (paid_on,attempt_id);

DO $install$
BEGIN
  IF to_regprocedure('public.landlord_rent_settlement_snapshot(uuid,date)') IS NULL THEN
    CREATE FUNCTION public.landlord_rent_settlement_snapshot(p_actor_id uuid,p_month date)
    RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS 'SELECT NULL::jsonb';
  END IF;
END;
$install$;

CREATE OR REPLACE FUNCTION public.landlord_rent_settlement_month_valid(p_month date)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT coalesce(p_month BETWEEN DATE '2000-01-01'
    AND date_trunc('month',statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date
    AND extract(day FROM p_month) = 1,false);
$$;

CREATE OR REPLACE FUNCTION public.landlord_rent_settlement_collection_rows(p_actor_id uuid,p_month date)
RETURNS TABLE (attempt_id uuid,paid_on date,period text,amount numeric,receipt text,currency text,
  bank_posted_on date,paybill_posted_on date,needs_attention boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT attempt.id, proof.paid_on, to_char(make_date(proof.period_year,proof.period_month,1),'YYYY-MM'),
    proof.amount, proof.receipt, proof.currency, bank.posted_on, paybill.posted_on,
    attempt.review_reason IS NOT NULL OR public.rent_credit_reversal_submitted(attempt.id)
      OR EXISTS (SELECT 1 FROM public.rent_settlement_entry_conflicts AS conflict
        WHERE conflict.entry_id IN (bank.id,paybill.id))
      OR ((bank.posted_on IS NULL) AND proof.paid_on <= (statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date - 3
        AND EXISTS (SELECT 1 FROM public.rent_settlement_sources AS source
          WHERE source.landlord_id = p_actor_id AND source.channel_id = attempt.channel_id AND source.kind = 'bank'
            AND source.enabled AND source.verified_at <= statement_timestamp() AND source.accept_from <= proof.paid_on))
  FROM public.tenant_rent_payment_attempts AS attempt
  JOIN public.leases AS lease ON lease.id = attempt.lease_id AND lease.landlord_id = p_actor_id
  JOIN public.tenant_rent_receipts AS proof ON proof.attempt_id = attempt.id AND proof.currency = 'KES'
  LEFT JOIN public.rent_settlement_matches AS bank_match ON bank_match.attempt_id = attempt.id AND bank_match.source_kind = 'bank'
  LEFT JOIN public.rent_settlement_entries AS bank ON bank.id = bank_match.entry_id
  LEFT JOIN public.rent_settlement_matches AS paybill_match ON paybill_match.attempt_id = attempt.id AND paybill_match.source_kind = 'paybill'
  LEFT JOIN public.rent_settlement_entries AS paybill ON paybill.id = paybill_match.entry_id
  WHERE attempt.landlord_id = p_actor_id AND attempt.status = 'paid'
    AND proof.paid_on >= p_month AND proof.paid_on < (p_month + interval '1 month')::date;
$$;

CREATE OR REPLACE FUNCTION public.landlord_rent_settlement_feed_rows(p_actor_id uuid,p_month date)
RETURNS TABLE (entry_id uuid,posted_on date,amount numeric,currency text,source_kind text,
  source_label text,attempt_id uuid,reason text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT evidence.id,evidence.posted_on,evidence.amount,evidence.currency,source.kind,source.label,
    CASE WHEN lease.id IS NOT NULL THEN matched.attempt_id END,
    CASE WHEN conflict.entry_id IS NOT NULL THEN 'provider_id_conflict'
      WHEN review.reason = 'receipt_out_of_scope' OR (matched.entry_id IS NOT NULL AND lease.id IS NULL) THEN 'unmatched_receipt'
      ELSE review.reason END
  FROM public.rent_settlement_sources AS source
  JOIN public.rent_settlement_entries AS evidence ON evidence.source_id = source.id
  LEFT JOIN public.rent_settlement_matches AS matched ON matched.entry_id = evidence.id
  LEFT JOIN public.tenant_rent_payment_attempts AS attempt ON attempt.id = matched.attempt_id AND attempt.landlord_id = p_actor_id
  LEFT JOIN public.leases AS lease ON lease.id = attempt.lease_id AND lease.landlord_id = p_actor_id
  LEFT JOIN public.rent_settlement_entry_review AS review ON review.entry_id = evidence.id
  LEFT JOIN public.rent_settlement_entry_conflicts AS conflict ON conflict.entry_id = evidence.id
  WHERE source.landlord_id = p_actor_id AND evidence.currency = 'KES'
    AND evidence.posted_on >= p_month AND evidence.posted_on < (p_month + interval '1 month')::date;
$$;

CREATE OR REPLACE FUNCTION public.get_landlord_rent_settlements(
  p_actor_id uuid,p_month date,p_limit integer DEFAULT 25,p_offset integer DEFAULT 0
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  report jsonb;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF NOT public.landlord_rent_settlement_month_valid(p_month) OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
    OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000 THEN
    RAISE EXCEPTION 'Choose a valid reporting month and page.' USING ERRCODE = '22023';
  END IF;
  WITH collected AS MATERIALIZED (SELECT * FROM public.landlord_rent_settlement_collection_rows(p_actor_id,p_month)),
    posted AS MATERIALIZED (SELECT * FROM public.landlord_rent_settlement_feed_rows(p_actor_id,p_month)),
    totals AS (
      SELECT count(*) AS payments,coalesce(sum(amount),0) AS collected,
        count(bank_posted_on) AS bank_matches,coalesce(sum(amount) FILTER (WHERE bank_posted_on IS NOT NULL),0) AS bank_amount,
        count(paybill_posted_on) AS paybill_matches,coalesce(sum(amount) FILTER (WHERE paybill_posted_on IS NOT NULL),0) AS paybill_amount,
        count(*) FILTER (WHERE needs_attention) AS needs_attention FROM collected
    ), source_totals AS (
      SELECT count(*) FILTER (WHERE kind = 'bank') AS bank,count(*) FILTER (WHERE kind = 'paybill') AS paybill
      FROM public.rent_settlement_sources WHERE landlord_id = p_actor_id AND enabled AND verified_at <= statement_timestamp()
    ), feed_totals AS (
      SELECT count(*) FILTER (WHERE source_kind = 'bank' AND attempt_id IS NOT NULL AND reason IS NULL) AS bank_matched,
        coalesce(sum(amount) FILTER (WHERE source_kind = 'bank' AND attempt_id IS NOT NULL AND reason IS NULL),0) AS bank_matched_amount,
        count(*) FILTER (WHERE source_kind = 'paybill' AND attempt_id IS NOT NULL AND reason IS NULL) AS paybill_matched,
        coalesce(sum(amount) FILTER (WHERE source_kind = 'paybill' AND attempt_id IS NOT NULL AND reason IS NULL),0) AS paybill_matched_amount,
        count(*) FILTER (WHERE attempt_id IS NULL) AS unmatched,
        count(*) FILTER (WHERE reason IS NOT NULL) AS exceptions FROM posted
    ), page AS (
      SELECT * FROM collected ORDER BY paid_on DESC,attempt_id DESC LIMIT p_limit OFFSET p_offset
    ), exception_page AS (
      SELECT entry_id,posted_on,amount,currency,source_kind,reason FROM posted
      WHERE reason IS NOT NULL ORDER BY posted_on DESC,entry_id DESC LIMIT 10
    )
  SELECT jsonb_build_object('month',p_month,'totals',to_jsonb(totals),'sources',to_jsonb(source_totals),
    'feed',to_jsonb(feed_totals),'snapshot',public.landlord_rent_settlement_snapshot(p_actor_id,p_month),
    'rows',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY paid_on DESC,attempt_id DESC) FROM page),'[]'::jsonb),
    'exceptions',coalesce((SELECT jsonb_agg(to_jsonb(exception_page) ORDER BY posted_on DESC,entry_id DESC) FROM exception_page),'[]'::jsonb),
    'count',totals.payments) INTO report
  FROM totals CROSS JOIN source_totals CROSS JOIN feed_totals;
  RETURN report;
END;
$$;

REVOKE ALL ON FUNCTION public.landlord_rent_settlement_snapshot(uuid,date),public.landlord_rent_settlement_month_valid(date),
  public.landlord_rent_settlement_collection_rows(uuid,date),public.landlord_rent_settlement_feed_rows(uuid,date),
  public.get_landlord_rent_settlements(uuid,date,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_landlord_rent_settlements(uuid,date,integer,integer) TO service_role;

NOTIFY pgrst, 'reload schema';
