import "server-only";

import { z } from "zod";
import { refundEvidenceId } from "./deposit-refund-evidence";
import { getDepositRefundMonitoringAccounts } from "./deposit-refund-monitoring-config";

const dispatchAccount = z
  .object({
    merchantId: refundEvidenceId,
    keyId: refundEvidenceId,
    channelId: refundEvidenceId,
    apiKey: z.string().regex(/^pp_live_[A-Za-z0-9._-]{12,192}$/),
  })
  .strict();

export type DepositRefundDispatchAccount = z.infer<typeof dispatchAccount>;

export function isDepositRefundDispatchEnabled() {
  return process.env.DEPOSIT_REFUND_DISPATCH_ENABLED === "true";
}

function readDispatchAccounts(): DepositRefundDispatchAccount[] {
  const raw = process.env.DEPOSIT_REFUND_DISPATCH_ACCOUNTS;
  if (!raw || raw.length > 5000) return [];
  try {
    const accounts = z
      .array(dispatchAccount)
      .min(1)
      .max(8)
      .parse(JSON.parse(raw));
    const defaultKey = process.env.PALPLUSS_API_KEY?.trim();
    const monitoring = getDepositRefundMonitoringAccounts();
    if (
      !monitoring ||
      (["merchantId", "keyId", "channelId", "apiKey"] as const).some(
        (field) =>
          new Set(accounts.map((a) => a[field])).size !== accounts.length,
      ) ||
      accounts.some(
        (a) =>
          a.apiKey === defaultKey ||
          monitoring.some((m) => m.apiKey === a.apiKey),
      ) ||
      accounts.some(
        (a) => !monitoring.some((m) => m.merchantId === a.merchantId),
      )
    )
      return [];
    return accounts;
  } catch {
    return [];
  }
}

export function getDepositRefundDispatchAccounts(): DepositRefundDispatchAccount[] {
  return isDepositRefundDispatchEnabled() ? readDispatchAccounts() : [];
}

export function hasDepositRefundDispatchAccount(merchantId: string) {
  return readDispatchAccounts().some((account) => account.merchantId === merchantId);
}
