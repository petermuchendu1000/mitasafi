-- Operators see only the evidence necessary to investigate a payout.
CREATE OR REPLACE FUNCTION public.get_admin_lease_deposit_refund_evidence(
  p_actor_id uuid,p_statement_id uuid DEFAULT NULL,p_offset integer DEFAULT 0
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  PERFORM public.require_lease_deposit_refund_admin(p_actor_id);
  IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000
  THEN RAISE EXCEPTION 'Choose a valid evidence page.' USING ERRCODE = '22023'; END IF;
  WITH matches AS MATERIALIZED (
    SELECT event.id,event.statement_id,event.transaction_id,event.status,event.rationale,
      event.occurred_at,event.reversal_applied,permit.amount,permit.currency,
      public.lease_deposit_refund_reference(event.authorization_id) AS reference
    FROM public.lease_deposit_refund_evidence_events AS event
    JOIN public.lease_deposit_refund_authorizations AS permit ON permit.id = event.authorization_id
    WHERE event.decision = 'review' AND (p_statement_id IS NULL OR event.statement_id = p_statement_id)
  ), page AS (
    SELECT * FROM matches ORDER BY occurred_at DESC,id DESC LIMIT 25 OFFSET p_offset
  )
  SELECT jsonb_build_object('count',(SELECT count(*) FROM matches),'rows',
    coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY occurred_at DESC,id DESC) FROM page),'[]'::jsonb))
    INTO result;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_lease_deposit_refund_evidence(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_lease_deposit_refund_evidence(uuid,uuid,integer) TO service_role;
NOTIFY pgrst, 'reload schema';
