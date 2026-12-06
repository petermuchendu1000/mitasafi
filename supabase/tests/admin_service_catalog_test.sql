DO $$
DECLARE
  administrator uuid := gen_random_uuid();
  customer uuid := gen_random_uuid();
  provider_user uuid := gen_random_uuid();
  provider uuid;
  category uuid;
  other_category uuid;
  subcategory uuid;
  service uuid;
  other_service uuid;
  service_type uuid;
  replacement_type uuid;
  listing uuid;
  confirmed_booking uuid;
  draft_booking uuid;
  version timestamptz;
  old_version timestamptz;
  pass int := 0;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (administrator, 'catalog-admin@test.invalid'),
    (customer, 'catalog-customer@test.invalid'), (provider_user, 'catalog-provider@test.invalid');
  INSERT INTO public.profiles (id, email) VALUES (administrator, 'catalog-admin@test.invalid'),
    (customer, 'catalog-customer@test.invalid'), (provider_user, 'catalog-provider@test.invalid');
  PERFORM public.grant_admin_role(administrator, 'Catalog regression');

  SELECT service_type_id INTO STRICT service_type FROM public.services WHERE slug = 'standard-house-cleaning';
  INSERT INTO public.service_providers (user_id, business_name, is_verified, is_active)
  VALUES (provider_user, 'Catalog Provider', true, true) RETURNING id INTO provider;

  IF has_function_privilege('authenticated', 'public.save_service_catalog_entry(text,uuid,jsonb,uuid,timestamptz)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.save_service_catalog_entry(text,uuid,jsonb,uuid,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL clients can invoke the catalog write RPC';
  END IF;
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.save_service_catalog_entry('category', customer, '{"name":"Wrong actor","slug":"wrong-actor"}');
    RAISE EXCEPTION 'FAIL non-admin wrote catalog';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Admin access required.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  category := public.save_service_catalog_entry('category', administrator,
    '{"name":"Test Catalog","slug":"test-catalog-regression","display_order":72,"icon":"Wrench","is_active":true}');
  other_category := public.save_service_catalog_entry('category', administrator,
    '{"name":"Other Catalog","slug":"other-catalog-regression"}');
  subcategory := public.save_service_catalog_entry('subcategory', administrator,
    jsonb_build_object('name', 'Test Group', 'slug', 'test-group-regression', 'category_id', category, 'display_order', 3, 'is_active', true));
  service := public.save_service_catalog_entry('service', administrator, jsonb_build_object(
    'name', 'Test Service', 'slug', 'test-service-regression', 'category_id', category,
    'subcategory_id', subcategory, 'service_type_id', service_type, 'keywords', ARRAY['test'], 'is_active', true,
    'capabilities', '{"allows_remote_service":true}'::jsonb,
    'requirements', '{"min_verification_level":"standard","review_sla_hours":48}'::jsonb));
  other_service := public.save_service_catalog_entry('service', administrator, jsonb_build_object(
    'name', 'Other Service', 'slug', 'other-service-regression', 'category_id', category, 'service_type_id', service_type, 'is_active', true));
  IF NOT EXISTS (SELECT 1 FROM public.service_catalog_public WHERE id = service AND category_name = 'Test Catalog'
      AND subcategory_slug = 'test-group-regression' AND keywords = ARRAY['test'])
    OR NOT EXISTS (SELECT 1 FROM public.service_capabilities WHERE service_id = service AND allows_remote_service IS TRUE)
    OR NOT EXISTS (SELECT 1 FROM public.service_verification_requirements WHERE service_id = service AND review_sla_hours = 48)
    OR NOT EXISTS (SELECT 1 FROM public.service_categories WHERE id = other_category AND is_active IS FALSE)
    OR NOT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_id = service AND user_id = administrator
      AND action = 'service_catalog_created' AND entity_type = 'services') THEN
    RAISE EXCEPTION 'FAIL catalog create, public projection, nested config or audit attribution';
  END IF;
  pass := pass + 1;

  SELECT id INTO STRICT replacement_type FROM public.service_types WHERE id <> service_type ORDER BY code LIMIT 1;
  SELECT updated_at INTO version FROM public.services WHERE id = other_service;
  PERFORM public.save_service_catalog_entry('service', administrator,
    jsonb_build_object('service_type_id', replacement_type), other_service, version);
  IF NOT EXISTS (SELECT 1 FROM public.services WHERE id = other_service AND service_type_id = replacement_type) THEN
    RAISE EXCEPTION 'FAIL an unused service could not change its booking type';
  END IF;
  pass := pass + 1;

  BEGIN
    PERFORM public.save_service_catalog_entry('category', administrator,
      '{"name":"Same Slug","slug":"test-catalog-regression"}');
    RAISE EXCEPTION 'FAIL duplicate slug accepted';
  EXCEPTION WHEN unique_violation THEN
    pass := pass + 1;
  END;

  BEGIN
    PERFORM public.save_service_catalog_entry('subcategory', administrator,
      jsonb_build_object('name', 'New Group', 'slug', 'wrong-parent-regression', 'category_id', other_category, 'is_active', true));
    RAISE EXCEPTION 'FAIL an active subcategory was filed under an unpublished category';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Choose an active parent category.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  BEGIN
    PERFORM public.save_service_catalog_entry('service', administrator, jsonb_build_object('name', 'Crossed Service',
      'slug', 'crossed-service-regression', 'category_id', other_category, 'subcategory_id', subcategory,
      'service_type_id', service_type, 'is_active', false));
    RAISE EXCEPTION 'FAIL a service could attach to another category''s subcategory';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This subcategory belongs to another category.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  SELECT updated_at INTO version FROM public.service_subcategories WHERE id = subcategory;
  BEGIN
    PERFORM public.save_service_catalog_entry('subcategory', administrator,
      jsonb_build_object('is_active', false, 'category_id', other_category), subcategory, version);
    RAISE EXCEPTION 'FAIL an assigned subcategory was moved';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Move its services before moving this subcategory.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  BEGIN
    PERFORM public.save_service_catalog_entry('subcategory', administrator, '{"is_active":false}', subcategory, version);
    RAISE EXCEPTION 'FAIL subcategory unpublished with an active service';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Unpublish active services before unpublishing this subcategory.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  SELECT updated_at INTO version FROM public.service_categories WHERE id = category;
  BEGIN
    PERFORM public.save_service_catalog_entry('category', administrator, '{"is_active":false}', category, version);
    RAISE EXCEPTION 'FAIL category unpublished with active descendants';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Unpublish active subcategories and services before unpublishing this category.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  UPDATE public.service_verification_requirements SET auto_approve_conditions = '{"existing":true}' WHERE service_id = service;
  SELECT updated_at INTO old_version FROM public.services WHERE id = service;
  PERFORM public.save_service_catalog_entry('service', administrator,
    '{"description":"Updated description","requirements":{"review_sla_hours":96}}', service, old_version);
  SELECT updated_at INTO version FROM public.services WHERE id = service;
  IF version <= old_version OR public.save_service_catalog_entry('service', administrator, '{"description":"Stale"}', service, old_version) IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM public.service_verification_requirements WHERE service_id = service AND review_sla_hours = 96
      AND auto_approve_conditions = '{"existing":true}'::jsonb) THEN
    RAISE EXCEPTION 'FAIL catalog edit versioning or protected approval rules';
  END IF;
  BEGIN
    PERFORM public.save_service_catalog_entry('service', administrator, '{"requirements":null}', service, version);
    RAISE EXCEPTION 'FAIL clearing requirements removed protected approval rules';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Requirements with automatic approval rules cannot be cleared here.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  INSERT INTO public.provider_services (provider_id, service_id, is_active, custom_pricing, capacity_scope)
  VALUES (provider, service, true, '{"amount":1200}', 'per_service') RETURNING id INTO listing;
  INSERT INTO public.provider_services (provider_id, service_id, is_active, custom_pricing, capacity_scope)
  VALUES (provider, other_service, true, '{"amount":2500}', 'per_service');
  IF NOT EXISTS (SELECT 1 FROM public.service_providers WHERE id = provider AND min_price = 1200) THEN
    RAISE EXCEPTION 'FAIL browse price did not include initial offer';
  END IF;

  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status, estimated_duration_minutes)
  VALUES (customer, provider, service, service_type, 'standard', 'submitted', 60) RETURNING id INTO confirmed_booking;
  UPDATE public.bookings SET status = 'confirmed', agreed_price = 1200,
    pricing_snapshot = '{"total":1200,"currency":"KES"}' WHERE id = confirmed_booking;
  INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
  VALUES (customer, provider, service, service_type, 'standard', 'draft') RETURNING id INTO draft_booking;

  BEGIN
    PERFORM public.save_service_catalog_entry('service', administrator,
      jsonb_build_object('service_type_id', replacement_type), service, version);
    RAISE EXCEPTION 'FAIL a booked service could change its booking type';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'Cannot change service_type_id%' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  BEGIN
    PERFORM public.save_service_catalog_entry('service', administrator,
      '{"description":"Must roll back","capabilities":{"allows_remote_service":false}}', service, version);
    RAISE EXCEPTION 'FAIL booked capabilities were mutable';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Service capabilities are locked after the first booking.' THEN RAISE; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.services WHERE id = service AND updated_at = version AND description = 'Updated description') THEN
      RAISE EXCEPTION 'FAIL rejected capability edit changed the service';
    END IF;
    pass := pass + 1;
  END;

  PERFORM public.save_service_catalog_entry('service', administrator,
    '{"is_active":false,"capabilities":{"allows_remote_service":true}}', service, version);
  IF NOT EXISTS (SELECT 1 FROM public.service_providers WHERE id = provider AND min_price = 2500)
    OR NOT EXISTS (SELECT 1 FROM public.services_with_categories WHERE id = service AND name = 'Test Service') THEN
    RAISE EXCEPTION 'FAIL unpublishing a service did not refresh the browse floor or preserve historical labels';
  END IF;

  RESET ROLE;
  SET LOCAL ROLE anon;
  IF EXISTS (SELECT 1 FROM public.service_catalog_public WHERE id = service)
    OR EXISTS (SELECT 1 FROM public.provider_services WHERE id = listing)
    OR NOT EXISTS (SELECT 1 FROM public.service_catalog_public WHERE id = other_service) THEN
    RAISE EXCEPTION 'FAIL unpublished service or active listing exclusion from public reads';
  END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', provider_user::text, true);
  SET LOCAL ROLE authenticated;
  IF NOT EXISTS (SELECT 1 FROM public.provider_services WHERE id = listing) THEN
    RAISE EXCEPTION 'FAIL owner lost historical listing';
  END IF;
  UPDATE public.provider_services SET custom_pricing = '{"amount":1300}' WHERE id = listing;
  UPDATE public.provider_services SET is_active = false WHERE id = listing;
  BEGIN
    UPDATE public.provider_services SET is_active = true WHERE id = listing;
    RAISE EXCEPTION 'FAIL owner re-enabled an unpublished offering';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This service is currently unavailable.' THEN RAISE; END IF;
    pass := pass + 1;
  END;
  RESET ROLE;
  SET LOCAL ROLE service_role;

  BEGIN
    INSERT INTO public.bookings (customer_id, provider_id, service_id, service_type_id, booking_flow_type, status)
    VALUES (customer, provider, service, service_type, 'standard', 'submitted');
    RAISE EXCEPTION 'FAIL unpublished service was booked';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This service is currently unavailable.' THEN RAISE; END IF;
    pass := pass + 1;
  END;
  BEGIN
    UPDATE public.bookings SET status = 'submitted' WHERE id = draft_booking;
    RAISE EXCEPTION 'FAIL an unpublished service draft was submitted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This service is currently unavailable.' THEN RAISE; END IF;
    pass := pass + 1;
  END;
  UPDATE public.bookings SET status = 'in_progress' WHERE id = confirmed_booking;
  IF NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = confirmed_booking AND status = 'in_progress') THEN
    RAISE EXCEPTION 'FAIL unpublishing broke an existing appointment';
  END IF;

  SELECT updated_at INTO version FROM public.service_subcategories WHERE id = subcategory;
  PERFORM public.save_service_catalog_entry('subcategory', administrator, '{"is_active":false}', subcategory, version);
  SELECT updated_at INTO version FROM public.services WHERE id = service;
  BEGIN
    PERFORM public.save_service_catalog_entry('service', administrator, '{"is_active":true}', service, version);
    RAISE EXCEPTION 'FAIL a service was published below an unpublished subcategory';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Choose an active subcategory.' THEN RAISE; END IF;
    pass := pass + 1;
  END;

  SELECT updated_at INTO version FROM public.services WHERE id = other_service;
  PERFORM public.save_service_catalog_entry('service', administrator, '{"is_active":false}', other_service, version);
  SELECT updated_at INTO version FROM public.service_categories WHERE id = category;
  PERFORM public.save_service_catalog_entry('category', administrator, '{"is_active":false}', category, version);
  IF EXISTS (SELECT 1 FROM public.service_providers WHERE id = provider AND min_price IS NOT NULL)
    OR EXISTS (SELECT 1 FROM public.service_catalog_public WHERE category_id = category) THEN
    RAISE EXCEPTION 'FAIL unpublishing all services left a public catalog offering or a stale price';
  END IF;
  pass := pass + 1;

  RESET ROLE;
  RAISE EXCEPTION 'ADMIN_SERVICE_CATALOG_RESULT pass=% fail=0', pass;
END
$$;
