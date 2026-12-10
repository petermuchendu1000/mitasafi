import "server-only";

import { z } from "zod";
import { refundEvidenceId } from "./deposit-refund-evidence";

const account = z
  .object({
    merchantId: refundEvidenceId,
    apiKey: z.string().regex(/^[A-Za-z0-9._-]{20,200}$/),
  })
  .strict();

export function getDepositRefundMonitoringAccounts(
  raw = process.env.DEPOSIT_REFUND_MONITORING_ACCOUNTS,
  collectionKey = process.env.PALPLUSS_API_KEY,
) {
  if (!raw?.trim() || raw.length > 4000) return null;
  try {
    const result = z.array(account).min(1).max(8).safeParse(JSON.parse(raw));
    if (!result.success) return null;
    const ids = new Set<string>();
    const keys = new Set<string>();
    for (const entry of result.data) {
      if (
        ids.has(entry.merchantId) ||
        keys.has(entry.apiKey) ||
        entry.apiKey === collectionKey?.trim()
      )
        return null;
      ids.add(entry.merchantId);
      keys.add(entry.apiKey);
    }
    return result.data;
  } catch {
    return null;
  }
}
