-- Preserve the existing application row policies and make private notes a
-- separate read surface. Keep the field in place for existing records, writes
-- and service-role consumers.
REVOKE SELECT ON public.rental_applications FROM PUBLIC, anon, authenticated;
REVOKE SELECT (landlord_notes) ON public.rental_applications
  FROM PUBLIC, anon, authenticated;

GRANT SELECT (
  id, listing_id, landlord_id, applicant_id, full_name, email, phone,
  occupation, employer, monthly_income, household_size, move_in_date,
  lease_months, message, status, decided_at, created_at, updated_at
) ON public.rental_applications TO authenticated;

-- The view needs its owner's column privilege. The security barrier keeps
-- the explicit owner predicate ahead of caller-provided expressions.
CREATE OR REPLACE VIEW public.rental_application_owner_notes
WITH (security_invoker = false, security_barrier = true) AS
SELECT application.id AS application_id, application.landlord_notes
FROM public.rental_applications AS application
WHERE application.landlord_id = (SELECT auth.uid());

REVOKE ALL ON public.rental_application_owner_notes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.rental_application_owner_notes TO authenticated;

-- The applicant can withdraw an approved application. After withdrawal the
-- owner may still read the record, but can no longer update the decision.
DROP POLICY IF EXISTS rental_applications_update_landlord ON public.rental_applications;
CREATE POLICY rental_applications_update_landlord ON public.rental_applications
  FOR UPDATE TO authenticated
  USING (landlord_id = auth.uid() AND status <> 'withdrawn')
  WITH CHECK (landlord_id = auth.uid() AND status <> 'withdrawn');

NOTIFY pgrst, 'reload schema';
