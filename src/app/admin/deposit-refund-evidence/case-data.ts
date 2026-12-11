import "server-only";

import { getDepositRefundDispatchAccounts } from "@/lib/payments/deposit-refund-dispatch-config";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  refundCaseDetail,
  refundCasePageSize,
  type RefundCaseRecoveryAccount,
} from "./case-view";

export function hasConfiguredRefundRecoveryAccount(
  binding: RefundCaseRecoveryAccount | null | undefined,
) {
  return Boolean(
    binding &&
    getDepositRefundDispatchAccounts().some(
      (account) =>
        account.merchantId === binding.merchant_id &&
        account.keyId === binding.provider_key_id,
    ),
  );
}

export async function readAdminRefundCase(actor: string, id: string, page = 1) {
  try {
    const response = await createAdminClient()
      .rpc("get_admin_lease_deposit_refund_case", {
        p_actor_id: actor,
        p_authorization_id: id,
        p_offset: (page - 1) * refundCasePageSize,
      })
      .abortSignal(AbortSignal.timeout(8_000));
    if (response.error) return undefined;
    if (response.data === null) return null;
    const parsed = refundCaseDetail.safeParse(response.data);
    if (parsed.success && parsed.data.case.authorization_id === id)
      return parsed.data;
  } catch {
    return undefined;
  }
}
