"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  depositRefundId,
  depositRefundToken,
  landlordDepositRefundPath,
  tenantDepositRefundPath,
} from "@/lib/landlord/lease-deposit-refunds";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type RefundRecipientState = {
  message?: string;
  error?: string;
  refresh?: boolean;
};

const response = z.object({
  outcome: z.enum(["confirmed", "changed", "unavailable"]),
});
const uncertain = {
  error:
    "Couldn’t confirm your number. Refresh to check your refund before trying again.",
  refresh: true,
};

export async function confirmRefundRecipient(
  rawStatementId: string,
  rawRecipientToken: string,
  _state: RefundRecipientState,
  _form: FormData,
): Promise<RefundRecipientState> {
  const statement = depositRefundId.safeParse(rawStatementId);
  const token = depositRefundToken.safeParse(rawRecipientToken);
  if (!statement.success || !token.success) return uncertain;

  try {
    const {
      data: { user },
      error,
    } = await (await createClient()).auth.getUser();
    if (error || !user)
      return { refresh: true, error: "Sign in to confirm your refund number." };
    const result = await createAdminClient()
      .rpc("confirm_lease_deposit_refund_recipient", {
        p_actor_id: user.id,
        p_statement_id: statement.data,
        p_recipient_token: token.data,
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const parsed = response.safeParse(result.data);
    if (result.error || !parsed.success) return uncertain;
    if (parsed.data.outcome === "changed") {
      return {
        refresh: true,
        error:
          "Your number or refund details changed. Refresh and check them before confirming.",
      };
    }
    if (parsed.data.outcome === "unavailable")
      return {
        refresh: true,
        error:
          "This refund number is unavailable for confirmation. Refresh to see the latest details.",
      };

    revalidatePath(tenantDepositRefundPath);
    revalidatePath(landlordDepositRefundPath);
    return { message: "Your refund number is confirmed." };
  } catch {
    return uncertain;
  }
}
