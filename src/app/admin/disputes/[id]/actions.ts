"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createAdminClient } from "@/lib/supabase/admin";

export type DisputeDecisionState = {
  status: "idle" | "saved" | "stale" | "error";
  message: string;
};

const caseVersion = z.string().datetime({ offset: true }).nullable();

function refreshDisputeViews(id: string) {
  revalidatePath("/admin/disputes");
  revalidatePath(`/admin/disputes/${id}`);
  revalidatePath("/dashboard/bookings");
  revalidatePath("/dashboard/bookings/[id]", "page");
  revalidatePath("/dashboard/bookings/[id]/dispute", "page");
  revalidatePath("/dashboard/provider/jobs");
  revalidatePath("/dashboard/provider/jobs/[id]", "page");
}

export async function reviewDispute(
  disputeId: string,
  expectedUpdatedAt: string | null,
  _previous: DisputeDecisionState,
  form: FormData,
): Promise<DisputeDecisionState> {
  const failure = {
    status: "error",
    message: "Couldn’t save the update. Try again.",
  } as const;
  const id = sanitizeUUID(disputeId);
  const action = form.get("decision");
  const rawResolution = form.get("resolution");
  const resolution =
    typeof rawResolution === "string" ? rawResolution.trim() : "";
  if (!id || !caseVersion.safeParse(expectedUpdatedAt).success) return failure;
  if (action !== "investigate" && action !== "resolve" && action !== "close")
    return failure;
  if (action !== "investigate" && (!resolution || resolution.length > 1000)) {
    return {
      status: "error",
      message: "Write an outcome between 1 and 1,000 characters.",
    };
  }

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId)
      return {
        status: "error",
        message: "Your admin session couldn’t be verified. Sign in again.",
      };

    const admin = createAdminClient();
    const { data: saved, error } = await admin.rpc("review_booking_dispute", {
      p_dispute_id: id,
      p_admin_id: userId,
      p_expected_updated_at: expectedUpdatedAt,
      p_action: action,
      p_resolution: action === "investigate" ? null : resolution,
    });
    if (error) {
      console.error("[Admin disputes] Decision failed", error.code);
      return failure;
    }
    if (!saved) {
      return {
        status: "stale",
        message:
          "This case changed while you were reviewing it. Reload to see the current status.",
      };
    }
    refreshDisputeViews(id);
    return {
      status: "saved",
      message: action === "investigate" ? "Review started." : "Outcome saved.",
    };
  } catch (error) {
    console.error(
      "[Admin disputes] Could not update the case",
      error instanceof Error ? error.name : "unknown",
    );
    return failure;
  }
}

export async function saveRefundReview(
  disputeId: string,
  expectedUpdatedAt: string | null,
  _previous: DisputeDecisionState,
  form: FormData,
): Promise<DisputeDecisionState> {
  const failure = {
    status: "error",
    message: "Couldn’t save the refund review. Try again.",
  } as const;
  const id = sanitizeUUID(disputeId);
  const action = form.get("refundAction");
  if (
    !id ||
    !caseVersion.safeParse(expectedUpdatedAt).success ||
    (action !== "refer" && action !== "decline")
  )
    return failure;

  const reasonInput = form.get("refundReason");
  const reason = typeof reasonInput === "string" ? reasonInput.trim() : "";
  if (!reason || reason.length > 1000)
    return {
      status: "error",
      message: "Enter a reason between 1 and 1,000 characters.",
    };

  const amountInput = form.get("refundAmount");
  let amount: number | null = null;
  if (action === "refer") {
    const value = typeof amountInput === "string" ? amountInput.trim() : "";
    amount = /^\d{1,8}(?:\.\d{1,2})?$/.test(value) ? Number(value) : null;
    if (amount === null || amount === 0)
      return {
        status: "error",
        message: "Enter a positive KES amount with up to two decimal places.",
      };
  }

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId)
      return {
        status: "error",
        message: "Your admin session couldn’t be verified. Sign in again.",
      };
    const { data: result, error } = await createAdminClient().rpc(
      "record_dispute_refund_review",
      {
        p_dispute_id: id,
        p_admin_id: userId,
        p_expected_updated_at: expectedUpdatedAt,
        p_action: action,
        p_amount: amount,
        p_reason: reason,
      },
    );
    if (error) {
      console.error("[Admin disputes] Refund review failed", error.code);
      return failure;
    }
    switch (result) {
      case "referred":
      case "declined":
        refreshDisputeViews(id);
        return {
          status: "saved",
          message:
            result === "referred"
              ? "Refund referred for review."
              : "Refund request declined.",
        };
      case "conflict":
        return {
          status: "stale",
          message:
            "This case changed while you were reviewing it. Reload the case.",
        };
      case "payment_review_required":
        return {
          status: "error",
          message:
            "A single confirmed M-Pesa payment is required. Check payment activity and try again.",
        };
      case "amount_exceeds_available":
        return {
          status: "error",
          message:
            "The proposed amount exceeds the remaining payment after other refunds.",
        };
      default:
        return failure;
    }
  } catch (error) {
    console.error(
      "[Admin disputes] Could not save refund review",
      error instanceof Error ? error.name : "unknown",
    );
    return failure;
  }
}
