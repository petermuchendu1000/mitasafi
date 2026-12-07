-- A publication adds every inbox row in one transaction. The scoped timeout
-- leaves room for large audiences without changing other REST queries.
ALTER FUNCTION public.mutate_admin_announcement(uuid, text, uuid, text, text, text, timestamptz, integer)
  SET statement_timeout TO '30s';

NOTIFY pgrst, 'reload schema';
