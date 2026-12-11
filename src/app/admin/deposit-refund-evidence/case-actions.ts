"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { depositRefundId } from "@/lib/landlord/lease-deposit-refunds";
import { createAdminClient } from "@/lib/supabase/admin";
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

  try {
    const admin = await requireAdmin();
    if (admin.error || !admin.userId)
      return {
        error: "Your admin session couldn’t be verified. Sign in again.",
      };

    const { authorizationId, statementId, revision, lastActionId, requestId } =
      scope.data;
    const response = await createAdminClient()
      .rpc("record_admin_lease_deposit_refund_case_action", {
        p_actor_id: admin.userId,
        p_authorization_id: authorizationId,
        p_statement_id: statementId,
        p_expected_revision: revision,
        p_request_id: requestId,
        p_action: decision.data,
        p_note: note.data,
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
        if (saved.data.outcome === "duplicate")
          return { success: "This outcome was already recorded." };
        return {
          success:
            decision.data === "follow_up"
              ? "Follow-up recorded."
              : "Case closed.",
        };
      case "conflict":
        return {
          error:
            "The case changed. Review the latest information before saving.",
          refresh: true,
        };
      case "unavailable":
        return { error: "This refund case is no longer available." };
      case "invalid":
        return { error: "Check the case outcome and note." };
    }
  } catch {
    return uncertain;
  }
}
