"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseVisitTime } from "@/lib/booking-time";
import { requireAdmin } from "@/lib/identity/require-admin";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createAdminClient } from "@/lib/supabase/admin";

export type DisputeDecisionState = {
  status: "idle" | "saved" | "stale" | "error";
  message: string;
};

const caseVersion = z.string().datetime({ offset: true }).nullable();
const confirmedCaseVersion = z.string().datetime({ offset: true });

function readRefundAmount(form: FormData) {
  const input = form.get("refundAmount");
  const value = typeof input === "string" ? input.trim() : "";
  const amount = /^\d{1,8}(?:\.\d{1,2})?$/.test(value) ? Number(value) : 0;
  return amount > 0 ? amount : null;
}

function readReceipt(form: FormData, key: string) {
  const input = form.get(key);
  const value = typeof input === "string" ? input.trim() : "";
  return /^[a-z0-9]{10}$/i.test(value) && /[a-z]/i.test(value)
    ? value.toUpperCase()
    : null;
}

const noRefundProof = {
  p_amount: null,
  p_reference: null,
  p_original_receipt: null,
  p_destination_last_four: null,
  p_confirmed_at: null,
};

function readRefundProof(form: FormData) {
  if (form.get("checkedProviderRecord") !== "on") {
    return {
      error: "Check the completed refund in the payment provider’s records.",
    };
  }
  const amount = readRefundAmount(form);
  if (amount === null) {
    return {
      error: "Enter a positive KES amount with up to two decimal places.",
    };
  }
  const receipt = readReceipt(form, "refundReceipt");
  const originalReceipt = readReceipt(form, "originalReceipt");
  if (!receipt || !originalReceipt || receipt === originalReceipt) {
    return {
      error:
        "Enter the separate 10-character M-Pesa receipts for the payment and refund.",
    };
  }
  const lastFour = form.get("destinationLastFour");
  if (typeof lastFour !== "string" || !/^[0-9]{4}$/.test(lastFour.trim())) {
    return {
      error:
        "Enter the recipient phone’s last four digits from the refund record.",
    };
  }
  const timestamp = form.get("confirmedAt");
  const confirmedAt =
    typeof timestamp === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(timestamp)
      ? parseVisitTime(timestamp.slice(0, 10), timestamp.slice(11))
      : null;
  if (!confirmedAt) {
    return {
      error: "Enter the confirmation date and time in East Africa Time.",
    };
  }
  return {
    args: {
      p_amount: amount,
      p_reference: receipt,
      p_original_receipt: originalReceipt,
      p_destination_last_four: lastFour.trim(),
      p_confirmed_at: confirmedAt.toISOString(),
    },
  };
}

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

  const amount = action === "refer" ? readRefundAmount(form) : null;
  if (action === "refer" && amount === null)
    return {
      status: "error",
      message: "Enter a positive KES amount with up to two decimal places.",
    };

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

const refundOutcomeErrors: Record<string, string> = {
  legacy_review_required:
    "This refund has no matching approval record. Check the historical case and payment records.",
  payment_review_required:
    "The original payment needs review. Check the booking’s confirmed M-Pesa payment.",
  amount_mismatch: "Enter the exact approved amount from the case.",
  proof_mismatch:
    "Check the original receipt, recipient and completion time against the provider’s statement.",
  reference_in_use:
    "That refund receipt is already recorded. Check the payment provider’s records.",
};

export async function saveRefundOutcome(
  disputeId: string,
  expectedUpdatedAt: string | null,
  _previous: DisputeDecisionState,
  form: FormData,
): Promise<DisputeDecisionState> {
  const failure = {
    status: "error",
    message: "Couldn’t save the refund outcome. Try again.",
  } as const;
  const id = sanitizeUUID(disputeId);
  const version = confirmedCaseVersion.safeParse(expectedUpdatedAt);
  const action = form.get("refundOutcome");
  if (
    !id ||
    !version.success ||
    (action !== "approve" && action !== "confirm")
  ) {
    return failure;
  }
  const proof =
    action === "confirm" ? readRefundProof(form) : { args: noRefundProof };
  if (!proof.args) return { status: "error", message: proof.error };

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId)
      return {
        status: "error",
        message: "Your admin session couldn’t be verified. Sign in again.",
      };

    const { data: result, error } = await createAdminClient().rpc(
      "record_booking_dispute_refund_outcome",
      {
        p_dispute_id: id,
        p_admin_id: userId,
        p_expected_updated_at: version.data,
        p_action: action,
        ...proof.args,
      },
    );
    if (error) {
      console.error("[Admin disputes] Refund outcome failed", error.code);
      return failure;
    }
    if (result === "conflict") {
      return {
        status: "stale",
        message: "This case changed. Reload to see the latest refund status.",
      };
    }
    if (result === (action === "approve" ? "approved" : "processed")) {
      refreshDisputeViews(id);
      revalidatePath("/admin/audit");
      return {
        status: "saved",
        message:
          result === "approved"
            ? "Refund approved. It is awaiting payment confirmation."
            : "Confirmed refund recorded. Both parties will see the update.",
      };
    }
    if (result && Object.hasOwn(refundOutcomeErrors, result)) {
      return { status: "error", message: refundOutcomeErrors[result] };
    }
    return failure;
  } catch (error) {
    console.error(
      "[Admin disputes] Could not save refund outcome",
      error instanceof Error ? error.name : "unknown",
    );
    return failure;
  }
}
