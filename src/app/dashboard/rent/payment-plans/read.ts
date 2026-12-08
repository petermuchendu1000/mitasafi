import "server-only";

import { rentPaymentPlans } from "@/lib/landlord/rent-payment-plans";
import { createAdminClient } from "@/lib/supabase/admin";

export async function readTenantPaymentPlans(
  actorId: string,
  bill?: string,
  timeout = 6_000,
) {
  try {
    const { data, error } = await createAdminClient()
      .rpc("get_rent_payment_plans", {
        p_actor_id: actorId,
        p_side: "tenant",
        ...(bill && { p_bill_id: bill }),
      })
      .abortSignal(AbortSignal.timeout(timeout));
    const parsed = rentPaymentPlans.safeParse(data);
    return error || !parsed.success ? null : parsed.data;
  } catch {
    return null;
  }
}
