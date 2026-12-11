-- The proof identity survives inbox cleanup and is never exposed in a notice.
CREATE TABLE IF NOT EXISTS public.lease_deposit_refund_return_notice_marks (
  authorization_id uuid PRIMARY KEY REFERENCES public.lease_deposit_refund_returned_attempts(authorization_id) ON DELETE RESTRICT,
  processed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.lease_deposit_refund_return_notice_marks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lease_deposit_refund_return_notice_marks FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX IF NOT EXISTS lease_deposit_refund_authorization_statement_order
  ON public.lease_deposit_refund_authorizations(statement_id,authorized_at DESC,id DESC);

CREATE OR REPLACE FUNCTION public.emit_lease_deposit_refund_return_notice(p_authorization_id uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  landlord uuid;
  renter uuid;
BEGIN
  SELECT permit.landlord_id,permit.renter_id INTO landlord,renter
  FROM public.lease_deposit_refund_authorizations AS permit
  JOIN public.lease_deposit_refund_returned_attempts AS proof
    ON proof.authorization_id=permit.id AND proof.statement_id=permit.statement_id
  WHERE permit.id=p_authorization_id AND permit.expired_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.lease_deposit_refund_return_notice_marks AS mark WHERE mark.authorization_id=permit.id);
  IF NOT FOUND THEN RETURN; END IF;

  -- Account erasure takes this lock before cleaning the inbox. A failed try
  -- releases the refund transaction for retry without reversing the lock order.
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || least(landlord,renter)::text,0))
    OR NOT pg_try_advisory_xact_lock_shared(hashtextextended('mitasafi:account-erasure:' || greatest(landlord,renter)::text,0))
  THEN RAISE EXCEPTION 'Refund notice is waiting for account erasure.' USING ERRCODE='55P03'; END IF;

  WITH eligible AS MATERIALIZED (
    SELECT proof.authorization_id,context.statement_id,context.lease_id,context.landlord_id,context.renter_id
    FROM public.lease_deposit_refund_returned_attempts AS proof
    JOIN public.lease_deposit_refund_authorizations AS permit
      ON permit.id=proof.authorization_id AND permit.statement_id=proof.statement_id
    CROSS JOIN LATERAL public.lease_deposit_refund_context(permit.statement_id) AS context
    WHERE proof.authorization_id=p_authorization_id
      AND permit.expired_at IS NOT NULL AND permit.cancelled_at IS NULL
      AND context.association_ok AND context.held_ok AND context.authorization_id IS NULL
      AND ROW(context.lease_id,context.landlord_id,context.renter_id,context.amount,context.currency)
        = ROW(permit.lease_id,permit.landlord_id,permit.renter_id,permit.amount,permit.currency)
      AND NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_authorizations AS newer
        WHERE newer.statement_id=proof.statement_id AND (newer.authorized_at,newer.id) > (permit.authorized_at,permit.id)
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_returned_attempts AS later
        WHERE later.statement_id=proof.statement_id
          AND (later.recorded_at,later.authorization_id) > (proof.recorded_at,proof.authorization_id)
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_settlements AS settled WHERE settled.statement_id=proof.statement_id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.lease_deposit_refund_evidence_events AS evidence WHERE evidence.statement_id=proof.statement_id
      )
  ), marked AS (
    INSERT INTO public.lease_deposit_refund_return_notice_marks(authorization_id)
    SELECT authorization_id FROM eligible
    ON CONFLICT (authorization_id) DO NOTHING
    RETURNING authorization_id
  )
  INSERT INTO public.notifications(user_id,user_role,type,title,message,entity_type,entity_id,action_url,in_app,email,sms,metadata)
  SELECT recipient.id,recipient.role,'system','Refund transfer returned',recipient.message,'lease',eligible.lease_id,
    recipient.path || eligible.statement_id::text,true,false,false,
    jsonb_build_object('event','lease_refund_payment_returned','statement_id',eligible.statement_id)
  FROM eligible JOIN marked USING (authorization_id)
  CROSS JOIN LATERAL (VALUES
    (eligible.landlord_id,'landlord','/dashboard/landlord/rent/deposits/refunds?statement=',
      'The transfer came back to your payout wallet. Open the refund to review another attempt.',
      public.lease_deposit_refund_landlord_eligible(eligible.landlord_id)),
    (eligible.renter_id,'customer','/dashboard/rent/deposits/refunds?statement=',
      'The transfer came back before it reached you. Your refund is still due.',
      public.rent_notice_actor_active(eligible.renter_id))
  ) AS recipient(id,role,path,message,allowed)
  WHERE recipient.allowed;
END;
$$;
REVOKE ALL ON FUNCTION public.emit_lease_deposit_refund_return_notice(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.notify_lease_deposit_refund_returned()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM public.emit_lease_deposit_refund_return_notice(NEW.id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_lease_deposit_refund_returned() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS notify_lease_deposit_refund_returned ON public.lease_deposit_refund_authorizations;
CREATE TRIGGER notify_lease_deposit_refund_returned
  AFTER UPDATE OF expired_at ON public.lease_deposit_refund_authorizations
  FOR EACH ROW WHEN (OLD.expired_at IS NULL AND NEW.expired_at IS NOT NULL)
  EXECUTE FUNCTION public.notify_lease_deposit_refund_returned();

-- Clients may mark the row read or dismiss it through the existing inbox rules.
CREATE OR REPLACE FUNCTION public.guard_lease_deposit_refund_return_notice()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF current_user NOT IN ('anon','authenticated') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.metadata->>'event' = 'lease_refund_payment_returned' THEN
      IF (to_jsonb(NEW)-'read_at') IS NOT DISTINCT FROM (to_jsonb(OLD)-'read_at') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Refund return status can only be recorded by the system.' USING ERRCODE='42501';
    END IF;
  END IF;
  IF NEW.metadata->>'event' = 'lease_refund_payment_returned'
  THEN RAISE EXCEPTION 'Refund return status can only be recorded by the system.' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_lease_deposit_refund_return_notice() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS guard_lease_deposit_refund_return_notice ON public.notifications;
CREATE TRIGGER guard_lease_deposit_refund_return_notice
  BEFORE INSERT OR UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.guard_lease_deposit_refund_return_notice();

-- Erasure removes prior inbox rows before writing the profile tombstone.
CREATE OR REPLACE FUNCTION public.remove_erased_lease_deposit_refund_return_notices()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.notifications
  WHERE user_id=NEW.id AND type='system' AND user_role IN ('landlord','customer')
    AND metadata->>'event' = 'lease_refund_payment_returned';
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.remove_erased_lease_deposit_refund_return_notices() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS remove_erased_lease_deposit_refund_return_notices ON public.profiles;
CREATE TRIGGER remove_erased_lease_deposit_refund_return_notices
  AFTER UPDATE OF email,metadata ON public.profiles FOR EACH ROW WHEN (
    NEW.metadata->>'erased_at' IS NOT NULL
    AND NEW.email=('erased-' || replace(NEW.id::text,'-','') || '@erased.invalid')
    AND (OLD.metadata->>'erased_at' IS NULL OR OLD.email IS DISTINCT FROM NEW.email)
  ) EXECUTE FUNCTION public.remove_erased_lease_deposit_refund_return_notices();
