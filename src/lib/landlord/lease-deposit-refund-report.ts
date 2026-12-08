import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { depositRefundReadiness } from "./lease-deposit-refunds";

export async function readDepositRefundReadiness({
  actor,
  side,
  statementId,
}: {
  actor: string;
  side: "landlord" | "tenant";
  statementId: string;
}) {
  try {
    const result = await createAdminClient()
      .rpc("get_lease_deposit_refund_readiness", {
        p_actor_id: actor,
        p_side: side,
        p_statement_id: statementId,
      })
      .abortSignal(AbortSignal.timeout(8_000));
    if (result.error) return { state: "unavailable" } as const;
    if (result.data === null) return { state: "statement" } as const;
    const parsed = depositRefundReadiness.safeParse(result.data);
    if (!parsed.success || parsed.data.statement_id !== statementId)
      return { state: "unavailable" } as const;
    const data = parsed.data;
    if (
      (side === "landlord" && (data.recipient_token || data.can_confirm)) ||
      (side === "tenant" &&
        (data.authorization_token || data.can_authorize || data.can_cancel))
    )
      return { state: "unavailable" } as const;
    return { state: "ready", data } as const;
  } catch {
    return { state: "unavailable" } as const;
  }
}
