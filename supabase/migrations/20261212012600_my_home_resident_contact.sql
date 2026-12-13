-- A building owner explicitly publishes a contact for linked current residents.
-- The tenant read surface returns only the name and phone for one exact lease.
BEGIN;

CREATE TABLE IF NOT EXISTS public.building_resident_contacts (
  building_id uuid NOT NULL REFERENCES public.buildings(id) ON DELETE CASCADE,
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100 AND name !~ '[[:cntrl:]]'),
  phone text NOT NULL CHECK (phone ~ '^\+254[1-9][0-9]{8}$'),
  PRIMARY KEY (building_id, landlord_id)
);

ALTER TABLE public.building_resident_contacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.building_resident_contacts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.building_resident_contacts TO authenticated;

DROP POLICY IF EXISTS building_resident_contact_owner ON public.building_resident_contacts;
CREATE POLICY building_resident_contact_owner ON public.building_resident_contacts
  FOR ALL TO authenticated
  USING (
    landlord_id = (SELECT auth.uid()) AND EXISTS (
      SELECT 1 FROM public.buildings b
      WHERE b.id = building_resident_contacts.building_id
        AND b.landlord_id = building_resident_contacts.landlord_id
    )
  )
  WITH CHECK (
    landlord_id = (SELECT auth.uid()) AND EXISTS (
      SELECT 1 FROM public.buildings b
      WHERE b.id = building_resident_contacts.building_id
        AND b.landlord_id = building_resident_contacts.landlord_id
    )
  );

CREATE OR REPLACE FUNCTION public.get_my_home_contact(p_actor_id uuid, p_lease_id uuid)
RETURNS TABLE (name text, phone text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.name, c.phone
  FROM public.leases l
  JOIN public.tenants t ON t.id = l.tenant_id AND t.created_by = l.landlord_id
    AND t.user_id = p_actor_id AND t.status IS DISTINCT FROM 'blacklisted'
  JOIN public.units u ON u.id = l.unit_id AND u.landlord_id = l.landlord_id
  JOIN public.buildings b ON b.id = u.building_id AND b.landlord_id = l.landlord_id
  JOIN public.building_resident_contacts c ON c.building_id = b.id AND c.landlord_id = b.landlord_id
  WHERE l.id = p_lease_id
    AND public.rent_notice_actor_active(p_actor_id)
    AND l.status = 'active'
    AND l.start_date <= (pg_catalog.statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date
    AND (l.end_date IS NULL OR l.end_date >= (pg_catalog.statement_timestamp() AT TIME ZONE 'Africa/Nairobi')::date);
$$;

REVOKE ALL ON FUNCTION public.get_my_home_contact(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_home_contact(uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
