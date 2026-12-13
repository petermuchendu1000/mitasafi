INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('lease-agreements', 'lease-agreements', false, 8388608, ARRAY['application/pdf'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 8388608,
  allowed_mime_types = ARRAY['application/pdf'];

-- A broad permissive storage policy must never expose agreements through the
-- public Storage API. The agreement route checks the lease before using Storage.
DROP POLICY IF EXISTS lease_agreements_no_client_objects ON storage.objects;
CREATE POLICY lease_agreements_no_client_objects ON storage.objects
  AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING (bucket_id IS DISTINCT FROM 'lease-agreements')
  WITH CHECK (bucket_id IS DISTINCT FROM 'lease-agreements');

CREATE SCHEMA IF NOT EXISTS lease_agreements_private;
REVOKE ALL ON SCHEMA lease_agreements_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS lease_agreements_private.documents (
  lease_id uuid PRIMARY KEY REFERENCES public.leases(id) ON DELETE CASCADE,
  landlord_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  object_id uuid NOT NULL,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE lease_agreements_private.documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON lease_agreements_private.documents FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION lease_agreements_private.read_path(
  p_actor_id uuid,
  p_lease_id uuid
)
RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $read$
  SELECT document.lease_id::text || '/' || document.object_id::text || '.pdf'
  FROM lease_agreements_private.documents AS document
  JOIN public.leases AS lease ON lease.id = document.lease_id
    AND lease.landlord_id = document.landlord_id AND lease.tenant_id = document.tenant_id
    AND lease.unit_id = document.unit_id
  JOIN public.units AS unit ON unit.id = lease.unit_id AND unit.landlord_id = lease.landlord_id
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = lease.landlord_id
  WHERE document.lease_id = p_lease_id
    AND public.rent_notice_actor_active(p_actor_id)
    AND (
      (lease.landlord_id = p_actor_id AND public.tenant_account_owner_active(p_actor_id))
      OR (
        tenant.user_id = p_actor_id
        AND tenant.status IS DISTINCT FROM 'blacklisted'
        AND lease.status IN ('pending_signature', 'active', 'expired', 'terminated', 'renewed')
      )
    );
$read$;
REVOKE ALL ON FUNCTION lease_agreements_private.read_path(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.list_shared_lease_agreements(p_actor_id uuid, p_lease_ids uuid[])
RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $list$
  SELECT coalesce(array_agg(DISTINCT requested.lease_id), ARRAY[]::uuid[])
  FROM unnest(p_lease_ids[1:250]) AS requested(lease_id)
  WHERE lease_agreements_private.read_path(p_actor_id, requested.lease_id) IS NOT NULL;
$list$;

CREATE OR REPLACE FUNCTION public.list_owned_lease_agreement_revisions(p_actor_id uuid, p_lease_ids uuid[])
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $list$
  SELECT coalesce(jsonb_object_agg(document.lease_id::text, document.revision), '{}'::jsonb)
  FROM lease_agreements_private.documents AS document
  WHERE document.landlord_id = p_actor_id
    AND public.tenant_account_owner_active(p_actor_id)
    AND document.lease_id = ANY (p_lease_ids[1:250])
    AND lease_agreements_private.read_path(p_actor_id, document.lease_id) IS NOT NULL;
$list$;

CREATE OR REPLACE FUNCTION public.get_private_lease_agreement(p_actor_id uuid, p_lease_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $get$
  SELECT lease_agreements_private.read_path(p_actor_id, p_lease_id);
$get$;

CREATE OR REPLACE FUNCTION public.share_private_lease_agreement(
  p_actor_id uuid,
  p_lease_id uuid,
  p_tenant_id uuid,
  p_unit_id uuid,
  p_object_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $share$
DECLARE
  previous_object_id uuid;
  shared_revision uuid;
  new_path text := p_lease_id::text || '/' || p_object_id::text || '.pdf';
BEGIN
  PERFORM 1
  FROM public.leases AS lease
  JOIN public.units AS unit ON unit.id = lease.unit_id AND unit.landlord_id = lease.landlord_id
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = lease.landlord_id
  WHERE lease.id = p_lease_id AND lease.landlord_id = p_actor_id
    AND lease.tenant_id = p_tenant_id AND lease.unit_id = p_unit_id
    AND public.tenant_account_owner_active(p_actor_id) AND public.rent_notice_actor_active(p_actor_id)
  FOR UPDATE OF lease;
  IF NOT FOUND THEN RETURN '{"status":"not_found"}'::jsonb; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM storage.objects AS object
    WHERE object.bucket_id = 'lease-agreements' AND object.name = new_path
  ) THEN RETURN '{"status":"missing_upload"}'::jsonb; END IF;

  SELECT document.object_id, document.revision INTO previous_object_id, shared_revision
  FROM lease_agreements_private.documents AS document WHERE document.lease_id = p_lease_id;

  IF previous_object_id IS DISTINCT FROM p_object_id THEN
    INSERT INTO lease_agreements_private.documents (lease_id, landlord_id, tenant_id, unit_id, object_id)
    VALUES (p_lease_id, p_actor_id, p_tenant_id, p_unit_id, p_object_id)
    ON CONFLICT (lease_id) DO UPDATE SET landlord_id = EXCLUDED.landlord_id,
      tenant_id = EXCLUDED.tenant_id, unit_id = EXCLUDED.unit_id,
      object_id = EXCLUDED.object_id, revision = EXCLUDED.revision, uploaded_at = now()
    RETURNING revision INTO shared_revision;
  END IF;

  RETURN jsonb_build_object('status', 'shared', 'revision', shared_revision, 'previous_path',
    CASE WHEN previous_object_id IS DISTINCT FROM p_object_id
      THEN p_lease_id::text || '/' || previous_object_id::text || '.pdf'
    END);
END;
$share$;

CREATE OR REPLACE FUNCTION public.stop_private_lease_agreement(
  p_actor_id uuid,
  p_lease_id uuid,
  p_revision uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $stop$
DECLARE
  owned_lease public.leases%ROWTYPE;
  retired_object uuid;
  current_revision uuid;
BEGIN
  SELECT lease.* INTO owned_lease FROM public.leases AS lease
  JOIN public.units AS unit ON unit.id = lease.unit_id AND unit.landlord_id = lease.landlord_id
  JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id AND tenant.created_by = lease.landlord_id
  WHERE lease.id = p_lease_id AND lease.landlord_id = p_actor_id
    AND public.tenant_account_owner_active(p_actor_id)
  FOR UPDATE OF lease;
  IF NOT FOUND THEN RETURN '{"status":"not_found"}'::jsonb; END IF;

  SELECT document.revision INTO current_revision
  FROM lease_agreements_private.documents AS document
  WHERE document.lease_id = p_lease_id AND document.landlord_id = p_actor_id
    AND document.tenant_id = owned_lease.tenant_id AND document.unit_id = owned_lease.unit_id;
  IF FOUND THEN
    IF current_revision IS DISTINCT FROM p_revision THEN RETURN '{"status":"changed"}'::jsonb; END IF;
    DELETE FROM lease_agreements_private.documents WHERE lease_id = p_lease_id
    RETURNING object_id INTO retired_object;
  END IF;

  RETURN jsonb_build_object('status', 'stopped', 'previous_path',
    p_lease_id::text || '/' || retired_object::text || '.pdf');
END;
$stop$;

REVOKE ALL ON FUNCTION public.list_shared_lease_agreements(uuid, uuid[]),
  public.list_owned_lease_agreement_revisions(uuid, uuid[]), public.get_private_lease_agreement(uuid, uuid),
  public.share_private_lease_agreement(uuid, uuid, uuid, uuid, uuid),
  public.stop_private_lease_agreement(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_shared_lease_agreements(uuid, uuid[]),
  public.list_owned_lease_agreement_revisions(uuid, uuid[]), public.get_private_lease_agreement(uuid, uuid),
  public.share_private_lease_agreement(uuid, uuid, uuid, uuid, uuid),
  public.stop_private_lease_agreement(uuid, uuid, uuid) TO service_role;
