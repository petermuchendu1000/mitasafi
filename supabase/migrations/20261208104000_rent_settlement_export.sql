CREATE OR REPLACE FUNCTION public.export_landlord_rent_settlements(p_actor_id uuid,p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF NOT public.landlord_rent_settlement_month_valid(p_month) THEN
    RAISE EXCEPTION 'Choose a valid rent settlement month.' USING ERRCODE = '22023';
  END IF;

  WITH report_rows AS MATERIALIZED (
    SELECT 'payment'::text AS record_type, collection.attempt_id AS record_id, collection.paid_on AS activity_on,
      collection.paid_on, collection.period AS rent_month, collection.receipt, collection.amount, collection.currency,
      NULL::text AS source_kind, collection.bank_posted_on, collection.paybill_posted_on,
      CASE WHEN collection.needs_attention THEN 'review_required' ELSE 'confirmed' END AS status,
      EXISTS (SELECT 1 FROM public.rent_settlement_snapshot_payments AS member
        WHERE member.landlord_id = p_actor_id AND member.month = p_month
          AND member.attempt_id = collection.attempt_id) AS included_in_snapshot
    FROM public.landlord_rent_settlement_collection_rows(p_actor_id,p_month) AS collection
    UNION ALL
    SELECT 'statement_entry', evidence.entry_id, evidence.posted_on, receipt.paid_on,
      CASE WHEN receipt.attempt_id IS NOT NULL THEN to_char(make_date(receipt.period_year,receipt.period_month,1),'YYYY-MM') END,
      receipt.receipt, evidence.amount, evidence.currency, evidence.source_kind,
      CASE WHEN evidence.source_kind = 'bank' THEN evidence.posted_on END,
      CASE WHEN evidence.source_kind = 'paybill' THEN evidence.posted_on END,
      coalesce(evidence.reason, CASE WHEN evidence.attempt_id IS NOT NULL THEN 'matched' ELSE 'awaiting_match' END),
      NULL::boolean
    FROM public.landlord_rent_settlement_feed_rows(p_actor_id,p_month) AS evidence
    LEFT JOIN public.tenant_rent_receipts AS receipt ON receipt.attempt_id = evidence.attempt_id
    ORDER BY activity_on, record_type, record_id LIMIT 20001
  )
  SELECT CASE WHEN count(*) > 20000 THEN jsonb_build_object('too_large',true) ELSE
    jsonb_build_object('month',p_month,'rows',coalesce(jsonb_agg(to_jsonb(report_rows)
      ORDER BY activity_on, record_type, record_id), '[]'::jsonb)) END
  INTO result FROM report_rows;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.export_landlord_rent_settlements(uuid,date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.export_landlord_rent_settlements(uuid,date) TO service_role;

NOTIFY pgrst, 'reload schema';
