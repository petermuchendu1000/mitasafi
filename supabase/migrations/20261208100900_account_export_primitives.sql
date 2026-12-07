CREATE OR REPLACE FUNCTION public.account_export_checked(p_rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF jsonb_array_length(p_rows) > 2000 THEN
    RAISE EXCEPTION 'This account export contains too many records for the selected period.'
      USING ERRCODE = '54000';
  END IF;
  RETURN coalesce(p_rows, '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.account_export_checked(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
