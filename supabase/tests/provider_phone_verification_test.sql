-- The OTP is consumed by the same transaction that saves the private account.
DO $$
DECLARE
  provider_user uuid := gen_random_uuid();
  provider_record uuid;
  private_phone text := '254712000007';
  challenge jsonb;
  verification jsonb;
  violated_constraint text;
  pass int := 0;
  report text := '';
BEGIN
  INSERT INTO auth.users (id, email) VALUES (provider_user, 'private-provider-phone@test.invalid');
  INSERT INTO public.profiles (id, email, verification_level)
  VALUES (provider_user, 'private-provider-phone@test.invalid', 'none');
  INSERT INTO public.service_providers (user_id, business_name, business_type, is_active, account_status)
  VALUES (provider_user, 'Private Provider Contact', 'individual', true, 'active')
  RETURNING id INTO provider_record;

  IF NOT has_function_privilege('anon', 'public.verify_provider_phone(uuid,text,text)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.verify_provider_phone(uuid,text,text)', 'EXECUTE')
    AND has_function_privilege('service_role', 'public.verify_provider_phone(uuid,text,text)', 'EXECUTE') THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL client can call the private verifier or service role cannot';
  END IF;

  SET LOCAL ROLE service_role;
  challenge := public.request_phone_otp(provider_user, private_phone);
  verification := public.verify_provider_phone(provider_user, private_phone, challenge->>'otp');
  RESET ROLE;

  IF verification->>'success' = 'true'
    AND EXISTS (SELECT 1 FROM public.phone_verifications
      WHERE user_id = provider_user AND phone = private_phone AND status = 'verified')
    AND EXISTS (SELECT 1 FROM public.profiles
      WHERE id = provider_user AND phone = private_phone AND verification_level = 'phone')
    AND EXISTS (SELECT 1 FROM public.service_providers
      WHERE id = provider_record AND phone IS NULL AND is_active IS TRUE AND account_status = 'active') THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL OTP verification did not save private proof without changing public contact or status';
  END IF;

  UPDATE public.profiles SET verification_level = 'id' WHERE id = provider_user;
  private_phone := '254712000008';

  SET LOCAL ROLE service_role;
  challenge := public.request_phone_otp(provider_user, private_phone);
  RESET ROLE;

  ALTER TABLE public.profiles ADD CONSTRAINT provider_test_phone_write_failure
    CHECK (phone IS DISTINCT FROM '254712000008') NOT VALID;

  BEGIN
    SET LOCAL ROLE service_role;
    PERFORM public.verify_provider_phone(provider_user, private_phone, challenge->>'otp');
    RESET ROLE;
    report := report || E'\nFAIL OTP consumption succeeded despite a failed write';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
    IF violated_constraint <> 'provider_test_phone_write_failure' THEN RAISE; END IF;
    IF EXISTS (SELECT 1 FROM public.phone_verifications
        WHERE user_id = provider_user AND phone = private_phone AND status = 'pending') THEN
      pass := pass + 1;
    ELSE
      report := report || E'\nFAIL a failed private profile write consumed the challenge';
    END IF;
  END;

  ALTER TABLE public.profiles DROP CONSTRAINT provider_test_phone_write_failure;

  SET LOCAL ROLE service_role;
  verification := public.verify_provider_phone(provider_user, private_phone, challenge->>'otp');
  RESET ROLE;

  IF verification->>'success' = 'true'
    AND EXISTS (SELECT 1 FROM public.profiles
      WHERE id = provider_user AND phone = private_phone AND verification_level = 'id') THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL phone verification did not preserve the higher identity level';
  END IF;

  RAISE EXCEPTION E'PROVIDER_PHONE_VERIFICATION_RESULT pass=% fail=%\n%', pass, 4 - pass, report;
END
$$;
