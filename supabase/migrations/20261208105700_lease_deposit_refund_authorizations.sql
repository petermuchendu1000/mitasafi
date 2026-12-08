-- These permissions are preparatory. There is no dispatch or payment posting.
CREATE TABLE IF NOT EXISTS public.lease_deposit_refund_token_key (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  secret bytea NOT NULL CHECK (octet_length(secret) = 32)
);
INSERT INTO public.lease_deposit_refund_token_key(secret)
VALUES (extensions.gen_random_bytes(32)) ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.lease_deposit_refund_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_id uuid NOT NULL REFERENCES public.lease_move_out_statements(id) ON DELETE RESTRICT,
  renter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  contact_digest bytea NOT NULL CHECK (octet_length(contact_digest) = 32),
  last4 text NOT NULL CHECK (last4 COLLATE "C" ~ '^[0-9]{4}$'),
  confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS lease_deposit_consents_recent
  ON public.lease_deposit_refund_consents(statement_id,confirmed_at DESC,id DESC);

CREATE TABLE IF NOT EXISTS public.lease_deposit_refund_authorizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  statement_id uuid NOT NULL REFERENCES public.lease_move_out_statements(id) ON DELETE RESTRICT,
  lease_id uuid NOT NULL REFERENCES public.leases(id) ON DELETE RESTRICT,
  renter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  landlord_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  source_id uuid NOT NULL REFERENCES public.lease_deposit_refund_sources(id) ON DELETE RESTRICT,
  consent_id uuid NOT NULL REFERENCES public.lease_deposit_refund_consents(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount >= 10 AND amount < 'Infinity'::numeric),
  currency text NOT NULL CHECK (currency = 'KES'),
  authorization_token text NOT NULL CHECK (authorization_token COLLATE "C" ~ '^[a-f0-9]{64}$'),
  authorized_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  cancelled_at timestamptz CHECK (isfinite(cancelled_at) AND cancelled_at >= authorized_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS lease_deposit_one_open_refund_authorization
  ON public.lease_deposit_refund_authorizations(statement_id) WHERE cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS lease_deposit_latest_cancelled_refund_authorization
  ON public.lease_deposit_refund_authorizations(statement_id,cancelled_at DESC,id DESC) WHERE cancelled_at IS NOT NULL;
ALTER TABLE public.lease_deposit_refund_token_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lease_deposit_refund_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lease_deposit_refund_authorizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_deposit_refund_token_key,public.lease_deposit_refund_consents,
  public.lease_deposit_refund_authorizations FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.guard_lease_deposit_refund_record()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF TG_TABLE_NAME = 'lease_deposit_refund_authorizations' AND TG_OP = 'UPDATE'
    AND OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NOT NULL
    AND (to_jsonb(OLD)-'cancelled_at') = (to_jsonb(NEW)-'cancelled_at') THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Refund consent and authorization evidence is immutable.' USING ERRCODE = '23514';
END;
$$;
DROP TRIGGER IF EXISTS guard_lease_deposit_refund_record ON public.lease_deposit_refund_consents;
CREATE TRIGGER guard_lease_deposit_refund_record BEFORE UPDATE OR DELETE ON public.lease_deposit_refund_consents
  FOR EACH ROW EXECUTE FUNCTION public.guard_lease_deposit_refund_record();
DROP TRIGGER IF EXISTS guard_lease_deposit_refund_record ON public.lease_deposit_refund_authorizations;
CREATE TRIGGER guard_lease_deposit_refund_record BEFORE UPDATE OR DELETE ON public.lease_deposit_refund_authorizations
  FOR EACH ROW EXECUTE FUNCTION public.guard_lease_deposit_refund_record();

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_mac(p_purpose text,p_data jsonb)
RETURNS bytea LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path = ''
AS $$
  SELECT extensions.hmac(convert_to(p_purpose || E'\n' || p_data::text,'UTF8'),secret,'sha256')
  FROM public.lease_deposit_refund_token_key WHERE singleton;
$$;

CREATE OR REPLACE FUNCTION public.lease_deposit_refund_context(p_statement_id uuid)
RETURNS TABLE (statement_id uuid,lease_id uuid,landlord_id uuid,renter_id uuid,unit_label text,amount numeric,currency text,
  association_ok boolean,held_ok boolean,contact_digest bytea,last4 text,recipient_status text,recipient_token text,
  source_status text,source_id uuid,consent_id uuid,authorization_id uuid,authorized_at timestamptz,
  authorization_token text,current_authorization boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT agreement.id,agreement.lease_id,agreement.landlord_id,agreement.renter_id,agreement.unit_label,
    agreement.return_amount,agreement.currency,binding.matches,
    binding.matches AND tenancy.blocked_reason IS NULL AND
      ROW(agreement.held,agreement.currency,agreement.ended_on) IS NOT DISTINCT FROM ROW(tenancy.held,tenancy.currency,tenancy.ended_on),
    contact.digest,contact.last4,
    CASE WHEN contact.digest IS NULL AND consent.id IS NULL THEN 'unverified'
      WHEN consent.id IS NULL THEN 'not_confirmed'
      WHEN consent.contact_digest = contact.digest THEN 'confirmed' ELSE 'changed' END,
    CASE WHEN contact.digest IS NOT NULL THEN encode(public.lease_deposit_refund_mac('recipient',
      jsonb_build_array(agreement.id,agreement.draft_scope,encode(contact.digest,'hex'))),'hex') END,
    CASE WHEN source.id IS NULL THEN 'missing' WHEN source.status = 'active'
      AND public.lease_deposit_refund_landlord_eligible(agreement.landlord_id) THEN 'verified' ELSE 'suspended' END,
    source.id,consent.id,saved.id,saved.authorized_at,
    CASE WHEN source.id IS NOT NULL AND consent.contact_digest = contact.digest THEN
      encode(public.lease_deposit_refund_mac('authorization',
        jsonb_build_array(agreement.id,agreement.draft_scope,agreement.return_amount,agreement.currency,source.id,consent.id,
          cancellation.id)),'hex') END,
    coalesce(saved.source_id = source.id AND source.status = 'active' AND saved.consent_id = consent.id
      AND consent.contact_digest = contact.digest AND public.lease_deposit_refund_landlord_eligible(agreement.landlord_id),false)
  FROM public.lease_move_out_statements AS agreement
  LEFT JOIN LATERAL public.lease_move_out_scope(agreement.lease_id) AS tenancy ON true
  CROSS JOIN LATERAL (SELECT tenancy.lease_id IS NOT NULL
    AND ROW(agreement.landlord_id,agreement.renter_id,agreement.tenant_id,agreement.unit_id) IS NOT DISTINCT FROM
      ROW(tenancy.landlord_id,tenancy.renter_id,tenancy.tenant_id,tenancy.unit_id) AS matches) AS binding
  LEFT JOIN LATERAL (
    SELECT public.lease_deposit_refund_mac('phone-proof',
      jsonb_build_array(agreement.id,agreement.renter_id,encode(verified.signature,'hex'))) AS digest,
      right(verified.address,4) AS last4
    FROM public.rent_notice_contact(agreement.renter_id,'sms') AS verified WHERE binding.matches
  ) AS contact ON true
  LEFT JOIN LATERAL (
    SELECT stored.* FROM public.lease_deposit_refund_consents AS stored WHERE stored.statement_id = agreement.id
    ORDER BY stored.confirmed_at DESC,stored.id DESC LIMIT 1
  ) AS consent ON true
  LEFT JOIN LATERAL (
    SELECT reviewed.* FROM public.lease_deposit_refund_sources AS reviewed WHERE reviewed.landlord_id = agreement.landlord_id
    ORDER BY reviewed.verified_at DESC,reviewed.id DESC LIMIT 1
  ) AS source ON true
  LEFT JOIN public.lease_deposit_refund_authorizations AS saved
    ON saved.statement_id = agreement.id AND saved.cancelled_at IS NULL
  LEFT JOIN LATERAL (
    SELECT prior.id FROM public.lease_deposit_refund_authorizations AS prior
    WHERE prior.statement_id = agreement.id AND prior.cancelled_at IS NOT NULL
    ORDER BY prior.cancelled_at DESC,prior.id DESC LIMIT 1
  ) AS cancellation ON true
  WHERE agreement.id = p_statement_id AND agreement.status = 'agreed';
$$;

CREATE OR REPLACE FUNCTION public.get_lease_deposit_refund_readiness(p_actor_id uuid,p_side text,p_statement_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  context record;
  status text;
  supported boolean;
  ready boolean;
  can_confirm boolean;
BEGIN
  IF p_side = 'landlord' THEN PERFORM public.require_landlord_rent_actor(p_actor_id);
  ELSIF p_side IS DISTINCT FROM 'tenant' OR NOT public.rent_notice_actor_active(p_actor_id) THEN RETURN NULL; END IF;
  SELECT * INTO context FROM public.lease_deposit_refund_context(p_statement_id);
  IF NOT FOUND OR
    (p_side = 'tenant' AND (context.renter_id <> p_actor_id OR NOT context.association_ok))
    OR (p_side = 'landlord' AND (context.landlord_id <> p_actor_id OR NOT EXISTS (
      SELECT 1 FROM public.leases WHERE id = context.lease_id AND landlord_id = p_actor_id)))
  THEN RETURN NULL; END IF;
  supported := context.currency = 'KES' AND context.amount >= 10;
  ready := supported AND context.held_ok AND context.recipient_status = 'confirmed' AND context.source_status = 'verified';
  status := CASE WHEN context.amount = 0 THEN 'no_refund' WHEN NOT supported THEN 'unsupported'
    WHEN NOT context.held_ok OR (context.authorization_id IS NOT NULL AND NOT context.current_authorization) THEN 'review'
    WHEN context.authorization_id IS NOT NULL THEN 'authorized' WHEN ready THEN 'ready' ELSE 'waiting_for_setup' END;
  can_confirm := p_side = 'tenant' AND supported AND context.held_ok AND context.contact_digest IS NOT NULL
    AND context.authorization_id IS NULL AND context.recipient_status IN ('not_confirmed','changed');
  RETURN jsonb_build_object('statement_id',context.statement_id,'lease_id',context.lease_id,'unit_label',context.unit_label,
    'amount',context.amount,'currency',context.currency,'status',status,'recipient',context.recipient_status,'source',context.source_status,
    'masked_phone',CASE WHEN context.last4 IS NOT NULL AND (p_side = 'tenant' OR context.recipient_status = 'confirmed')
      THEN '•••• ' || context.last4 END,'authorization_id',context.authorization_id,'authorized_at',context.authorized_at,
    'can_confirm',can_confirm,'can_authorize',p_side = 'landlord' AND status = 'ready',
    'can_cancel',p_side = 'landlord' AND context.authorization_id IS NOT NULL,
    'recipient_token',CASE WHEN can_confirm THEN context.recipient_token END,
    'authorization_token',CASE WHEN p_side = 'landlord' AND status IN ('ready','authorized') THEN context.authorization_token END);
END;
$$;

CREATE OR REPLACE FUNCTION public.lock_lease_deposit_refund(p_statement_id uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  agreement public.lease_move_out_statements%ROWTYPE;
BEGIN
  SELECT * INTO STRICT agreement FROM public.lease_move_out_statements WHERE id = p_statement_id;
  PERFORM 1 FROM public.leases WHERE id = agreement.lease_id FOR UPDATE;
  PERFORM 1 FROM public.leases AS lease JOIN public.tenants AS tenant ON tenant.id = lease.tenant_id
    JOIN public.units AS unit ON unit.id = lease.unit_id WHERE lease.id = agreement.lease_id FOR SHARE OF tenant,unit;
  PERFORM 1 FROM public.profiles WHERE id = agreement.landlord_id FOR SHARE;
  PERFORM 1 FROM auth.users WHERE id = agreement.renter_id FOR SHARE;
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_lease_deposit_refund_recipient(
  p_actor_id uuid,p_statement_id uuid,p_recipient_token text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  context record;
BEGIN
  IF NOT public.rent_notice_actor_active(p_actor_id) OR NOT EXISTS (
    SELECT 1 FROM public.lease_move_out_statements WHERE id = p_statement_id AND renter_id = p_actor_id AND status = 'agreed')
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM public.lock_lease_deposit_refund(p_statement_id);
  SELECT * INTO STRICT context FROM public.lease_deposit_refund_context(p_statement_id);
  IF NOT context.held_ok OR context.currency <> 'KES' OR context.amount < 10
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF p_recipient_token IS NULL OR p_recipient_token IS DISTINCT FROM context.recipient_token
  THEN RETURN jsonb_build_object('outcome','changed'); END IF;
  IF context.recipient_status <> 'confirmed' THEN
    IF context.authorization_id IS NOT NULL THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
    INSERT INTO public.lease_deposit_refund_consents(statement_id,renter_id,contact_digest,last4)
    VALUES (p_statement_id,p_actor_id,context.contact_digest,context.last4);
  END IF;
  RETURN jsonb_build_object('outcome','confirmed');
END;
$$;

CREATE OR REPLACE FUNCTION public.authorize_lease_deposit_refund(
  p_actor_id uuid,p_statement_id uuid,p_authorization_token text
)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  context record;
  new_id uuid;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  IF NOT EXISTS (
    SELECT 1 FROM public.lease_move_out_statements WHERE id = p_statement_id AND landlord_id = p_actor_id AND status = 'agreed')
  THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM public.lock_lease_deposit_refund(p_statement_id);
  SELECT * INTO STRICT context FROM public.lease_deposit_refund_context(p_statement_id);
  IF p_authorization_token IS NULL OR p_authorization_token IS DISTINCT FROM context.authorization_token
  THEN RETURN jsonb_build_object('outcome','changed'); END IF;
  IF NOT context.held_ok OR context.currency <> 'KES' OR context.amount < 10 OR context.source_status <> 'verified'
    OR context.recipient_status <> 'confirmed' THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  IF context.authorization_id IS NOT NULL THEN
    IF context.current_authorization THEN
      RETURN jsonb_build_object('outcome','duplicate','id',context.authorization_id);
    END IF;
    RETURN jsonb_build_object('outcome','changed');
  END IF;
  INSERT INTO public.lease_deposit_refund_authorizations(statement_id,lease_id,renter_id,landlord_id,source_id,
    consent_id,amount,currency,authorization_token)
  VALUES (p_statement_id,context.lease_id,context.renter_id,p_actor_id,context.source_id,
    context.consent_id,context.amount,context.currency,p_authorization_token) RETURNING id INTO new_id;
  RETURN jsonb_build_object('outcome','authorized','id',new_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_lease_deposit_refund_authorization(p_actor_id uuid,p_authorization_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  saved public.lease_deposit_refund_authorizations%ROWTYPE;
BEGIN
  PERFORM public.require_landlord_rent_actor(p_actor_id);
  SELECT * INTO saved FROM public.lease_deposit_refund_authorizations
  WHERE id = p_authorization_id AND landlord_id = p_actor_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  PERFORM 1 FROM public.leases WHERE id = saved.lease_id AND landlord_id = p_actor_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome','unavailable'); END IF;
  UPDATE public.lease_deposit_refund_authorizations SET cancelled_at = clock_timestamp()
  WHERE id = saved.id AND cancelled_at IS NULL;
  RETURN jsonb_build_object('outcome','cancelled','id',saved.id);
END;
$$;

REVOKE ALL ON FUNCTION public.guard_lease_deposit_refund_record(),public.lease_deposit_refund_mac(text,jsonb),
  public.lease_deposit_refund_context(uuid),public.lock_lease_deposit_refund(uuid),
  public.get_lease_deposit_refund_readiness(uuid,text,uuid),public.confirm_lease_deposit_refund_recipient(uuid,uuid,text),
  public.authorize_lease_deposit_refund(uuid,uuid,text),public.cancel_lease_deposit_refund_authorization(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.get_lease_deposit_refund_readiness(uuid,text,uuid),
  public.confirm_lease_deposit_refund_recipient(uuid,uuid,text),public.authorize_lease_deposit_refund(uuid,uuid,text),
  public.cancel_lease_deposit_refund_authorization(uuid,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
