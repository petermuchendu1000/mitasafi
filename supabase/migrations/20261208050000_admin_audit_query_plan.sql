-- A generic plan scanned 25,000 document rows on a representative stress test.
-- Planning with the current filters and limit lets the audit feed use its indexes.
ALTER FUNCTION public.list_admin_audit_events(uuid, text, text, uuid, uuid, timestamptz,
  timestamptz, timestamptz, uuid, integer) SET plan_cache_mode = 'force_custom_plan';
