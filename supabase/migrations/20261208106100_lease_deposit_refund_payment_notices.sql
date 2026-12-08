-- Refund evidence changes use only signed-in links and generic notification copy.
CREATE OR REPLACE FUNCTION public.notify_lease_deposit_refund_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  agreement public.lease_move_out_statements%ROWTYPE;
  no_previous_review boolean;
  notice_title text;
  notice_message text;
  notice_event text;
BEGIN
  SELECT * INTO STRICT agreement FROM public.lease_move_out_statements WHERE id = NEW.statement_id;
  IF NEW.decision = 'confirmed' THEN
    notice_title := 'Security deposit refund sent';
    notice_message := 'A confirmed refund receipt is available in your dashboard.';
    notice_event := 'lease_refund_payment_confirmed';
  ELSE
    SELECT NOT EXISTS (
      SELECT 1 FROM public.lease_deposit_refund_evidence_events AS prior
      WHERE prior.statement_id = NEW.statement_id AND prior.id <> NEW.id AND prior.decision = 'review'
    ) INTO no_previous_review;
    IF NOT no_previous_review THEN RETURN NEW; END IF;
    notice_title := 'Security deposit refund needs review';
    notice_message := 'Open the refund status to see the latest payment update.';
    notice_event := 'lease_refund_payment_review';
  END IF;

  INSERT INTO public.notifications (user_id,user_role,type,title,message,entity_type,entity_id,action_url,in_app,email,sms,metadata)
  SELECT recipient.id,recipient.role,'system',notice_title,notice_message,'lease',agreement.lease_id,
    recipient.path || agreement.id::text,true,false,false,jsonb_build_object('event',notice_event,'statement_id',agreement.id)
  FROM public.utility_lease_scope(agreement.lease_id) AS scope
  CROSS JOIN LATERAL (VALUES
    (agreement.landlord_id,'landlord','/dashboard/landlord/rent/deposits/refunds?statement=',
      public.lease_deposit_refund_landlord_eligible(agreement.landlord_id)),
    (agreement.renter_id,'customer','/dashboard/rent/deposits/refunds?statement=',
      scope.renter_id = agreement.renter_id AND public.rent_notice_actor_active(agreement.renter_id))
  ) AS recipient(id,role,path,allowed)
  WHERE scope.landlord_id = agreement.landlord_id AND scope.tenant_id = agreement.tenant_id
    AND scope.unit_id = agreement.unit_id AND recipient.allowed;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_lease_deposit_refund_payment() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS notify_lease_deposit_refund_payment ON public.lease_deposit_refund_evidence_events;
CREATE TRIGGER notify_lease_deposit_refund_payment AFTER INSERT ON public.lease_deposit_refund_evidence_events
  FOR EACH ROW EXECUTE FUNCTION public.notify_lease_deposit_refund_payment();
