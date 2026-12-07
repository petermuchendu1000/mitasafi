-- These markers are rare. A partial index narrows the rows before checking
-- legacy dates and sorting, without indexing any personal details.
CREATE INDEX IF NOT EXISTS profiles_privacy_request_queue
  ON public.profiles (id)
  WHERE metadata ? 'deletion_requested_at'
    AND metadata -> 'deletion_requested_at' <> 'null'::jsonb;

CREATE OR REPLACE FUNCTION public.list_admin_privacy_requests(
  p_admin_id uuid,
  p_status text,
  p_before_requested_at timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 26
) RETURNS TABLE (id uuid, requested_at timestamptz, erased_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  unreadable_date constant timestamptz := '0001-01-01 00:00:00+00';
BEGIN
  IF NOT public.admin_audit_live_profile(p_admin_id) OR NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_admin_id AND role = 'admin' AND is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('pending', 'completed')
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 26
    OR (p_before_requested_at IS NULL) <> (p_before_id IS NULL)
    OR (p_before_requested_at IS NOT NULL AND NOT isfinite(p_before_requested_at)) THEN
    RAISE EXCEPTION 'Invalid privacy queue filters.' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH request_rows AS MATERIALIZED (
    SELECT profile.id,
      CASE WHEN (marker.erased_at IS NULL AND NOT marker.tombstone)
        OR (marker.tombstone AND dates.erased_at IS NOT NULL)
        THEN public.admin_privacy_request_date(profile.metadata->>'deletion_requested_at') END AS requested_at,
      dates.erased_at
    FROM public.profiles AS profile
    CROSS JOIN LATERAL (SELECT profile.metadata->>'erased_at' AS erased_at,
      profile.email = 'erased-' || replace(profile.id::text, '-', '') || '@erased.invalid' AS tombstone) AS marker
    CROSS JOIN LATERAL (SELECT CASE WHEN marker.tombstone
      THEN public.admin_privacy_request_date(marker.erased_at) END AS erased_at) AS dates
    WHERE profile.metadata ? 'deletion_requested_at'
      AND profile.metadata->'deletion_requested_at' <> 'null'::jsonb
  )
  SELECT request_rows.id, request_rows.requested_at, request_rows.erased_at
  FROM request_rows
  WHERE CASE p_status
    WHEN 'pending' THEN request_rows.erased_at IS NULL AND (p_before_id IS NULL OR
      (coalesce(request_rows.requested_at, unreadable_date), request_rows.id) > (p_before_requested_at, p_before_id))
    ELSE request_rows.erased_at IS NOT NULL AND (p_before_id IS NULL OR
      (request_rows.erased_at, request_rows.id) < (p_before_requested_at, p_before_id))
    END
  ORDER BY
    CASE WHEN p_status = 'pending' THEN coalesce(request_rows.requested_at, unreadable_date) END ASC,
    CASE WHEN p_status = 'pending' THEN request_rows.id END ASC,
    request_rows.erased_at DESC, request_rows.id DESC
  LIMIT p_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.list_admin_privacy_requests(uuid, text, timestamptz, uuid, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_admin_privacy_requests(uuid, text, timestamptz, uuid, integer)
  TO service_role;
