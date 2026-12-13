-- Record the applicant's in-app receipt in the decision transaction.
CREATE OR REPLACE FUNCTION public.notify_rental_application_decision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $notice$
BEGIN
  IF auth.uid() IS DISTINCT FROM NEW.landlord_id
    OR NOT public.rent_notice_actor_active(NEW.applicant_id) THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications (
    user_id, user_role, type, title, message, entity_type, entity_id,
    action_url, in_app, email, sms
  ) VALUES (
    NEW.applicant_id, 'customer', 'application_update',
    CASE NEW.status
      WHEN 'shortlisted' THEN 'Your rental application was shortlisted'
      WHEN 'approved' THEN 'Your rental application was approved'
      WHEN 'rejected' THEN 'Your rental application was declined'
    END,
    'Open your application to see the latest status and next steps.',
    'application', NEW.id, '/dashboard/applications?application=' || NEW.id::text,
    true, false, false
  );
  RETURN NEW;
END;
$notice$;

REVOKE ALL ON FUNCTION public.notify_rental_application_decision()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS rental_application_decision_notice ON public.rental_applications;
CREATE TRIGGER rental_application_decision_notice
  AFTER UPDATE OF status ON public.rental_applications
  FOR EACH ROW WHEN (
    OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('shortlisted','approved','rejected')
  )
  EXECUTE FUNCTION public.notify_rental_application_decision();
