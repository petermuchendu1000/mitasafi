-- In-app progress notices are part of the same transaction as the consent or
-- authorization. They can link to the private record without exposing amounts,
-- phone details or names.
CREATE OR REPLACE FUNCTION public.notify_lease_deposit_refund_progress()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  statement public.lease_move_out_statements%ROWTYPE;
  recipient uuid;
  recipient_role text;
  notice_title text;
  notice_message text;
  notice_path text;
  notice_event text;
BEGIN
  SELECT * INTO STRICT statement FROM public.lease_move_out_statements WHERE id = NEW.statement_id;

  IF TG_TABLE_NAME = 'lease_deposit_refund_consents' THEN
    recipient := statement.landlord_id;
    recipient_role := 'landlord';
    notice_title := 'Refund destination confirmed';
    notice_message := 'Your tenant confirmed where to receive this refund. Open refund setup to review.';
    notice_path := '/dashboard/landlord/rent/deposits/refunds?statement=';
    notice_event := 'lease_refund_recipient_confirmed';
  ELSE
    recipient := statement.renter_id;
    recipient_role := 'customer';
    notice_path := '/dashboard/rent/deposits/refunds?statement=';
    IF TG_OP = 'INSERT' THEN
      notice_title := 'Refund authorization saved';
      notice_message := 'Your landlord saved an authorization. Open refund setup to check its status.';
      notice_event := 'lease_refund_authorized';
    ELSIF OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NOT NULL THEN
      notice_title := 'Refund authorization cancelled';
      notice_message := 'Your landlord cancelled the authorization. The agreed refund remains in your statement.';
      notice_event := 'lease_refund_authorization_cancelled';
    ELSE
      RETURN NEW;
    END IF;
  END IF;

  IF public.rent_notice_actor_active(recipient) THEN
    INSERT INTO public.notifications (user_id,user_role,type,title,message,entity_type,entity_id,action_url,in_app,email,sms,metadata)
      VALUES (recipient,recipient_role,'system',notice_title,notice_message,'lease',statement.lease_id,
        notice_path || statement.id::text,true,false,false,
        jsonb_build_object('event',notice_event,'statement_id',statement.id));
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_lease_deposit_refund_progress() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS notify_lease_deposit_refund_consent ON public.lease_deposit_refund_consents;
CREATE TRIGGER notify_lease_deposit_refund_consent AFTER INSERT ON public.lease_deposit_refund_consents
  FOR EACH ROW EXECUTE FUNCTION public.notify_lease_deposit_refund_progress();
DROP TRIGGER IF EXISTS notify_lease_deposit_refund_authorization ON public.lease_deposit_refund_authorizations;
CREATE TRIGGER notify_lease_deposit_refund_authorization AFTER INSERT OR UPDATE OF cancelled_at ON public.lease_deposit_refund_authorizations
  FOR EACH ROW EXECUTE FUNCTION public.notify_lease_deposit_refund_progress();
