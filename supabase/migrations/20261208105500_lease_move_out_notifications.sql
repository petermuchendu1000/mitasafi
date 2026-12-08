-- Create one private in-app notification when a statement is shared or answered.
-- Trigger events participate in the statement transaction and repeat requests
-- that return the saved version have no additional notification side effects.
CREATE OR REPLACE FUNCTION public.notify_lease_move_out_progress()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  recipient uuid;
  recipient_role text;
  notice_title text;
  notice_message text;
  notice_path text;
  notice_event text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'proposed' THEN RETURN NEW; END IF;
    recipient := NEW.renter_id;
    recipient_role := 'customer';
    notice_title := 'Your move-out statement is ready';
    notice_message := 'Review the deposit, any deductions and the proposed refund.';
    notice_path := '/dashboard/rent/deposits/move-out?lease=';
    notice_event := 'move_out_statement_shared';
  ELSE
    IF OLD.status <> 'proposed' OR NEW.status NOT IN ('agreed','changes_requested') THEN RETURN NEW; END IF;
    recipient := NEW.landlord_id;
    recipient_role := 'landlord';
    IF NEW.status = 'agreed' THEN
      notice_title := 'Move-out statement agreed';
      notice_message := 'Your tenant accepted the statement. Open it to see the refund due.';
      notice_event := 'move_out_statement_agreed';
    ELSE
      notice_title := 'Changes requested to a move-out statement';
      notice_message := 'Open the statement to review your tenant’s request.';
      notice_event := 'move_out_statement_changes_requested';
    END IF;
    notice_path := '/dashboard/landlord/rent/deposits/move-out?lease=';
  END IF;

  IF public.rent_notice_actor_active(recipient) THEN
    INSERT INTO public.notifications (user_id,user_role,type,title,message,entity_type,entity_id,action_url,in_app,email,sms,metadata)
    VALUES (recipient,recipient_role,'system',notice_title,notice_message,'lease',NEW.lease_id,
      notice_path || NEW.lease_id::text,true,false,false,
      jsonb_build_object('event',notice_event,'statement_id',NEW.id));
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_lease_move_out_progress() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS notify_lease_move_out_progress ON public.lease_move_out_statements;
CREATE TRIGGER notify_lease_move_out_progress
  AFTER INSERT OR UPDATE OF status ON public.lease_move_out_statements
  FOR EACH ROW EXECUTE FUNCTION public.notify_lease_move_out_progress();
