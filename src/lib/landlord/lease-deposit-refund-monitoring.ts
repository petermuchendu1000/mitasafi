import "server-only";

import { z } from "zod";
import { getDepositRefundMonitoringAccounts } from "@/lib/payments/deposit-refund-monitoring-config";
import { createAdminClient } from "@/lib/supabase/admin";

const monitoring = z.object({
  last_checked_at: z.string().datetime({ offset: true }),
  provider_observation: z.enum([
    "not_found",
    "pending",
    "reconciled",
    "review",
    "unavailable",
  ]),
});
export type DepositRefundMonitoring = z.infer<typeof monitoring>;

export async function readDepositRefundMonitoring({
  actor,
  side,
  statementId,
}: {
  actor: string;
  side: "landlord" | "tenant";
  statementId: string;
}) {
  try {
    const response = await createAdminClient()
      .rpc("get_lease_deposit_refund_monitoring", {
        p_actor_id: actor,
        p_side: side,
        p_statement_id: statementId,
      })
      .abortSignal(AbortSignal.timeout(5_000));
    if (response.error) return { state: "unavailable" } as const;
    if (response.data === null)
      return getDepositRefundMonitoringAccounts()
        ? ({ state: "missing" } as const)
        : ({ state: "disabled" } as const);
    const parsed = monitoring.safeParse(response.data);
    if (parsed.success) return { state: "ready", data: parsed.data } as const;
  } catch {
    return { state: "unavailable" } as const;
  }
  return { state: "unavailable" } as const;
}

export type DepositRefundMonitoringResult = Awaited<
  ReturnType<typeof readDepositRefundMonitoring>
>;
