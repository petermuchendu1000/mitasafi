-- Consume the OTP and update the private account in the same transaction.
-- The verified challenge provides proof for review. Public contact is separate.
CREATE OR REPLACE FUNCTION public.verify_provider_phone(
  p_user_id uuid,
  p_phone text,
  p_code text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  verification jsonb;
  verified_phone text;
BEGIN
  PERFORM 1
  FROM public.service_providers
  WHERE user_id = p_user_id
    AND nullif(btrim(business_type), '') IS NOT NULL
    AND is_verified IS NOT TRUE
    AND coalesce(account_status, '') NOT IN ('suspended', 'deactivated')
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Phone verification is unavailable for this provider account.'
    );
  END IF;

  verification := public.verify_phone_otp(p_user_id, p_phone, p_code);
  IF verification->'success' IS DISTINCT FROM 'true'::jsonb THEN
    RETURN verification;
  END IF;

  verified_phone := verification->>'phone';
  IF verified_phone IS NULL THEN
    RAISE EXCEPTION 'Phone verification did not return a phone number';
  END IF;

  UPDATE public.profiles
  SET phone = verified_phone,
      verification_level = CASE
        WHEN verification_level IS NULL OR verification_level = 'none' THEN 'phone'
        ELSE verification_level
      END,
      updated_at = now()
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Could not save the verified profile phone number';
  END IF;

  RETURN verification;
END
$$;

REVOKE ALL ON FUNCTION public.verify_provider_phone(uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_provider_phone(uuid, text, text)
  TO service_role;
