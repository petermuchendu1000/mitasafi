-- The terminal verdict rolls back fixtures and is read by scripts/ci/run-sql-suites.mjs.
DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  provider_id uuid;
  catalog_service_id uuid;
  listing_id uuid;
  pass int := 0;
  report text := '';
  visible_rows int;
  violated_constraint text;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (owner_id, 'provider-phone@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES (owner_id, 'provider-phone@test.invalid');

  INSERT INTO public.service_providers (user_id, business_name, business_type, is_active, account_status)
  VALUES (owner_id, 'Public Provider', 'individual', true, 'active')
  RETURNING id INTO provider_id;

  IF EXISTS (
    SELECT 1 FROM public.service_providers
    WHERE id = provider_id AND is_verified IS FALSE AND phone IS NULL
  ) THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL new public provider must be unverified with a NULL phone';
  END IF;

  SET LOCAL ROLE anon;
  SELECT count(*) INTO visible_rows FROM public.service_providers WHERE id = provider_id AND phone IS NULL;
  RESET ROLE;

  IF visible_rows = 1 THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL anonymous readers cannot see the active provider with no phone';
  END IF;

  SELECT id INTO STRICT catalog_service_id
  FROM public.services WHERE slug = 'standard-house-cleaning';

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.provider_services (
    provider_id, service_id, custom_pricing, experience_years, is_active, capacity_scope
  ) VALUES (
    provider_id, catalog_service_id, '{"amount": 1500, "type": "fixed"}', 0, true, 'per_service'
  ) RETURNING id INTO listing_id;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);

  IF listing_id IS NOT NULL THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL provider could not publish a service without a phone';
  END IF;

  SET LOCAL ROLE anon;
  SELECT count(*) INTO visible_rows
  FROM public.service_providers AS provider
  JOIN public.provider_services AS listing ON listing.provider_id = provider.id
  JOIN public.services AS service ON service.id = listing.service_id
  WHERE listing.id = listing_id
    AND listing.is_active IS TRUE
    AND provider.account_status = 'active'
    AND provider.is_active IS TRUE
    AND provider.is_verified IS FALSE
    AND provider.phone IS NULL;
  RESET ROLE;

  IF visible_rows = 1 THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL the public directory cannot read the service listing from this provider';
  END IF;

  UPDATE public.service_providers SET is_verified = true WHERE id = provider_id;

  IF EXISTS (
    SELECT 1 FROM public.service_providers
    WHERE id = provider_id AND is_verified IS TRUE AND phone IS NULL
  ) THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL approval did not preserve the absent public contact number';
  END IF;

  BEGIN
    UPDATE public.service_providers SET phone = 'invalid' WHERE id = provider_id;
    report := report || E'\nFAIL an invalid phone was accepted';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
    IF violated_constraint <> 'phone_format' THEN
      RAISE;
    END IF;
    pass := pass + 1;
  END;

  UPDATE public.service_providers SET is_active = false, account_status = 'deactivated' WHERE id = provider_id;

  SET LOCAL ROLE anon;
  SELECT count(*) INTO visible_rows FROM public.service_providers WHERE id = provider_id;
  RESET ROLE;

  IF visible_rows = 0 THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL anonymous readers can see the paused provider';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO visible_rows FROM public.service_providers WHERE id = provider_id;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);

  IF visible_rows = 1 THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL owner cannot see their paused provider profile';
  END IF;

  UPDATE public.service_providers
  SET phone = '+254712000007', is_active = true, is_verified = true, account_status = 'active'
  WHERE id = provider_id;

  IF EXISTS (
    SELECT 1 FROM public.service_providers
    WHERE id = provider_id AND is_verified IS TRUE AND phone = '+254712000007'
  ) THEN
    pass := pass + 1;
  ELSE
    report := report || E'\nFAIL an approved provider cannot add a valid public contact number';
  END IF;

  RAISE EXCEPTION E'PROVIDER_PHONE_RESULT pass=% fail=%\n%', pass, 9 - pass, report;
END
$$;
