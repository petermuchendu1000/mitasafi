"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { landlordRentEtimsPath } from "@/lib/landlord/rent-etims";
import {
  landlordRentEtimsCreditNotesPath,
  rentEtimsCreditNoteKind,
  rentEtimsCreditNoteMutation,
  rentEtimsCreditNoteReason,
} from "@/lib/landlord/rent-etims-credit-notes";
import { createAdminClient } from "@/lib/supabase/admin";
import { creditNoteAmountCents } from "./request-amount";

export type CreditNoteActionState = {
  saved?: string;
  error?: string;
  refresh?: boolean;
};

const id = z.string().uuid();
const requestFields = z.object({
  kind: rentEtimsCreditNoteKind,
  reason: rentEtimsCreditNoteReason,
  requestKey: id,
  consent: z.literal("confirmed"),
});

function field(form: FormData, name: string) {
  const values = form.getAll(name);
  return values.length === 1 ? values[0] : null;
}

async function landlordId() {
  const [session, roles] = await Promise.all([
    getCachedUser(),
    getCachedRoles(),
  ]);
  return !session.error &&
    session.user &&
    !roles.error &&
    hasRole(roles.roles, "landlord")
    ? session.user.id
    : null;
}

function refreshInvoice(invoice: string) {
  revalidatePath(landlordRentEtimsCreditNotesPath(invoice));
  revalidatePath(landlordRentEtimsPath);
}

export async function requestCreditNote(
  invoiceId: string,
  _previous: CreditNoteActionState,
  form: FormData,
): Promise<CreditNoteActionState> {
  const invoice = id.safeParse(invoiceId);
  const request = requestFields.safeParse({
    kind: field(form, "kind"),
    reason: field(form, "reason"),
    requestKey: field(form, "requestKey"),
    consent: field(form, "consent"),
  });
  const cents = creditNoteAmountCents(field(form, "amount"));
  if (!invoice.success || !request.success || cents === null) {
    return {
      error: "Review and confirm your credit note request, then try again.",
    };
  }

  const pending = {
    error: "Couldn’t confirm the request. Retry to check the same request.",
  };
  try {
    const actor = await landlordId();
    if (!actor) {
      return { error: "Sign in as a landlord to request a credit note." };
    }
    const { data, error } = await createAdminClient()
      .rpc("request_rent_etims_credit_note", {
        p_actor_id: actor,
        p_invoice_id: invoice.data,
        p_kind: request.data.kind,
        p_amount: cents / 100,
        p_reason: request.data.reason,
        p_request_key: request.data.requestKey,
      })
      .abortSignal(AbortSignal.timeout(10_000));
    const result = rentEtimsCreditNoteMutation.safeParse(data);
    if (error?.code === "22023") {
      return {
        error: "The correction is no longer valid for this invoice.",
        refresh: true,
      };
    }
    if (error || !result.success) return pending;
    if (result.data.outcome === "requested" && result.data.note_id) {
      refreshInvoice(invoice.data);
      return { saved: result.data.note_id };
    }
    if (
      result.data.outcome === "stale" ||
      result.data.outcome === "unavailable" ||
      result.data.outcome === "conflict"
    ) {
      return {
        error: "This invoice’s eligibility changed. Reload to review it.",
        refresh: true,
      };
    }
    return pending;
  } catch {
    return pending;
  }
}

export async function cancelCreditNote(
  invoiceId: string,
  noteId: string,
  _previous: CreditNoteActionState,
  _form: FormData,
): Promise<CreditNoteActionState> {
  const invoice = id.safeParse(invoiceId);
  const note = id.safeParse(noteId);
  const unavailable = {
    error: "Couldn’t cancel this request. Reload to check its current status.",
    refresh: true,
  };
  if (!invoice.success || !note.success) return unavailable;
  try {
    const actor = await landlordId();
    if (!actor) return unavailable;
    const { data, error } = await createAdminClient()
      .rpc("cancel_rent_etims_credit_note", {
        p_actor_id: actor,
        p_note_id: note.data,
      })
      .abortSignal(AbortSignal.timeout(10_000));
    const result = rentEtimsCreditNoteMutation.safeParse(data);
    if (
      error ||
      !result.success ||
      result.data.outcome !== "cancelled" ||
      result.data.note_id !== note.data
    ) {
      return unavailable;
    }
    refreshInvoice(invoice.data);
    return { saved: note.data };
  } catch {
    return unavailable;
  }
}
