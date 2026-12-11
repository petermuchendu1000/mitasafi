"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import {
  depositRefundId,
  landlordDepositRefundPath,
  tenantDepositRefundPath,
} from "@/lib/landlord/lease-deposit-refunds";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  hasConfiguredRefundRecoveryAccount,
  readAdminRefundCase,
} from "./case-data";
import {
  refundCaseActionTarget,
  refundCaseDecision,
  refundCaseHref,
  refundEvidencePath,
  type RefundCaseActionState,
  type RefundCaseActionTarget,
} from "./case-view";

const result = z.object({
  outcome: z.enum([
    "recorded",
    "duplicate",
    "conflict",
    "unavailable",
    "invalid",
  ]),
  id: depositRefundId.optional(),
});

const recheckResult = z.object({
  outcome: z.enum(["queued", "duplicate", "conflict", "unavailable"]),
});

const sessionError = {
  error: "Your admin session couldn’t be verified. Sign in again.",
};

const changed = {
  error: "The case changed. Review the latest information before saving.",
  refresh: true,
};

const noteInput = z
  .string()
  .trim()
  .min(8)
  .max(500)
  .refine(
    (note) =>
      !/(pp_(live|test)_(?=[A-Za-z0-9])|whsec_(?=[A-Za-z0-9])|bearer\s+[A-Za-z0-9])/i.test(
        note,
      ),
  );

const uncertain = {
  error: "Couldn’t confirm the case update. You can retry this submission.",
};

export async function recordRefundCaseAction(
  target: RefundCaseActionTarget,
  _current: RefundCaseActionState,
  form: FormData,
): Promise<RefundCaseActionState> {
  const scope = refundCaseActionTarget.safeParse(target);
  if (!scope.success) return { error: "Open the case again and retry." };

  const decision = refundCaseDecision.safeParse(form.get("decision"));
  const note = noteInput.safeParse(form.get("note"));
  if (!decision.success || form.getAll("decision").length !== 1)
    return { error: "Choose a case outcome." };
  if (!note.success || form.getAll("note").length !== 1)
    return {
      error: "Enter a case note of 8 to 500 characters without credentials.",
    };

  return persistCaseAction(scope.data, decision.data, note.data);
}

async function persistCaseAction(
  scope: RefundCaseActionTarget,
  decision: z.infer<typeof refundCaseDecision> | "close_confirmed_non_send",
  note: string,
): Promise<RefundCaseActionState> {
  const release = decision === "close_confirmed_non_send";
  try {
    const admin = await requireAdmin();
    if (admin.error || !admin.userId) return sessionError;

    const { authorizationId, statementId, revision, lastActionId, requestId } =
      scope;
    const response = await createAdminClient()
      .rpc("record_admin_lease_deposit_refund_case_action", {
        p_actor_id: admin.userId,
        p_authorization_id: authorizationId,
        p_statement_id: statementId,
        p_expected_revision: revision,
        p_request_id: requestId,
        p_action: decision,
        p_note: note,
        ...(lastActionId && { p_expected_action_id: lastActionId }),
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const saved = result.safeParse(response.data);
    if (response.error || !saved.success) return uncertain;

    switch (saved.data.outcome) {
      case "recorded":
      case "duplicate":
        if (saved.data.id !== requestId) return uncertain;
        revalidatePath(refundEvidencePath);
        revalidatePath(refundCaseHref(authorizationId));
        if (release) {
          revalidatePath(landlordDepositRefundPath);
          revalidatePath(tenantDepositRefundPath);
          return {
            success:
              "The payout request was closed. The deposit refund is still due.",
          };
        }
        if (saved.data.outcome === "duplicate")
          return { success: "This outcome was already recorded." };
        return {
          success:
            decision === "follow_up" ? "Follow-up recorded." : "Case closed.",
        };
      case "conflict":
        return changed;
      case "unavailable":
        return release
          ? changed
          : { error: "This refund case is no longer available." };
      case "invalid":
        return { error: "Check the case outcome and note." };
    }
  } catch {
    return uncertain;
  }
}

export async function releaseConfirmedRefundHold(
  target: RefundCaseActionTarget,
  _current: RefundCaseActionState,
): Promise<RefundCaseActionState> {
  const scope = refundCaseActionTarget.safeParse(target);
  if (!scope.success) return { error: "Open the case again and retry." };
  return persistCaseAction(
    scope.data,
    "close_confirmed_non_send",
    "PalPluss confirmed that it did not send this payout.",
  );
}

export async function requestRefundCaseRecheck(
  target: RefundCaseActionTarget,
  _current: RefundCaseActionState,
): Promise<RefundCaseActionState> {
  const scope = refundCaseActionTarget.safeParse(target);
  if (!scope.success) return { error: "Open the case again and retry." };
  const checkUncertain = {
    error:
      "Couldn’t confirm that the status check was queued. You can check again.",
  };

  try {
    const admin = await requireAdmin();
    if (admin.error || !admin.userId) return sessionError;
    const { authorizationId, statementId, revision, lastActionId } = scope.data;
    const data = await readAdminRefundCase(admin.userId, authorizationId);
    if (data === undefined) return checkUncertain;
    if (!data || data.case.statement_id !== statementId) return changed;
    if (!hasConfiguredRefundRecoveryAccount(data.dispatch_recheck_account)) {
      return { error: "PalPluss checks are paused for this payout account." };
    }
    const response = await createAdminClient()
      .rpc("request_admin_lease_deposit_refund_recheck", {
        p_actor_id: admin.userId,
        p_authorization_id: authorizationId,
        p_statement_id: statementId,
        p_expected_revision: revision,
        ...(lastActionId && { p_expected_action_id: lastActionId }),
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const saved = recheckResult.safeParse(response.data);
    if (response.error || !saved.success) return checkUncertain;
    if (saved.data.outcome === "conflict") return changed;
    if (saved.data.outcome === "unavailable") {
      return {
        error: "This payout can’t be checked again from here.",
        refresh: true,
      };
    }
    revalidatePath(refundCaseHref(authorizationId));
    return {
      success: "PalPluss status check queued.",
      refresh: true,
    };
  } catch {
    return checkUncertain;
  }
}
