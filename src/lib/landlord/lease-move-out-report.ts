import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { moveOutPageSize, moveOutSettlementList } from "./lease-move-out";

export async function readMoveOutSettlements({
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
      .rpc("get_lease_move_out_settlements", {
        p_actor_id: actor,
        p_side: side,
        p_offset: (page - 1) * moveOutPageSize,
        ...(leaseId && { p_lease_id: leaseId }),
      })
      .abortSignal(AbortSignal.timeout(8_000));
    if (response.error) return { state: "unavailable" } as const;
    if (response.data === null && leaseId) return { state: "lease" } as const;
    const parsed = moveOutSettlementList.safeParse(response.data);
    if (!parsed.success) return { state: "unavailable" } as const;
    if (
      (leaseId &&
        [...parsed.data.rows, ...parsed.data.history].some(
          (row) => row.lease_id !== leaseId,
        )) ||
      (!leaseId && parsed.data.history.length > 0)
    )
      return { state: "unavailable" } as const;
    return { state: "ready", data: parsed.data } as const;
  } catch {
    return { state: "unavailable" } as const;
  }
}
