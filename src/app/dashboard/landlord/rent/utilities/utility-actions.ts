"use server";

import { revalidatePath } from "next/cache";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  landlordUtilitiesPath,
  tenantUtilitiesPath,
  utilityInvoiceCategory,
  utilityInvoiceId,
  utilityInvoiceMutation,
} from "@/lib/landlord/utility-invoices";
import { createAdminClient } from "@/lib/supabase/admin";
import { utilityDates, utilityDraft } from "./utility-draft";

export type UtilityActionState = {
  saved?: string;
  error?: string;
  reload?: boolean;
};

function value(form: FormData, name: string) {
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

function refreshUtilityViews() {
  revalidatePath(landlordUtilitiesPath);
  revalidatePath(tenantUtilitiesPath);
  revalidatePath("/dashboard/rent");
}

export async function issueUtilityInvoice(
  _previous: UtilityActionState,
  form: FormData,
): Promise<UtilityActionState> {
  const lease = utilityInvoiceId.safeParse(value(form, "lease"));
  const category = utilityInvoiceCategory.safeParse(value(form, "category"));
  const dates = utilityDates(value(form, "period"), value(form, "dueOn"));
  const terms = category.success
    ? utilityDraft(category.data, value(form, "mode"), {
        amount: value(form, "amount"),
        previous: value(form, "previous"),
        current: value(form, "current"),
        rate: value(form, "rate"),
      })
    : null;
  if (!lease.success || !category.success || !dates || !terms) {
    return {
      error:
        "Check the lease, dates and amount, then review the invoice again.",
      reload: true,
    };
  }
  const retry = {
    error: "Couldn’t confirm the invoice. Retry to check this same charge.",
  };
  try {
    const actor = await landlordId();
    if (!actor)
      return {
        error: "Sign in as a landlord to issue an invoice.",
        reload: true,
      };
    const { data, error } = await createAdminClient()
      .rpc("issue_utility_invoice", {
        p_actor_id: actor,
        p_lease_id: lease.data,
        p_category: category.data,
        p_period: `${dates.period}-01`,
        p_due_on: dates.dueOn,
        p_terms: terms.terms,
      })
      .abortSignal(AbortSignal.timeout(10_000));
    const result = utilityInvoiceMutation.safeParse(data);
    if (error || !result.success) return retry;
    switch (result.data.outcome) {
      case "issued":
        if (!result.data.id) return retry;
        refreshUtilityViews();
        return { saved: result.data.id };
      case "duplicate":
        return {
          error:
            "An invoice for this utility and month already exists on this lease.",
          reload: true,
        };
      case "invalid":
        return {
          error:
            "Check that the month falls within the lease and the due date and amount are valid.",
          reload: true,
        };
      case "unavailable":
      case "conflict":
        return {
          error:
            "This lease is unavailable for a new utility invoice. Reload to review it.",
          reload: true,
        };
      default:
        return retry;
    }
  } catch {
    return retry;
  }
}

export async function voidUtilityInvoice(
  invoiceId: string,
  _previous: UtilityActionState,
  _form: FormData,
): Promise<UtilityActionState> {
  const invoice = utilityInvoiceId.safeParse(invoiceId);
  const blocked = {
    error: "Couldn’t cancel this invoice. Reload to check its payment status.",
    reload: true,
  };
  if (!invoice.success) return blocked;
  try {
    const actor = await landlordId();
    if (!actor) return blocked;
    const { data, error } = await createAdminClient()
      .rpc("void_utility_invoice", {
        p_actor_id: actor,
        p_invoice_id: invoice.data,
      })
      .abortSignal(AbortSignal.timeout(10_000));
    const result = utilityInvoiceMutation.safeParse(data);
    if (
      error ||
      !result.success ||
      result.data.outcome !== "void" ||
      result.data.id !== invoice.data
    )
      return blocked;
    refreshUtilityViews();
    return { saved: invoice.data };
  } catch {
    return blocked;
  }
}
