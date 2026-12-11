import "server-only";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { depositRefundId } from "./lease-deposit-refunds";

const dispatch = z
  .object({
    state: z
      .enum([
        "queued",
        "sending",
        "pending_approval",
        "submitted",
        "review",
        "blocked",
      ])
      .nullable(),
    requested_at: z.string().datetime({ offset: true }).nullable(),
    merchant_id: depositRefundId.nullable(),
    approval_id: depositRefundId.nullish(),
  })
  .refine((data) => (data.state === null) === (data.requested_at === null));

export type DepositRefundDispatch = z.infer<typeof dispatch>;

export async function readDepositRefundDispatch(scope: {
  actor: string;
  side: "landlord" | "tenant";
  statementId: string;
}) {
  try {
    const result = await createAdminClient()
      .rpc("get_lease_deposit_refund_dispatch", {
        p_actor_id: scope.actor,
        p_side: scope.side,
        p_statement_id: scope.statementId,
      })
      .abortSignal(AbortSignal.timeout(5_000));
    const parsed = dispatch.safeParse(result.data);
    if (result.error || !parsed.success) return null;
    const data = parsed.data;
    if (scope.side === "tenant" && (data.merchant_id || data.approval_id))
      return null;
    return data;
  } catch {
    return null;
  }
}
