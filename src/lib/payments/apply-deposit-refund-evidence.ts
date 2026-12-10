import "server-only";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import type { depositRefundEvidence } from "./deposit-refund-evidence";

const result = z.object({
  outcome: z.enum([
    "confirmed",
    "duplicate",
    "review",
    "conflict",
    "unavailable",
    "invalid",
  ]),
});

export async function applyDepositRefundEvidence(
  proof: z.output<typeof depositRefundEvidence>,
) {
  const { authorizationId, eventId, transaction, wallet } = proof;
  try {
    const response = await createAdminClient()
      .rpc("apply_lease_deposit_refund_evidence", {
        p_authorization_id: authorizationId,
        p_event_id: eventId,
        p_merchant_id: transaction.merchantId,
        p_transaction_id: transaction.id,
        p_reference: transaction.reference,
        p_amount: transaction.amount,
        p_currency: transaction.currency,
        p_phone: transaction.phone,
        p_status: transaction.status,
        p_receipt: transaction.receipt,
        p_occurred_at: transaction.occurredAt,
        p_wallet_entry_id: wallet.id,
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const applied = result.safeParse(response.data);
    return !response.error && applied.success ? applied.data.outcome : null;
  } catch {
    return null;
  }
}
