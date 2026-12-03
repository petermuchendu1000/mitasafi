-- Replace recurring weekly hours and the associated provider settings together.
CREATE OR REPLACE FUNCTION public.save_provider_working_hours(
  p_provider_id uuid,
  p_intervals jsonb,
  p_emergency_available boolean,
  p_surcharge_type text,
  p_surcharge_amount numeric,
  p_response_time text
)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Updating the provider first serializes saves for the same provider.
  UPDATE public.service_providers
  SET emergency_available = p_emergency_available,
      emergency_surcharge_type = CASE WHEN p_emergency_available THEN p_surcharge_type END,
      emergency_surcharge_amount = CASE WHEN p_emergency_available THEN p_surcharge_amount END,
      response_time = NULLIF(p_response_time, ''),
      updated_at = now()
  WHERE id = p_provider_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Provider not found';
  END IF;

  DELETE FROM public.provider_availability_intervals
  WHERE provider_id = p_provider_id
    AND service_id IS NULL
    AND is_exception = false
    AND is_active = true
    AND recurrence_rule ~ '^FREQ=WEEKLY;BYDAY=(SU|MO|TU|WE|TH|FR|SA)$';

  INSERT INTO public.provider_availability_intervals (
    provider_id, available_from, available_to, recurrence_rule, is_exception, is_active
  )
  SELECT p_provider_id, row.available_from, row.available_to, row.recurrence_rule, false, true
  FROM jsonb_to_recordset(p_intervals)
    AS row(available_from timestamptz, available_to timestamptz, recurrence_rule text);
END;
$$;

REVOKE ALL ON FUNCTION public.save_provider_working_hours(uuid, jsonb, boolean, text, numeric, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_provider_working_hours(uuid, jsonb, boolean, text, numeric, text)
  TO service_role;
