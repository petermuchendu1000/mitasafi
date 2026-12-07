-- A signed inbound opt-out stops WhatsApp rent notifications for the verified
-- number. The message and number are not stored by the notification workflow.
CREATE OR REPLACE FUNCTION public.stop_rent_notice_whatsapp(p_phone text, p_received_at timestamptz)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF p_phone IS NULL OR p_phone COLLATE "C" !~ '^254[17][0-9]{8}$'
    OR p_received_at IS NULL OR NOT isfinite(p_received_at) OR p_received_at > clock_timestamp() + interval '1 minute'
  THEN RETURN; END IF;

  UPDATE public.rent_notice_preferences AS preference
  SET channel = 'in_app', contact_signature = NULL, consent_id = gen_random_uuid(), chosen_at = clock_timestamp()
  WHERE preference.channel = 'whatsapp' AND preference.chosen_at < p_received_at + interval '1 second' AND EXISTS (
    SELECT 1 FROM public.rent_notice_contact(preference.user_id, 'whatsapp') AS verified
    WHERE verified.address = '+' || p_phone AND preference.contact_signature = verified.signature
  );
END;
$$;

REVOKE ALL ON FUNCTION public.stop_rent_notice_whatsapp(text,timestamptz) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.stop_rent_notice_whatsapp(text,timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
