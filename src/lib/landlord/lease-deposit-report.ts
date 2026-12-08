import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { leaseDepositList, leaseDepositPageSize } from "./lease-deposits";

export async function readLeaseDeposits({
  actor,
  side,
  leaseId,
  page,
}: {
  actor: string;
  side: "landlord" | "tenant";
  leaseId?: string | null;
  page: number;
}) {
  try {
    const response = await createAdminClient()
      .rpc("get_lease_deposits", {
        p_actor_id: actor,
        p_side: side,
        p_offset: (page - 1) * leaseDepositPageSize,
        ...(leaseId && { p_lease_id: leaseId }),
      })
      .abortSignal(AbortSignal.timeout(8_000));
    if (response.error) return { state: "unavailable" } as const;
    if (response.data === null && leaseId) return { state: "lease" } as const;
    const result = leaseDepositList.safeParse(response.data);
    if (
      result.success &&
      (!leaseId || result.data.rows.every((row) => row.lease_id === leaseId))
    )
      return { state: "ready", data: result.data } as const;
  } catch {
    return { state: "unavailable" } as const;
  }
  return { state: "unavailable" } as const;
}
