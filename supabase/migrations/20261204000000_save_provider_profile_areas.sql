-- Save profile coverage in one transaction while preserving per-service coverage.
CREATE OR REPLACE FUNCTION public.save_provider_profile_areas(
  p_provider_id uuid,
  p_base_id uuid,
  p_area_ids uuid[],
  p_radius integer
)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  base_name text;
  selected_names text[];
  valid_count integer;
BEGIN
  SELECT name INTO base_name
  FROM public.neighborhoods
  WHERE id = p_base_id AND is_active;

  SELECT array_agg(DISTINCT name), count(*) INTO selected_names, valid_count
  FROM public.neighborhoods
  WHERE id = ANY(p_area_ids) AND is_active;

  IF base_name IS NULL
    OR coalesce(cardinality(p_area_ids), 0) NOT BETWEEN 1 AND 10
    OR NOT coalesce(p_base_id = ANY(p_area_ids), false)
    OR valid_count <> cardinality(p_area_ids)
    OR p_radius IS NULL OR p_radius NOT BETWEEN 5 AND 50 THEN
    RAISE EXCEPTION 'Invalid service area selection' USING ERRCODE = '22023';
  END IF;

  -- Lock saves for this provider before changing coverage rows.
  UPDATE public.service_providers
  SET primary_location = base_name, service_radius_km = p_radius, updated_at = now()
  WHERE id = p_provider_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Provider not found';
  END IF;

  -- Keep historical areas outside the current catalogue.
  DELETE FROM public.provider_service_areas AS coverage
  WHERE coverage.provider_id = p_provider_id
    AND coverage.service_id IS NULL
    AND coalesce(coverage.area_type, 'neighborhood') = 'neighborhood'
    AND NOT coverage.area_name = ANY(selected_names)
    AND EXISTS (
      SELECT 1 FROM public.neighborhoods AS location
      WHERE location.name = coverage.area_name AND location.is_active
    );

  UPDATE public.provider_service_areas
  SET is_primary_area = (area_name = base_name)
  WHERE provider_id = p_provider_id AND service_id IS NULL
    AND is_primary_area IS DISTINCT FROM (area_name = base_name);

  INSERT INTO public.provider_service_areas (
    provider_id, area_name, area_type, is_primary_area
  )
  SELECT p_provider_id, selected.name, 'neighborhood', selected.name = base_name
  FROM unnest(selected_names) AS selected(name)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.provider_service_areas AS coverage
    WHERE coverage.provider_id = p_provider_id
      AND coverage.service_id IS NULL
      AND coverage.area_name = selected.name
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_provider_profile_areas(uuid, uuid, uuid[], integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_provider_profile_areas(uuid, uuid, uuid[], integer)
  TO service_role;
