-- Private operational observations are independent of posted payment evidence.
CREATE INDEX IF NOT EXISTS lease_deposit_refund_checks_review
  ON public.lease_deposit_refund_checks(last_checked_at DESC,authorization_id)
  WHERE unresolved_observation = 'review' AND last_checked_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.get_admin_lease_deposit_refund_monitoring(
  p_actor_id uuid,p_statement_id uuid DEFAULT NULL,p_offset integer DEFAULT 0
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  PERFORM public.require_lease_deposit_refund_admin(p_actor_id);
  IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000
  THEN RAISE EXCEPTION 'Choose a valid refund monitoring page.' USING ERRCODE = '22023'; END IF;

  WITH observations AS (
    SELECT permit.id AS authorization_id,permit.statement_id,permit.amount,permit.currency,
      'returned'::text AS state,proof.recorded_at AS observed_at
    FROM public.lease_deposit_refund_returned_attempts AS proof
    JOIN public.lease_deposit_refund_authorizations AS permit ON permit.id = proof.authorization_id
    WHERE p_statement_id IS NULL OR proof.statement_id = p_statement_id
    UNION ALL
    SELECT permit.id,permit.statement_id,permit.amount,permit.currency,'review',check_row.last_checked_at
    FROM public.lease_deposit_refund_checks AS check_row
    JOIN public.lease_deposit_refund_authorizations AS permit ON permit.id = check_row.authorization_id
    WHERE check_row.unresolved_observation = 'review' AND check_row.last_checked_at IS NOT NULL
      AND (p_statement_id IS NULL OR permit.statement_id = p_statement_id)
      AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_refund_returned_attempts AS proof
        WHERE proof.authorization_id = permit.id)
  ), page AS (
    SELECT authorization_id,statement_id,public.lease_deposit_refund_reference(authorization_id) AS reference,
      amount,currency,state,observed_at
    FROM observations ORDER BY observed_at DESC,authorization_id DESC LIMIT 25 OFFSET p_offset
  )
  SELECT jsonb_build_object('count',(SELECT count(*) FROM observations),
    'rows',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY observed_at DESC,authorization_id DESC) FROM page),'[]'::jsonb))
    INTO result;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_lease_deposit_refund_monitoring(uuid,uuid,integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_lease_deposit_refund_monitoring(uuid,uuid,integer) TO service_role;
NOTIFY pgrst,'reload schema';
