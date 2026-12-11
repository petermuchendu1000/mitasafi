-- Report only database readiness for one reviewed lease. This function does
-- not reserve a fiscal document, call a connector, or expose issuer details.
CREATE OR REPLACE FUNCTION public.inspect_rent_etims_pilot_lease(p_lease_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH active_enrollment AS MATERIALIZED (
    SELECT enrollment AS configuration FROM public.rent_etims_enrollments AS enrollment
    WHERE enrollment.lease_id = p_lease_id AND enrollment.enabled
  ), current_enrollment AS MATERIALIZED (
    SELECT (configuration).id FROM active_enrollment
    WHERE public.rent_etims_enrollment_current(configuration,statement_timestamp())
  )
  SELECT jsonb_build_object(
    'outcome', CASE WHEN EXISTS (SELECT 1 FROM current_enrollment) THEN 'eligible'
      WHEN EXISTS (SELECT 1 FROM active_enrollment) THEN 'ineligible' ELSE 'not_enrolled' END,
    'credit_notes_eligible', EXISTS (
      SELECT 1
      FROM current_enrollment AS approved
      JOIN public.rent_etims_invoices AS invoice
        ON invoice.enrollment_id = approved.id AND invoice.lease_id = p_lease_id
      CROSS JOIN LATERAL public.rent_etims_invoice_unit(invoice,invoice.landlord_id,'landlord') AS unit
      CROSS JOIN LATERAL public.rent_etims_credit_note_room(invoice) AS room
      WHERE public.rent_etims_credit_note_window(invoice,(statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date)
        AND public.rent_etims_credit_note_approved(invoice,statement_timestamp())
        AND room.remaining > 0 AND NOT room.reserved
    )
  );
$$;

REVOKE ALL ON FUNCTION public.inspect_rent_etims_pilot_lease(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.inspect_rent_etims_pilot_lease(uuid) TO service_role;
NOTIFY pgrst, 'reload schema';
