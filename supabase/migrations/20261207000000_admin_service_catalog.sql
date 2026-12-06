-- Keep historical joins on the base tables, and use this live view for the
-- catalog that customers and providers can use for new work.
CREATE OR REPLACE VIEW public.service_catalog_public WITH (security_invoker = true) AS
SELECT service.*, category.name AS category_name, category.slug AS category_slug, category.icon AS category_icon,
  subcategory.name AS subcategory_name, subcategory.slug AS subcategory_slug,
  category.slug || '/' || COALESCE(subcategory.slug, '') || '/' || service.slug AS full_path,
  setweight(to_tsvector('english', service.name), 'A') ||
    setweight(to_tsvector('english', COALESCE(service.description, '')), 'B') ||
    setweight(to_tsvector('english', category.name), 'C') ||
    setweight(to_tsvector('english', COALESCE(subcategory.name, '')), 'C') AS search_vector
FROM public.services AS service
JOIN public.service_categories AS category ON category.id = service.category_id
LEFT JOIN public.service_subcategories AS subcategory ON subcategory.id = service.subcategory_id
WHERE service.is_active IS TRUE AND category.is_active IS TRUE
  AND (service.subcategory_id IS NULL OR (subcategory.category_id = service.category_id AND subcategory.is_active IS TRUE));

REVOKE ALL ON public.service_catalog_public FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.service_catalog_public TO anon, authenticated, service_role;

DROP POLICY IF EXISTS provider_services_select_public ON public.provider_services;
CREATE POLICY provider_services_select_public ON public.provider_services
  FOR SELECT TO anon, authenticated USING (
    is_active IS TRUE AND EXISTS (
      SELECT 1 FROM public.service_providers AS provider
      WHERE provider.id = provider_services.provider_id
        AND provider.is_active IS TRUE AND provider.account_status = 'active'
    ) AND EXISTS (SELECT 1 FROM public.service_catalog_public WHERE id = provider_services.service_id)
  );

-- The legacy materialized view still provides labels for historical listings.
-- Its refresh is a trigger operation, and the service-role writer is not its owner.
CREATE OR REPLACE FUNCTION public.refresh_services_with_categories()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.services_with_categories;
  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION public.refresh_services_with_categories() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.stamp_service_catalog_update()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := GREATEST(clock_timestamp(), OLD.updated_at + interval '1 microsecond');
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS update_service_categories_updated_at ON public.service_categories;
CREATE TRIGGER update_service_categories_updated_at BEFORE UPDATE ON public.service_categories
  FOR EACH ROW EXECUTE FUNCTION public.stamp_service_catalog_update();
DROP TRIGGER IF EXISTS update_service_subcategories_updated_at ON public.service_subcategories;
CREATE TRIGGER update_service_subcategories_updated_at BEFORE UPDATE ON public.service_subcategories
  FOR EACH ROW EXECUTE FUNCTION public.stamp_service_catalog_update();
DROP TRIGGER IF EXISTS update_services_updated_at ON public.services;
CREATE TRIGGER update_services_updated_at BEFORE UPDATE ON public.services
  FOR EACH ROW EXECUTE FUNCTION public.stamp_service_catalog_update();

REVOKE ALL ON FUNCTION public.stamp_service_catalog_update() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_service_catalog_booking_admission()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  selected_category_id uuid;
  selected_subcategory_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.status <> 'submitted' OR (
    OLD.status <> 'draft' AND OLD.service_id IS NOT DISTINCT FROM NEW.service_id
      AND OLD.service_type_id IS NOT DISTINCT FROM NEW.service_type_id
  )) THEN
    RETURN NEW;
  END IF;

  -- All inserts serialize with catalog edits because even a draft freezes the
  -- service's existing capabilities. Old appointments continue independently.
  PERFORM pg_advisory_xact_lock_shared(84093, 1);
  IF NEW.status <> 'submitted' THEN
    RETURN NEW;
  END IF;

  SELECT service.category_id, service.subcategory_id INTO selected_category_id, selected_subcategory_id
  FROM public.services AS service JOIN public.service_categories AS category ON category.id = service.category_id
  WHERE service.id = NEW.service_id AND service.service_type_id = NEW.service_type_id
    AND service.is_active IS TRUE AND category.is_active IS TRUE
  FOR SHARE OF service, category;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This service is currently unavailable.';
  END IF;

  IF selected_subcategory_id IS NOT NULL THEN
    PERFORM 1 FROM public.service_subcategories AS subcategory
    WHERE subcategory.id = selected_subcategory_id AND subcategory.category_id = selected_category_id AND subcategory.is_active IS TRUE
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'This service is currently unavailable.';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS enforce_service_catalog_booking_admission ON public.bookings;
DROP TRIGGER IF EXISTS "00_catalog_booking_admission" ON public.bookings;
CREATE TRIGGER "00_catalog_booking_admission"
  BEFORE INSERT OR UPDATE OF status, service_id, service_type_id ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_service_catalog_booking_admission();

REVOKE ALL ON FUNCTION public.enforce_service_catalog_booking_admission() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_service_catalog_listing_admission()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(84093, 1);
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW.is_active IS NOT TRUE OR (TG_OP = 'UPDATE' AND OLD.is_active IS TRUE AND OLD.service_id IS NOT DISTINCT FROM NEW.service_id) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.service_catalog_public WHERE id = NEW.service_id) THEN
    RAISE EXCEPTION 'This service is currently unavailable.';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS enforce_service_catalog_listing_admission ON public.provider_services;
CREATE TRIGGER enforce_service_catalog_listing_admission
  BEFORE INSERT OR DELETE OR UPDATE OF is_active, service_id, provider_id, custom_pricing ON public.provider_services
  FOR EACH ROW EXECUTE FUNCTION public.enforce_service_catalog_listing_admission();

REVOKE ALL ON FUNCTION public.enforce_service_catalog_listing_admission() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.save_service_catalog_entry(
  p_kind text,
  p_admin_id uuid,
  p_values jsonb,
  p_id uuid DEFAULT NULL,
  p_expected_updated_at timestamptz DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $$
DECLARE
  entry_id uuid := COALESCE(p_id, gen_random_uuid());
  catalog_table text;
  allowed_fields text[];
  previous jsonb;
  proposed jsonb;
  new_category public.service_categories;
  new_subcategory public.service_subcategories;
  new_service public.services;
  parent_category public.service_categories;
  parent_subcategory public.service_subcategories;
  old_capabilities public.service_capabilities;
  new_capabilities public.service_capabilities;
  old_requirements public.service_verification_requirements;
  new_requirements public.service_verification_requirements;
  capability_payload jsonb;
  requirement_payload jsonb;
  capability_fields text[] := ARRAY['supports_emergency', 'emergency_response_sla_minutes', 'is_recurring_capable',
    'min_booking_notice_hours', 'supports_multi_location', 'travel_fee_applies', 'materials_provided_by_provider',
    'materials_provided_by_customer', 'requires_site_visit_default', 'allows_remote_service'];
  requirement_fields text[] := ARRAY['min_verification_level', 'background_check_required', 'certification_required',
    'certification_description', 'min_experience_years', 'reference_count_required', 'insurance_required', 'review_sla_hours'];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_roles
    WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE) THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;

  CASE p_kind
    WHEN 'category' THEN
      catalog_table := 'service_categories';
      allowed_fields := ARRAY['name', 'slug', 'description', 'is_active', 'is_primary', 'display_order', 'icon', 'meta_title', 'meta_description'];
    WHEN 'subcategory' THEN
      catalog_table := 'service_subcategories';
      allowed_fields := ARRAY['name', 'slug', 'description', 'is_active', 'category_id', 'display_order'];
    WHEN 'service' THEN
      catalog_table := 'services';
      allowed_fields := ARRAY['name', 'slug', 'description', 'short_description', 'is_active', 'category_id', 'subcategory_id',
        'service_type_id', 'requires_site_visit', 'meta_title', 'meta_description', 'keywords', 'capabilities', 'requirements'];
    ELSE
      RAISE EXCEPTION 'Choose a catalog entry type.';
  END CASE;

  IF jsonb_typeof(p_values) IS DISTINCT FROM 'object' OR p_values - allowed_fields <> '{}'::jsonb THEN
    RAISE EXCEPTION 'Provide valid catalog fields.';
  END IF;

  -- Booking writes use the shared form of this lock. Only catalog writes take
  -- it exclusively, so activation, archival and child reassignment serialize.
  PERFORM pg_advisory_xact_lock(84093, 1);
  IF p_id IS NOT NULL THEN
    EXECUTE format('SELECT to_jsonb(entry) FROM public.%I AS entry WHERE id = $1 FOR UPDATE', catalog_table)
      INTO previous USING p_id;
    IF previous IS NULL OR (previous->>'updated_at')::timestamptz IS DISTINCT FROM p_expected_updated_at THEN
      RETURN NULL;
    END IF;
  END IF;
  proposed := '{"is_active":false,"is_primary":true,"display_order":0,"requires_site_visit":false,"keywords":[]}'::jsonb
    || COALESCE(previous, '{}'::jsonb) || p_values;

  IF NULLIF(btrim(proposed->>'name'), '') IS NULL OR proposed->>'slug' IS NULL
    OR proposed->>'slug' !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR proposed->>'is_active' IS NULL THEN
    RAISE EXCEPTION 'Enter a name, a valid slug and a publication status.';
  END IF;

  IF p_kind = 'category' THEN
    new_category := jsonb_populate_record(NULL::public.service_categories, proposed);
    IF new_category.is_active IS FALSE AND (previous->>'is_active')::boolean IS TRUE AND (
      EXISTS (SELECT 1 FROM public.service_subcategories WHERE category_id = entry_id AND is_active IS TRUE)
      OR EXISTS (SELECT 1 FROM public.services WHERE category_id = entry_id AND is_active IS TRUE)
    ) THEN
      RAISE EXCEPTION 'Unpublish active subcategories and services before unpublishing this category.';
    END IF;

    INSERT INTO public.service_categories (id, name, slug, description, icon, is_primary, display_order, is_active, meta_title, meta_description)
    VALUES (entry_id, btrim(new_category.name), new_category.slug, new_category.description, new_category.icon, new_category.is_primary,
      new_category.display_order, new_category.is_active, new_category.meta_title, new_category.meta_description)
    ON CONFLICT (id) DO UPDATE SET
      (name, slug, description, icon, is_primary, display_order, is_active, meta_title, meta_description) =
      (EXCLUDED.name, EXCLUDED.slug, EXCLUDED.description, EXCLUDED.icon, EXCLUDED.is_primary, EXCLUDED.display_order,
        EXCLUDED.is_active, EXCLUDED.meta_title, EXCLUDED.meta_description);
  ELSE
    SELECT * INTO parent_category FROM public.service_categories WHERE id = (proposed->>'category_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Choose a parent category.';
    END IF;
    IF (proposed->>'is_active')::boolean AND parent_category.is_active IS NOT TRUE THEN
      RAISE EXCEPTION 'Choose an active parent category.';
    END IF;

    IF p_kind = 'subcategory' THEN
      new_subcategory := jsonb_populate_record(NULL::public.service_subcategories, proposed);
      IF previous IS NOT NULL AND (previous->>'category_id')::uuid IS DISTINCT FROM new_subcategory.category_id
        AND EXISTS (SELECT 1 FROM public.services WHERE subcategory_id = entry_id) THEN
        RAISE EXCEPTION 'Move its services before moving this subcategory.';
      END IF;
      IF new_subcategory.is_active IS FALSE AND (previous->>'is_active')::boolean IS TRUE
        AND EXISTS (SELECT 1 FROM public.services WHERE subcategory_id = entry_id AND is_active IS TRUE) THEN
        RAISE EXCEPTION 'Unpublish active services before unpublishing this subcategory.';
      END IF;

      INSERT INTO public.service_subcategories (id, name, slug, description, category_id, display_order, is_active)
      VALUES (entry_id, btrim(new_subcategory.name), new_subcategory.slug, new_subcategory.description,
        new_subcategory.category_id, new_subcategory.display_order, new_subcategory.is_active)
      ON CONFLICT (id) DO UPDATE SET
        (name, slug, description, category_id, display_order, is_active) =
        (EXCLUDED.name, EXCLUDED.slug, EXCLUDED.description, EXCLUDED.category_id, EXCLUDED.display_order, EXCLUDED.is_active);
    ELSE
      new_service := jsonb_populate_record(NULL::public.services, proposed);
      IF new_service.subcategory_id IS NOT NULL THEN
        SELECT * INTO parent_subcategory FROM public.service_subcategories WHERE id = new_service.subcategory_id;
        IF NOT FOUND OR parent_subcategory.category_id IS DISTINCT FROM new_service.category_id THEN
          RAISE EXCEPTION 'This subcategory belongs to another category.';
        END IF;
        IF new_service.is_active AND parent_subcategory.is_active IS NOT TRUE THEN
          RAISE EXCEPTION 'Choose an active subcategory.';
        END IF;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.service_types WHERE id = new_service.service_type_id) THEN
        RAISE EXCEPTION 'Choose a valid service type.';
      END IF;

      INSERT INTO public.services (id, name, slug, description, short_description, category_id, subcategory_id,
        service_type_id, is_active, requires_site_visit, meta_title, meta_description, keywords)
      VALUES (entry_id, btrim(new_service.name), new_service.slug, new_service.description, new_service.short_description,
        new_service.category_id, new_service.subcategory_id, new_service.service_type_id, new_service.is_active,
        new_service.requires_site_visit, new_service.meta_title, new_service.meta_description, new_service.keywords)
      ON CONFLICT (id) DO UPDATE SET
        (name, slug, description, short_description, category_id, subcategory_id, service_type_id, is_active,
          requires_site_visit, meta_title, meta_description, keywords) =
        (EXCLUDED.name, EXCLUDED.slug, EXCLUDED.description, EXCLUDED.short_description, EXCLUDED.category_id,
          EXCLUDED.subcategory_id, EXCLUDED.service_type_id, EXCLUDED.is_active, EXCLUDED.requires_site_visit,
          EXCLUDED.meta_title, EXCLUDED.meta_description, EXCLUDED.keywords);
    END IF;
  END IF;

  capability_payload := p_values->'capabilities';
  IF capability_payload IS NOT NULL THEN
    SELECT * INTO old_capabilities FROM public.service_capabilities WHERE service_id = entry_id FOR UPDATE;
    IF capability_payload = 'null'::jsonb THEN
      IF old_capabilities.service_id IS NOT NULL THEN
        IF old_capabilities.is_immutable IS TRUE OR EXISTS (SELECT 1 FROM public.bookings WHERE service_id = entry_id) THEN
          RAISE EXCEPTION 'Service capabilities are locked after the first booking.';
        END IF;
        DELETE FROM public.service_capabilities WHERE service_id = entry_id;
      END IF;
    ELSE
      IF jsonb_typeof(capability_payload) <> 'object' OR capability_payload - capability_fields <> '{}'::jsonb THEN
        RAISE EXCEPTION 'Provide valid service capabilities.';
      END IF;
      new_capabilities := jsonb_populate_record(NULL::public.service_capabilities,
        '{"supports_emergency":false,"is_recurring_capable":false,"min_booking_notice_hours":24,"supports_multi_location":false,
          "travel_fee_applies":false,"materials_provided_by_provider":false,"materials_provided_by_customer":false,
          "requires_site_visit_default":false,"allows_remote_service":false}'::jsonb
        || CASE WHEN old_capabilities.service_id IS NULL THEN '{}'::jsonb ELSE to_jsonb(old_capabilities) END
        || capability_payload);
      IF to_jsonb(new_capabilities) IS DISTINCT FROM to_jsonb(old_capabilities) THEN
        IF old_capabilities.is_immutable IS TRUE OR EXISTS (SELECT 1 FROM public.bookings WHERE service_id = entry_id) THEN
          RAISE EXCEPTION 'Service capabilities are locked after the first booking.';
        END IF;
        IF new_capabilities.min_booking_notice_hours < 0 OR new_capabilities.emergency_response_sla_minutes <= 0
          OR (new_capabilities.supports_emergency IS TRUE AND new_capabilities.emergency_response_sla_minutes IS NULL) THEN
          RAISE EXCEPTION 'Enter valid notice hours and an emergency response time when emergency support is enabled.';
        END IF;
        INSERT INTO public.service_capabilities (service_id, supports_emergency, emergency_response_sla_minutes,
          is_recurring_capable, min_booking_notice_hours, supports_multi_location, travel_fee_applies,
          materials_provided_by_provider, materials_provided_by_customer, requires_site_visit_default, allows_remote_service)
        VALUES (entry_id, new_capabilities.supports_emergency, new_capabilities.emergency_response_sla_minutes,
          new_capabilities.is_recurring_capable, new_capabilities.min_booking_notice_hours, new_capabilities.supports_multi_location,
          new_capabilities.travel_fee_applies, new_capabilities.materials_provided_by_provider, new_capabilities.materials_provided_by_customer,
          new_capabilities.requires_site_visit_default, new_capabilities.allows_remote_service)
        ON CONFLICT (service_id) DO UPDATE SET
          (supports_emergency, emergency_response_sla_minutes, is_recurring_capable, min_booking_notice_hours, supports_multi_location,
            travel_fee_applies, materials_provided_by_provider, materials_provided_by_customer, requires_site_visit_default, allows_remote_service) =
          (EXCLUDED.supports_emergency, EXCLUDED.emergency_response_sla_minutes, EXCLUDED.is_recurring_capable, EXCLUDED.min_booking_notice_hours,
            EXCLUDED.supports_multi_location, EXCLUDED.travel_fee_applies, EXCLUDED.materials_provided_by_provider,
            EXCLUDED.materials_provided_by_customer, EXCLUDED.requires_site_visit_default, EXCLUDED.allows_remote_service);
      END IF;
    END IF;
  END IF;

  requirement_payload := p_values->'requirements';
  IF requirement_payload IS NOT NULL THEN
    SELECT * INTO old_requirements FROM public.service_verification_requirements WHERE service_id = entry_id FOR UPDATE;
    IF requirement_payload = 'null'::jsonb THEN
      IF old_requirements.auto_approve_conditions IS NOT NULL THEN
        RAISE EXCEPTION 'Requirements with automatic approval rules cannot be cleared here.';
      END IF;
      DELETE FROM public.service_verification_requirements WHERE service_id = entry_id;
    ELSE
      IF jsonb_typeof(requirement_payload) <> 'object' OR requirement_payload - requirement_fields <> '{}'::jsonb THEN
        RAISE EXCEPTION 'Provide valid verification requirements.';
      END IF;
      new_requirements := jsonb_populate_record(NULL::public.service_verification_requirements,
        '{"min_verification_level":"basic","background_check_required":false,"certification_required":false,
          "min_experience_years":0,"reference_count_required":0,"insurance_required":false,"review_sla_hours":72}'::jsonb
        || CASE WHEN old_requirements.service_id IS NULL THEN '{}'::jsonb ELSE to_jsonb(old_requirements) END
        || requirement_payload);
      IF new_requirements.min_experience_years < 0 OR new_requirements.reference_count_required < 0
        OR new_requirements.review_sla_hours <= 0 THEN
        RAISE EXCEPTION 'Enter valid experience, reference count and review hours.';
      END IF;
      INSERT INTO public.service_verification_requirements (service_id, min_verification_level, background_check_required,
        certification_required, certification_description, min_experience_years, reference_count_required, insurance_required,
        review_sla_hours)
      VALUES (entry_id, new_requirements.min_verification_level, new_requirements.background_check_required,
        new_requirements.certification_required, new_requirements.certification_description, new_requirements.min_experience_years,
        new_requirements.reference_count_required, new_requirements.insurance_required, new_requirements.review_sla_hours)
      ON CONFLICT (service_id) DO UPDATE SET
        (min_verification_level, background_check_required, certification_required, certification_description,
          min_experience_years, reference_count_required, insurance_required, review_sla_hours) =
        (EXCLUDED.min_verification_level, EXCLUDED.background_check_required, EXCLUDED.certification_required,
          EXCLUDED.certification_description, EXCLUDED.min_experience_years, EXCLUDED.reference_count_required,
          EXCLUDED.insurance_required, EXCLUDED.review_sla_hours);
    END IF;
  END IF;

  -- Price recalculation locks provider rows. Verify the admin role under lock
  -- afterwards to preserve the provider/role write order in account erasure.
  PERFORM 1 FROM public.user_roles WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;

  INSERT INTO public.audit_log (user_id, user_role, action, entity_type, entity_id, details)
  VALUES (p_admin_id, 'admin', CASE WHEN p_id IS NULL THEN 'service_catalog_created' ELSE 'service_catalog_updated' END,
    catalog_table, entry_id, jsonb_build_object('kind', p_kind, 'changes', p_values));
  RETURN entry_id;
END
$$;

REVOKE ALL ON FUNCTION public.save_service_catalog_entry(text, uuid, jsonb, uuid, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_service_catalog_entry(text, uuid, jsonb, uuid, timestamptz) TO service_role;

-- Browse filters and sorts in SQL on service_providers.min_price. Retain that
-- contract while excluding provider offers for unpublished catalog entries.
CREATE OR REPLACE FUNCTION public.recalculate_published_provider_min_price(p_provider_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  published_minimum numeric;
BEGIN
  PERFORM 1 FROM public.service_providers WHERE id = p_provider_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT MIN(CASE WHEN offer.amount ~ '^[0-9]{1,8}(\.[0-9]{1,2})?$' THEN NULLIF(offer.amount::numeric, 0) END)
  INTO published_minimum
  FROM public.provider_services AS listing
  JOIN public.service_catalog_public AS published ON published.id = listing.service_id
  CROSS JOIN LATERAL (SELECT listing.custom_pricing->>'amount' AS amount) AS offer
  WHERE listing.provider_id = p_provider_id AND listing.is_active IS TRUE;

  UPDATE public.service_providers SET min_price = published_minimum
  WHERE id = p_provider_id AND min_price IS DISTINCT FROM published_minimum;
END
$$;

CREATE OR REPLACE FUNCTION public.fn_update_provider_min_price()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.provider_id IS DISTINCT FROM NEW.provider_id THEN
    PERFORM public.recalculate_published_provider_min_price(LEAST(OLD.provider_id, NEW.provider_id));
    PERFORM public.recalculate_published_provider_min_price(GREATEST(OLD.provider_id, NEW.provider_id));
  ELSE
    PERFORM public.recalculate_published_provider_min_price(COALESCE(NEW.provider_id, OLD.provider_id));
  END IF;
  RETURN COALESCE(NEW, OLD);
END
$$;

DROP TRIGGER IF EXISTS trg_update_provider_min_price ON public.provider_services;
CREATE TRIGGER trg_update_provider_min_price
  AFTER INSERT OR DELETE OR UPDATE OF custom_pricing, is_active, service_id, provider_id ON public.provider_services
  FOR EACH ROW EXECUTE FUNCTION public.fn_update_provider_min_price();

CREATE OR REPLACE FUNCTION public.refresh_provider_min_prices_after_catalog_change()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  affected_provider uuid;
BEGIN
  FOR affected_provider IN
    SELECT DISTINCT listing.provider_id FROM public.provider_services AS listing
    JOIN public.services AS service ON service.id = listing.service_id
    WHERE listing.is_active IS TRUE AND CASE TG_TABLE_NAME
      WHEN 'services' THEN service.id = NEW.id
      WHEN 'service_categories' THEN service.category_id = NEW.id
      WHEN 'service_subcategories' THEN service.subcategory_id = NEW.id
    END
    ORDER BY listing.provider_id
  LOOP
    PERFORM public.recalculate_published_provider_min_price(affected_provider);
  END LOOP;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS refresh_provider_min_prices_after_catalog_change ON public.services;
CREATE TRIGGER refresh_provider_min_prices_after_catalog_change
  AFTER UPDATE OF is_active, category_id, subcategory_id ON public.services FOR EACH ROW
  WHEN (OLD.is_active IS DISTINCT FROM NEW.is_active OR OLD.category_id IS DISTINCT FROM NEW.category_id
    OR OLD.subcategory_id IS DISTINCT FROM NEW.subcategory_id)
  EXECUTE FUNCTION public.refresh_provider_min_prices_after_catalog_change();

DROP TRIGGER IF EXISTS refresh_provider_min_prices_after_catalog_change ON public.service_subcategories;
CREATE TRIGGER refresh_provider_min_prices_after_catalog_change
  AFTER UPDATE OF is_active, category_id ON public.service_subcategories FOR EACH ROW
  WHEN (OLD.is_active IS DISTINCT FROM NEW.is_active OR OLD.category_id IS DISTINCT FROM NEW.category_id)
  EXECUTE FUNCTION public.refresh_provider_min_prices_after_catalog_change();

DROP TRIGGER IF EXISTS refresh_provider_min_prices_after_catalog_change ON public.service_categories;
CREATE TRIGGER refresh_provider_min_prices_after_catalog_change
  AFTER UPDATE OF is_active ON public.service_categories FOR EACH ROW
  WHEN (OLD.is_active IS DISTINCT FROM NEW.is_active)
  EXECUTE FUNCTION public.refresh_provider_min_prices_after_catalog_change();

REVOKE ALL ON FUNCTION public.recalculate_published_provider_min_price(uuid), public.fn_update_provider_min_price(),
  public.refresh_provider_min_prices_after_catalog_change() FROM PUBLIC, anon, authenticated;

-- Fix only providers that previously included an unpublished offer in the
-- browse floor, preserving providers with no such offers.
SELECT public.recalculate_published_provider_min_price(affected.provider_id)
FROM (
  SELECT DISTINCT listing.provider_id FROM public.provider_services AS listing
  WHERE listing.is_active IS TRUE AND listing.custom_pricing->>'amount' IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.service_catalog_public AS published WHERE published.id = listing.service_id)
  ORDER BY listing.provider_id
) AS affected;
