"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { queryStkPushStatus } from "@/lib/payments/mpesa";
import {
  findPalplussTransaction,
  getPalplussCollectionConfig,
  getPalplussTransaction,
} from "@/lib/payments/palpluss";
import {
  parseStkResultCode,
  TERMINAL_STK_FAILURE_CODES,
} from "@/lib/payments/result-codes";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createAdminClient } from "@/lib/supabase/admin";

export type PaymentReviewState = {
  status: "idle" | "saved" | "stale" | "error" | "observation";
  message: string;
  checkedAt?: string;
};

const actions = z.enum([
  "record_settlement",
  "attach_receipt",
  "sync_booking",
  "dismiss_no_charge",
  "flag_for_review",
  "add_note",
]);
const paymentVersion = z.string().datetime({ offset: true });
const denial = {
  status: "error",
  message: "Your admin session couldn’t be verified. Sign in again.",
} as const;
const stale = {
  status: "stale",
  message:
    "This payment changed while you were reviewing it. Reload the payment.",
} as const;

export async function reconcilePayment(
  paymentId: string,
  version: string,
  _previous: PaymentReviewState,
  form: FormData,
): Promise<PaymentReviewState> {
  const failure = {
    status: "error",
    message: "Couldn’t save the update. Try again.",
  } as const;
  const id = sanitizeUUID(paymentId);
  const action = actions.safeParse(form.get("paymentAction"));
  if (!id || !action.success || !paymentVersion.safeParse(version).success)
    return failure;
  const note = z.string().trim().min(1).max(1000).safeParse(form.get("reason"));
  if (!note.success)
    return {
      status: "error",
      message: "Enter a note between 1 and 1,000 characters.",
    };

  const requiresReceipt =
    action.data === "record_settlement" || action.data === "attach_receipt";
  if (
    (requiresReceipt || action.data === "dismiss_no_charge") &&
    form.get("evidenceConfirmed") !== "yes"
  ) {
    return {
      status: "error",
      message: "Confirm that you checked the M-Pesa business statement.",
    };
  }
  const receipt = requiresReceipt
    ? z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z0-9]{10}$/)
        .safeParse(form.get("receipt"))
    : null;
  const amount = requiresReceipt
    ? z
        .string()
        .trim()
        .regex(/^\d{1,10}(?:\.\d{1,2})?$/)
        .transform(Number)
        .refine((value) => value > 0)
        .safeParse(form.get("amount"))
    : null;
  if (receipt && !receipt.success)
    return {
      status: "error",
      message: "Enter the 10-character M-Pesa receipt.",
    };
  if (amount && !amount.success)
    return {
      status: "error",
      message: "Enter the exact positive amount shown on the statement.",
    };

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId) return denial;
    const { data: outcome, error } = await createAdminClient().rpc(
      "reconcile_booking_payment",
      {
        p_payment_id: id,
        p_admin_id: userId,
        p_expected_updated_at: version,
        p_action: action.data,
        p_reason: note.data,
        p_receipt_number: receipt?.data ?? null,
        p_amount: amount?.data ?? null,
        p_currency: requiresReceipt ? "KES" : null,
      },
    );
    if (error) {
      console.error("[Admin payments] Reconciliation write failed", error.code);
      return failure;
    }

    const saved = {
      settled: "Payment matched and recorded.",
      settled_needs_sync:
        "Payment recorded. The booking still needs follow-up.",
      receipt_attached: "Receipt linked to the recorded payment.",
      receipt_attached_needs_sync:
        "Receipt linked. The booking still needs follow-up.",
      booking_synced: "Booking payment status updated.",
      dismissed: "No-charge review recorded.",
      flagged: "Payment added to Needs review.",
      note_added: "Review note saved.",
    };
    if (outcome && Object.hasOwn(saved, outcome)) {
      revalidatePath("/admin/payments");
      revalidatePath(`/admin/payments/${id}`);
      revalidatePath("/dashboard/bookings");
      revalidatePath("/dashboard/bookings/[id]", "page");
      revalidatePath("/dashboard/bookings/[id]/payment", "page");
      revalidatePath("/dashboard/provider/jobs");
      revalidatePath("/dashboard/provider/jobs/[id]", "page");
      revalidatePath("/dashboard/provider/earnings");
      return { status: "saved", message: saved[outcome as keyof typeof saved] };
    }

    switch (outcome) {
      case "conflict":
        return stale;
      case "duplicate_settlement":
        return {
          status: "error",
          message:
            "Another attempt already settled this booking. Review its payment and receipt before taking action.",
        };
      case "receipt_in_use":
        return {
          status: "error",
          message:
            "That receipt belongs to another attempt. Check the M-Pesa business statement.",
        };
      case "booking_sync_required":
        return {
          status: "error",
          message:
            "This booking still needs follow-up. Review its current status and linked disputes.",
        };
      case "payment_review_required":
        return {
          status: "error",
          message:
            "The payment, parties or evidence could not be matched. Keep this case open for review.",
        };
      default:
        return failure;
    }
  } catch (error) {
    console.error(
      "[Admin payments] Reconciliation failed",
      error instanceof Error ? error.name : "unknown",
    );
    return failure;
  }
}

export async function checkPaymentWithMpesa(
  paymentId: string,
  version: string,
  _previous: PaymentReviewState,
): Promise<PaymentReviewState> {
  const failure = {
    status: "error",
    message:
      "Couldn’t verify this attempt with M-Pesa. Try again or check the business statement.",
  } as const;
  const id = sanitizeUUID(paymentId);
  if (!id || !paymentVersion.safeParse(version).success) return failure;
  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId) return denial;
    const { data: payment, error } = await createAdminClient()
      .from("booking_payments")
      .select("payment_method, mpesa_checkout_request_id, updated_at, collection_gateway, palpluss_reference, palpluss_channel_id, palpluss_transaction_id, amount, currency, mpesa_phone")
      .eq("id", id)
      .maybeSingle();
    if (error || !payment) return failure;
    if (payment.updated_at !== version) return stale;
    if (payment.collection_gateway === "palpluss") {
      const config = getPalplussCollectionConfig();
      const reference = payment.palpluss_reference;
      const channel = payment.palpluss_channel_id;
      if (!config || !reference || !channel) return failure;
      const transaction = payment.palpluss_transaction_id
        ? await getPalplussTransaction(config, payment.palpluss_transaction_id)
        : await findPalplussTransaction(config, reference, channel);
      if (!transaction) return {
        status: "observation",
        message: "No matching transaction was found. Use the payment reference to check the PalPluss dashboard before retrying.",
        checkedAt: new Date().toISOString(),
      };
      if (transaction.reference !== reference || transaction.channelId !== channel
        || transaction.amount !== payment.amount || transaction.currency !== payment.currency
        || transaction.phone !== payment.mpesa_phone) return {
        status: "error", message: "PalPluss returned different payment details. Keep this payment open for review.",
      };
      const messages = {
        SUCCESS: "PalPluss confirms payment. Match the receipt and amount against the business statement if the booking still needs review.",
        FAILED: "PalPluss reports that this attempt failed.",
        CANCELLED: "PalPluss reports that this attempt was cancelled.",
        EXPIRED: "PalPluss reports that this attempt expired.",
        REVERSED: "PalPluss reports a reversal. Review the original payment and provider credit.",
        PENDING: "PalPluss is still waiting for a final result.",
        PROCESSING: "PalPluss is processing the payment.",
      };
      return { status: "observation", message: messages[transaction.status], checkedAt: new Date().toISOString() };
    }
    if (
      payment.payment_method !== "mpesa" ||
      !payment.mpesa_checkout_request_id
    ) {
      return {
        status: "error",
        message:
          "No M-Pesa checkout reference is on record. Check the business statement.",
      };
    }
    const result = await queryStkPushStatus(payment.mpesa_checkout_request_id, {
      requireMatchingCheckout: true,
    });
    if (!result.success) return failure;
    const code = parseStkResultCode(result.resultCode);
    if (code === null) return failure;
    const message =
      code === 0
        ? "M-Pesa confirmed this checkout. Match the receipt and amount in the business statement."
        : TERMINAL_STK_FAILURE_CODES.has(code)
          ? "M-Pesa reports that this attempt ended without a successful checkout."
          : "M-Pesa hasn’t returned a known final result. Check again or use the business statement.";
    return {
      status: "observation",
      message,
      checkedAt: new Date().toISOString(),
    };
  } catch (error) {
    console.error(
      "[Admin payments] M-Pesa status unavailable",
      error instanceof Error ? error.name : "unknown",
    );
    return failure;
  }
}
