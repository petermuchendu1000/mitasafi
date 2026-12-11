-- Claim limits are application records and follow the shared profile identity.
-- Repoint installations that already applied the original tenant-link migration.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tenant_account_claim_limits'::regclass
      AND conname = 'tenant_account_claim_limits_actor_id_fkey'
      AND confrelid = 'public.profiles'::regclass
      AND convalidated
  ) THEN
    RETURN;
  END IF;

  ALTER TABLE public.tenant_account_claim_limits
    DROP CONSTRAINT IF EXISTS tenant_account_claim_limits_actor_id_fkey,
    ADD CONSTRAINT tenant_account_claim_limits_actor_id_fkey
      FOREIGN KEY (actor_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
END;
$$;
