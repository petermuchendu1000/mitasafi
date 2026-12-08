import "server-only";

import { rentEtimsList } from "@/lib/landlord/rent-etims";
import { createAdminClient } from "@/lib/supabase/admin";

export async function readTenantTaxInvoices(
  actorId: string,
  limit = 25,
  offset = 0,
  timeout = 7_000,
) {
  try {
    const result = await createAdminClient()
      .rpc("get_tenant_rent_etims_list", {
        p_actor_id: actorId,
        p_limit: limit,
        p_offset: offset,
      })
      .abortSignal(AbortSignal.timeout(timeout));
    const parsed = rentEtimsList.safeParse(result.data);
    return !result.error && parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
