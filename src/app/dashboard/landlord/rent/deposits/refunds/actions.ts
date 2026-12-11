"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { readDepositRefundDispatch } from "@/lib/landlord/lease-deposit-refund-dispatch";
import {
  depositRefundId,
  depositRefundToken,
  landlordDepositRefundPath,
  tenantDepositRefundPath,
} from "@/lib/landlord/lease-deposit-refunds";
import { getDepositRefundDispatchAccounts } from "@/lib/payments/deposit-refund-dispatch-config";
import { createAdminClient } from "@/lib/supabase/admin";

export type RefundActionState = { message?: string; error?: string };
const response = z.object({
  outcome: z.string(),
  id: depositRefundId.optional(),
});
const retry = {
  error:
    "Couldn’t confirm the change. Refresh the refund to check its current status.",
};

async function landlordId() {
  const [session, roles] = await Promise.all([
    getCachedUser(),
    getCachedRoles(),
  ]);
  return !session.error && !roles.error && hasRole(roles.roles, "landlord")
    ? session.user?.id
    : null;
}

function refresh() {
  revalidatePath(landlordDepositRefundPath);
  revalidatePath(tenantDepositRefundPath);
}

export async function authorizeDepositRefund(
  statementId: string,
  _state: RefundActionState,
  form: FormData,
): Promise<RefundActionState> {
  const statement = depositRefundId.safeParse(statementId);
  const submitted = form.getAll("authorizationToken");
  const token = depositRefundToken.safeParse(submitted[0]);
  if (!statement.success || !token.success || submitted.length !== 1)
    return retry;
  try {
    const actor = await landlordId();
    if (!actor)
      return { error: "Sign in as the landlord to authorize this refund." };
    const result = await createAdminClient()
      .rpc("authorize_lease_deposit_refund", {
        p_actor_id: actor,
        p_statement_id: statement.data,
        p_authorization_token: token.data,
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const parsed = response.safeParse(result.data);
    if (result.error || !parsed.success) return retry;
    if (parsed.data.outcome === "changed") {
      refresh();
      return {
        error:
          "The refund details changed. Review the latest amount, funding account and destination.",
      };
    }
    if (
      !parsed.data.id ||
      !["authorized", "duplicate"].includes(parsed.data.outcome)
    )
      return retry;
    refresh();
    return { message: "Refund authorization saved." };
  } catch {
    return retry;
  }
}

export async function cancelDepositRefund(
  authorizationId: string,
  _state: RefundActionState,
): Promise<RefundActionState> {
  const authorization = depositRefundId.safeParse(authorizationId);
  if (!authorization.success) return retry;
  try {
    const actor = await landlordId();
    if (!actor)
      return { error: "Sign in as the landlord to cancel this authorization." };
    const result = await createAdminClient()
      .rpc("cancel_lease_deposit_refund_authorization", {
        p_actor_id: actor,
        p_authorization_id: authorization.data,
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const parsed = response.safeParse(result.data);
    if (
      result.error ||
      !parsed.success ||
      parsed.data.outcome !== "cancelled" ||
      parsed.data.id !== authorization.data
    )
      return retry;
    refresh();
    return { message: "Refund authorization cancelled." };
  } catch {
    return retry;
  }
}

export async function requestDepositRefundPayout(
  statementId: string,
  authorizationId: string,
  _state: RefundActionState,
  form: FormData,
): Promise<RefundActionState> {
  const statement = depositRefundId.safeParse(statementId);
  const authorization = depositRefundId.safeParse(authorizationId);
  const submitted = form.getAll("authorizationToken");
  const token = depositRefundToken.safeParse(submitted[0]);
  if (
    !statement.success ||
    !authorization.success ||
    !token.success ||
    submitted.length !== 1
  )
    return retry;
  try {
    const actor = await landlordId();
    if (!actor)
      return { error: "Sign in as the landlord to request this payout." };
    const accounts = getDepositRefundDispatchAccounts();
    if (!accounts.length)
      return { error: "In-app payout requests are unavailable." };
    const dispatch = await readDepositRefundDispatch({
      actor,
      side: "landlord",
      statementId: statement.data,
    });
    const account = accounts.find(
      (entry) => entry.merchantId === dispatch?.merchant_id,
    );
    if (!account) return retry;
    const result = await createAdminClient()
      .rpc("queue_lease_deposit_refund_dispatch", {
        p_actor_id: actor,
        p_authorization_id: authorization.data,
        p_authorization_token: token.data,
        p_merchant_id: account.merchantId,
        p_provider_key_id: account.keyId,
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const queued = response.safeParse(result.data);
    if (
      result.error ||
      !queued.success ||
      !["queued", "duplicate"].includes(queued.data.outcome)
    )
      return retry;
    refresh();
    return {
      message:
        queued.data.outcome === "duplicate"
          ? "A payout request already exists. Check its current status."
          : "Payout request queued.",
    };
  } catch {
    return retry;
  }
}
