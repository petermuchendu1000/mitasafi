"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { getProviderPayoutAccount, getProviderPayoutDispatchAccount } from "@/lib/payments/provider-payout-config";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createAdminClient } from "@/lib/supabase/admin";

const allowedActions = z.enum([
  "add_note", "flag_for_review", "clear_flag", "record_paid", "record_no_transfer",
]);
export type PayoutReviewAction = z.infer<typeof allowedActions>;
export type PayoutReviewState = {
  status: "idle" | "saved" | "stale" | "error";
  message: string;
};
const dispatchActions = z.enum(["queue", "cancel", "recheck"]);
export type PayoutDispatchAction = z.infer<typeof dispatchActions>;

const messages = {
  add_note: "Note saved.",
  flag_for_review: "Payout flagged for review.",
  clear_flag: "Review flag cleared.",
  record_paid: "Payout recorded as completed.",
  record_no_transfer: "Payout closed and funds returned to the provider’s wallet.",
} satisfies Record<PayoutReviewAction, string>;

const requestVersion = z.string().datetime({ offset: true });
const reviewNote = z.string().trim().min(1).max(800);
const statementAmount = z.string().trim().regex(/^\d{1,12}(?:\.\d{1,2})?$/)
  .transform(Number).refine((amount) => amount > 0);
const lastFour = z.string().trim().regex(/^\d{4}$/);
const receipt = /^[A-Z0-9]{10}$/;
const caseReference = /^[A-Z0-9][A-Z0-9_-]{5,39}$/;
const contactInNote = /[^\s@]+@[^\s@]+|(?:\d[\t ().+\-]*){9}/;

export async function reviewProviderPayout(
  payoutId: string,
  version: string,
  form: FormData,
): Promise<PayoutReviewState> {
  const fail = (message: string): PayoutReviewState => ({ status: "error", message });
  const saveError = "Couldn’t confirm the update. Reload the payout before trying again.";
  const id = sanitizeUUID(payoutId);
  const action = allowedActions.safeParse(form.get("action"));
  if (!id || !action.success || !requestVersion.safeParse(version).success) return fail(saveError);

  const reason = reviewNote.safeParse(form.get("reason"));
  if (!reason.success) return fail("Enter a review note of 1 to 800 characters.");
  if (contactInNote.test(reason.data)) {
    return fail("Remove phone numbers and email addresses from the note.");
  }

  const financial = action.data === "record_paid" || action.data === "record_no_transfer";
  const confirmed = form.get("statementConfirmed") === "yes";
  let evidenceReference: string | null = null;
  let amount: number | null = null;
  let destination: string | null = null;

  if (financial) {
    const input = form.get("evidenceReference");
    const reference = typeof input === "string" ? input.trim().toUpperCase() : "";
    if (action.data === "record_paid") {
      if (!receipt.test(reference) || !/[A-Z]/.test(reference) || /\d{9}/.test(reference)) {
        return fail("Enter the 10-character M-Pesa receipt.");
      }
    } else if (!caseReference.test(reference) || !/[A-Z]/.test(reference) ||
      !/\d/.test(reference) || /\d{9}/.test(reference.replace(/[_-]/g, ""))) {
      return fail("Enter the M-Pesa case reference for the confirmed outcome.");
    }
    const parsedAmount = statementAmount.safeParse(form.get("amount"));
    const parsedDestination = lastFour.safeParse(form.get("destination"));
    if (!parsedAmount.success) return fail("Enter the exact payout amount in KES.");
    if (!parsedDestination.success) return fail("Enter the last four digits of the payout number.");
    if (!confirmed) return fail("Confirm that you verified the evidence with M-Pesa.");
    evidenceReference = reference;
    amount = parsedAmount.data;
    destination = parsedDestination.data;
  }

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId) return fail("Your admin session couldn’t be verified. Sign in again.");
    const { data: outcome, error } = await createAdminClient().rpc("review_provider_payout", {
      p_payout_id: id,
      p_admin_id: userId,
      p_expected_updated_at: version,
      p_action: action.data,
      p_reason: reason.data,
      p_evidence_reference: evidenceReference,
      p_amount: amount,
      p_destination_last_four: destination,
      p_statement_confirmed: financial && confirmed,
    });
    if (error) {
      if (error.code === "55000") {
        return { status: "stale", message: "PalPluss is handling this payout. Reload it to check the latest status." };
      }
      console.error("[Admin payouts] Review write failed", error.code);
      return fail(saveError);
    }
    if (outcome === action.data) {
      revalidatePath("/admin/payouts");
      revalidatePath(`/admin/payouts/${id}`);
      if (financial) {
        revalidatePath("/dashboard/provider/earnings");
        revalidatePath("/dashboard/provider/earnings/payout");
        revalidatePath("/dashboard/notifications");
      }
      return { status: "saved", message: messages[action.data] };
    }

    switch (outcome) {
      case "conflict":
        return { status: "stale", message: "This payout changed during review. Reload it before continuing." };
      case "evidence_mismatch":
        return fail("The amount, destination or reference doesn’t match this payout. Check the evidence again.");
      case "receipt_in_use":
        return fail("This M-Pesa reference is already linked to a payout or payment. Flag the payout for review.");
      case "payout_review_required":
        return fail("This payout needs further review. Verify its transfer and wallet records before closing it.");
      default:
        return fail(saveError);
    }
  } catch (error) {
    console.error("[Admin payouts] Review unavailable", error instanceof Error ? error.name : "Unknown");
    return fail(saveError);
  }
}

export async function updateProviderPayoutDispatch(
  payoutId: string,
  version: string,
  action: PayoutDispatchAction,
  form: FormData,
): Promise<PayoutReviewState> {
  const unavailable: PayoutReviewState = {
    status: "stale",
    message: "We couldn’t confirm the update. Reload this payout to check its status.",
  };
  const id = sanitizeUUID(payoutId);
  if (!id || !requestVersion.safeParse(version).success || !dispatchActions.safeParse(action).success) return unavailable;
  if (action !== "recheck" && form.get("dispatchConfirmed") !== "yes") {
    return { status: "error", message: "Confirm the update before continuing." };
  }

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId) {
      return { status: "error", message: "Your admin session couldn’t be verified. Sign in again." };
    }
    const args = { p_payout_id: id, p_admin_id: userId, p_expected_updated_at: version };
    const account = action === "queue" ? getProviderPayoutDispatchAccount() : null;
    if (action === "queue" && !account) {
      return { status: "stale", message: "Automatic payouts are paused. Reload this payout to find available actions." };
    }
    if (action === "recheck" && !getProviderPayoutAccount()) {
      return { status: "stale", message: "PalPluss status checks are paused. Reload this payout to find available actions." };
    }
    const admin = createAdminClient();
    const { data, error } = account
      ? await admin.rpc("queue_provider_payout_dispatch", {
        ...args,
        p_merchant_id: account.merchantId,
        p_channel_id: account.channelId,
        p_dispatch_key_id: account.dispatchKeyId,
        p_read_key_id: account.readKeyId,
      })
      : action === "cancel"
        ? await admin.rpc("cancel_provider_payout_dispatch", args)
        : await admin.rpc("request_provider_payout_recheck", args);
    if (error) {
      console.error("[Admin payouts] Dispatch update failed", error.code);
      return unavailable;
    }
    const result = z.object({ outcome: z.string() }).safeParse(data);
    if (!result.success) return unavailable;
    const { outcome } = result.data;
    if (outcome === (action === "cancel" ? "cancelled" : "queued")) {
      revalidatePath("/admin/payouts");
      revalidatePath(`/admin/payouts/${id}`);
      revalidatePath("/dashboard/provider/earnings");
      revalidatePath("/dashboard/provider/earnings/payout");
      return {
        status: "saved",
        message: {
          queue: "Payout queued. Check here for the PalPluss approval step.",
          cancel: "Automatic transfer stopped. The amount stays reserved for review.",
          recheck: "PalPluss status check queued.",
        }[action],
      };
    }
    if (outcome === "stale" || outcome === "already_queued") {
      return { status: "stale", message: "This payout changed. Reload it to see what you can do next." };
    }
    if (outcome === "not_eligible") {
      return { status: "stale", message: "This payout needs manual review. Reload it to see its status." };
    }
    return unavailable;
  } catch (error) {
    console.error("[Admin payouts] Dispatch unavailable", error instanceof Error ? error.name : "Unknown");
    return unavailable;
  }
}
