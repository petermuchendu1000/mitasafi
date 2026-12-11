-- Expose the selected funding source status without claiming or posting a refund.
CREATE OR REPLACE FUNCTION public.inspect_lease_deposit_refund_pilot_source(p_merchant_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_merchant_id IS NULL OR p_merchant_id = '00000000-0000-0000-0000-000000000000'::uuid THEN 'invalid_scope'
    WHEN EXISTS (
      SELECT 1
      FROM public.lease_deposit_refund_sources AS source
      WHERE source.merchant_id = p_merchant_id
        AND source.status = 'active'
        AND source.verified_at <= statement_timestamp()
        AND public.lease_deposit_refund_landlord_eligible(source.landlord_id)
    ) THEN 'eligible'
    WHEN EXISTS (
      SELECT 1
      FROM public.lease_deposit_refund_sources AS source
      WHERE source.merchant_id = p_merchant_id
    ) THEN 'ineligible'
    ELSE 'not_enrolled'
  END;
$$;

REVOKE ALL ON FUNCTION public.inspect_lease_deposit_refund_pilot_source(uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.inspect_lease_deposit_refund_pilot_source(uuid)
  TO service_role;
NOTIFY pgrst,'reload schema';
