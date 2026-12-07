-- Landlords can review delivery for their rent notices without receiving the
-- destination, provider identifier, renter identity or message contents.
CREATE INDEX IF NOT EXISTS rent_notice_bill_recent
  ON public.rent_notices (bill_id, created_at DESC) WHERE bill_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.get_landlord_rent_notice_delivery(p_actor_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);

  WITH notice_ids AS (
    SELECT notice.id
    FROM public.rent_bills AS bill
    JOIN public.leases AS lease ON lease.id = bill.lease_id AND lease.landlord_id = p_actor_id
    JOIN public.rent_notices AS notice ON notice.bill_id = bill.id
    WHERE bill.landlord_id = p_actor_id AND notice.created_at >= statement_timestamp() - interval '30 days'
    UNION ALL
    SELECT notice.id
    FROM public.tenant_rent_payment_attempts AS attempt
    JOIN public.leases AS lease ON lease.id = attempt.lease_id AND lease.landlord_id = p_actor_id
    JOIN public.rent_notices AS notice ON notice.attempt_id = attempt.id AND notice.bill_id IS NULL
    WHERE attempt.landlord_id = p_actor_id AND notice.created_at >= statement_timestamp() - interval '30 days'
  ), report AS (
    SELECT delivery.channel,
      count(*) FILTER (WHERE delivery.status IN ('pending', 'retry', 'sending')) AS pending,
      count(*) FILTER (WHERE delivery.status = 'accepted') AS accepted,
      count(*) FILTER (WHERE delivery.status = 'delivered') AS delivered,
      count(*) FILTER (WHERE delivery.status IN ('failed', 'bounced', 'complained')) AS unsuccessful,
      count(*) FILTER (WHERE delivery.status = 'unknown') AS unknown,
      count(*) FILTER (WHERE delivery.status = 'suppressed') AS skipped
    FROM notice_ids
    JOIN public.rent_notice_deliveries AS delivery ON delivery.notice_id = notice_ids.id
    GROUP BY delivery.channel
  )
  SELECT jsonb_build_object(
    'updates', (SELECT count(*) FROM notice_ids),
    'channels', (SELECT coalesce(jsonb_agg(to_jsonb(report) ORDER BY report.channel), '[]'::jsonb) FROM report)
  ) INTO result;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_landlord_rent_notice_delivery(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_landlord_rent_notice_delivery(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
