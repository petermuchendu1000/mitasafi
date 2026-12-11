import "server-only";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  hasDepositRefundDispatchAccount,
  isDepositRefundDispatchEnabled,
} from "./deposit-refund-dispatch-config";
import { refundEvidenceId } from "./deposit-refund-evidence";
import { getDepositRefundMonitoringAccounts } from "./deposit-refund-monitoring-config";

const sourceOutcome = z.enum([
  "eligible",
  "not_enrolled",
  "ineligible",
  "invalid_scope",
  "unavailable",
]);

export type DepositRefundPilotReport = {
  dispatch_enabled: boolean;
  dispatch_account_configured: boolean;
  monitor_account_configured: boolean;
  source: { outcome: z.infer<typeof sourceOutcome> };
  external_verification: "not_checked";
};

export async function inspectDepositRefundPilot(
  merchantId: string,
): Promise<DepositRefundPilotReport> {
  const report: DepositRefundPilotReport = {
    dispatch_enabled: isDepositRefundDispatchEnabled(),
    dispatch_account_configured: false,
    monitor_account_configured: false,
    source: { outcome: "invalid_scope" },
    external_verification: "not_checked",
  };
  const merchant = refundEvidenceId.safeParse(merchantId);
  if (!merchant.success) return report;

  report.dispatch_account_configured = hasDepositRefundDispatchAccount(merchant.data);
  report.monitor_account_configured =
    getDepositRefundMonitoringAccounts()?.some(
      (account) => account.merchantId === merchant.data,
    ) ?? false;

  report.source.outcome = "unavailable";
  try {
    const result = await createAdminClient()
      .rpc("inspect_lease_deposit_refund_pilot_source", {
        p_merchant_id: merchant.data,
      })
      .abortSignal(AbortSignal.timeout(4_000));
    const outcome = sourceOutcome.safeParse(result.data);
    if (!result.error && outcome.success) report.source.outcome = outcome.data;
  } catch {
    // Keep transport and configuration errors inside the server boundary.
  }
  return report;
}
