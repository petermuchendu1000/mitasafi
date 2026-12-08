-- A reviewed merchant records the operator's evidence of ownership and funding.
-- It does not establish a balance, provision a credential or enable a payout.
CREATE TABLE IF NOT EXISTS public.lease_deposit_refund_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  merchant_id uuid NOT NULL,
  previous_id uuid REFERENCES public.lease_deposit_refund_sources(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  verification_reference text NOT NULL CHECK (verification_reference COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'
    AND verification_reference COLLATE "C" !~* '^(pp_(live|test)_|whsec_)'),
  verified_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(verified_at)),
  suspended_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  suspended_at timestamptz CHECK (isfinite(suspended_at) AND suspended_at >= verified_at),
  CHECK ((status = 'suspended') = (suspended_at IS NOT NULL AND suspended_by IS NOT NULL)),
  CHECK ((suspended_at IS NULL) = (suspended_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS lease_deposit_one_refund_source ON public.lease_deposit_refund_sources(landlord_id)
  WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS lease_deposit_one_active_merchant ON public.lease_deposit_refund_sources(merchant_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS lease_deposit_source_owner_history
  ON public.lease_deposit_refund_sources(landlord_id,verified_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS lease_deposit_source_merchant_history
  ON public.lease_deposit_refund_sources(merchant_id,landlord_id);
ALTER TABLE public.lease_deposit_refund_sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_deposit_refund_sources FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.guard_lease_deposit_refund_source()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'active' AND NEW.status = 'suspended'
    AND (to_jsonb(OLD)-ARRAY['status','suspended_at','suspended_by'])
      = (to_jsonb(NEW)-ARRAY['status','suspended_at','suspended_by']) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Refund sender evidence is immutable.' USING ERRCODE = '23514';
END;
$$;
DROP TRIGGER IF EXISTS guard_lease_deposit_refund_source ON public.lease_deposit_refund_sources;
CREATE TRIGGER guard_lease_deposit_refund_source BEFORE UPDATE OR DELETE ON public.lease_deposit_refund_sources
  FOR EACH ROW EXECUTE FUNCTION public.guard_lease_deposit_refund_source();

CREATE OR REPLACE FUNCTION public.require_lease_deposit_refund_admin(p_actor_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF NOT public.rent_notice_actor_active(p_actor_id) OR NOT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_actor_id AND role = 'admin' AND is_active IS TRUE
  ) THEN RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_landlord_eligible(p_landlord_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT public.rent_notice_actor_active(p_landlord_id) AND EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = p_landlord_id AND role = 'landlord' AND is_active IS TRUE);
$$;

CREATE OR REPLACE FUNCTION public.get_lease_deposit_refund_sources(
  p_actor_id uuid,p_landlord_id uuid DEFAULT NULL,p_offset integer DEFAULT 0
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  result jsonb;
BEGIN
  PERFORM public.require_lease_deposit_refund_admin(p_actor_id);
  IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000
  THEN RAISE EXCEPTION 'Choose a valid refund sender page.' USING ERRCODE = '22023'; END IF;
  WITH scoped AS (
    SELECT source.id,source.landlord_id,
      left(coalesce(nullif(btrim(profile.full_name),''),'Landlord'),200) AS landlord_label,
      source.merchant_id,source.status,source.verification_reference,source.verified_at,source.suspended_at
    FROM public.lease_deposit_refund_sources AS source JOIN public.profiles AS profile ON profile.id = source.landlord_id
    WHERE source.landlord_id = p_landlord_id OR (p_landlord_id IS NULL AND source.id = (
      SELECT newest.id FROM public.lease_deposit_refund_sources AS newest WHERE newest.landlord_id = source.landlord_id
      ORDER BY newest.verified_at DESC,newest.id DESC LIMIT 1))
  ), page AS (
    SELECT * FROM scoped ORDER BY verified_at DESC,id DESC LIMIT 25 OFFSET p_offset
  ), landlord AS (
    SELECT profile.id,left(coalesce(nullif(btrim(profile.full_name),''),'Landlord'),200) AS label,
      public.lease_deposit_refund_landlord_eligible(profile.id) AS eligible
    FROM public.profiles AS profile WHERE profile.id = p_landlord_id
      AND (public.lease_deposit_refund_landlord_eligible(profile.id) OR EXISTS (SELECT 1 FROM scoped))
  )
  SELECT jsonb_build_object('count',(SELECT count(*) FROM scoped),
    'rows',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY verified_at DESC,id DESC) FROM page),'[]'::jsonb),
    'landlord',(SELECT to_jsonb(landlord) FROM landlord)) INTO result;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_lease_deposit_refund_source(
  p_actor_id uuid,p_landlord_id uuid,p_merchant_id uuid,p_action text,
  p_expected_source_id uuid DEFAULT NULL,p_verification_reference text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  latest public.lease_deposit_refund_sources%ROWTYPE;
  new_id uuid;
BEGIN
  PERFORM public.require_lease_deposit_refund_admin(p_actor_id);
  IF p_landlord_id IS NULL OR p_merchant_id IS NULL OR p_merchant_id = '00000000-0000-0000-0000-000000000000'::uuid
    OR p_action IS NULL OR p_action NOT IN ('verify','suspend')
    OR (p_action = 'verify' AND (p_verification_reference IS NULL
      OR p_verification_reference COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'
      OR p_verification_reference COLLATE "C" ~* '^(pp_(live|test)_|whsec_)'))
  THEN RETURN jsonb_build_object('outcome','invalid'); END IF;
  PERFORM 1 FROM public.profiles WHERE id = p_landlord_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_merchant_id::text,262121056));
  SELECT * INTO latest FROM public.lease_deposit_refund_sources WHERE landlord_id = p_landlord_id
  ORDER BY verified_at DESC,id DESC LIMIT 1;
  IF p_action = 'suspend' THEN
    IF latest.id IS NULL OR latest.id IS DISTINCT FROM p_expected_source_id OR latest.merchant_id <> p_merchant_id
    THEN RETURN jsonb_build_object('outcome','conflict'); END IF;
    IF latest.status = 'suspended' THEN RETURN jsonb_build_object('outcome','duplicate','id',latest.id); END IF;
    UPDATE public.lease_deposit_refund_sources SET status = 'suspended',suspended_by = p_actor_id,suspended_at = clock_timestamp()
    WHERE id = latest.id;
    INSERT INTO public.audit_log(user_id,user_role,action,entity_type,entity_id,details)
    VALUES (p_actor_id,'admin','deposit_refund_source_suspended','deposit_refund_source',latest.id,
      jsonb_build_object('previous_status','active','new_status','suspended'));
    RETURN jsonb_build_object('outcome','suspended','id',latest.id);
  END IF;
  IF NOT public.lease_deposit_refund_landlord_eligible(p_landlord_id) THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF latest.status = 'active' AND latest.merchant_id = p_merchant_id AND latest.verification_reference = p_verification_reference
    AND (latest.id = p_expected_source_id OR latest.previous_id IS NOT DISTINCT FROM p_expected_source_id)
  THEN RETURN jsonb_build_object('outcome','duplicate','id',latest.id); END IF;
  IF latest.id IS DISTINCT FROM p_expected_source_id OR latest.status = 'active'
    OR EXISTS (SELECT 1 FROM public.lease_deposit_refund_sources
      WHERE merchant_id = p_merchant_id AND landlord_id <> p_landlord_id)
  THEN RETURN jsonb_build_object('outcome','conflict'); END IF;

  INSERT INTO public.lease_deposit_refund_sources(landlord_id,merchant_id,previous_id,verification_reference,verified_by)
  VALUES (p_landlord_id,p_merchant_id,latest.id,p_verification_reference,p_actor_id) RETURNING id INTO new_id;
  INSERT INTO public.audit_log(user_id,user_role,action,entity_type,entity_id,details)
  VALUES (p_actor_id,'admin','deposit_refund_source_verified','deposit_refund_source',new_id,jsonb_build_object('new_status','active'));
  RETURN jsonb_build_object('outcome','verified','id',new_id);
END;
$$;

REVOKE ALL ON FUNCTION public.guard_lease_deposit_refund_source(),public.require_lease_deposit_refund_admin(uuid),
  public.lease_deposit_refund_landlord_eligible(uuid),public.get_lease_deposit_refund_sources(uuid,uuid,integer),
  public.review_lease_deposit_refund_source(uuid,uuid,uuid,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_lease_deposit_refund_sources(uuid,uuid,integer),
  public.review_lease_deposit_refund_source(uuid,uuid,uuid,text,uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
