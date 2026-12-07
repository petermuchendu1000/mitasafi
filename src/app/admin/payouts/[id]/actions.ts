"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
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
