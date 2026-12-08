"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  landlordRentPaymentPlansPath,
  rentInstallmentCents,
  rentPlanId,
  rentPlanMutation,
  tenantRentPaymentPlansPath,
} from "@/lib/landlord/rent-payment-plans";
import { addDays, formatCivil, nairobiToday } from "@/lib/landlord/rent-status";
import { createAdminClient } from "@/lib/supabase/admin";

export type PlanActionState = { saved?: string; error?: string };
const date = z.string().date();

async function authorizedLandlord() {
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

function refreshPlans() {
  revalidatePath(landlordRentPaymentPlansPath);
  revalidatePath(tenantRentPaymentPlansPath);
}

export async function proposePlan(
  _previous: PlanActionState,
  form: FormData,
): Promise<PlanActionState> {
  const bills = form.getAll("billId");
  const billId = rentPlanId.safeParse(bills.length === 1 ? bills[0] : null);
  if (!billId.success) return { error: "Choose the rent bill for this plan." };

  const dates = form.getAll("dueOn");
  const amounts = form.getAll("amount");
  if (dates.length < 2 || dates.length > 6 || dates.length !== amounts.length) {
    return {
      error: "Add two to six installments, each with a date and an amount.",
    };
  }
  const today = nairobiToday();
  let previousDate = "";
  const firstDay = formatCivil(today);
  const lastDay = formatCivil(addDays(today, 365));
  const installments: { due_on: string; amount: number }[] = [];
  for (let index = 0; index < dates.length; index++) {
    const due = date.safeParse(dates[index]);
    const cents = rentInstallmentCents(amounts[index]);
    if (
      !due.success ||
      due.data < firstDay ||
      due.data > lastDay ||
      due.data <= previousDate
    ) {
      return {
        error:
          "Use different dates in order, from today through the next 365 days.",
      };
    }
    if (cents === null) {
      return {
        error:
          "Enter an amount from KES 1 to KES 10,000,000 for each installment, with up to two decimals.",
      };
    }
    previousDate = due.data;
    installments.push({ due_on: due.data, amount: cents / 100 });
  }

  try {
    const actor = await authorizedLandlord();
    if (!actor) return { error: "Sign in as a landlord to send a proposal." };
    const { data, error } = await createAdminClient()
      .rpc("propose_rent_payment_plan", {
        p_actor_id: actor,
        p_bill_id: billId.data,
        p_installments: installments,
      })
      .abortSignal(AbortSignal.timeout(10_000));
    const result = rentPlanMutation.safeParse(data);
    if (
      error?.code === "22023" ||
      (result.success && result.data.outcome === "stale")
    ) {
      return {
        error:
          "Check the current bill balance and the installment dates, then try again.",
      };
    }
    if (result.success && result.data.outcome === "conflict") {
      return {
        error:
          "This bill already has a payment plan. Refresh to see its latest status.",
      };
    }
    if (result.success && result.data.outcome === "unavailable") {
      return {
        error:
          "This bill is no longer eligible. Refresh to check the latest balance.",
      };
    }
    if (
      error ||
      !result.success ||
      result.data.outcome !== "proposed" ||
      !result.data.plan_id
    ) {
      return {
        error:
          "Couldn’t send the proposal. Refresh to check whether it was saved.",
      };
    }
    refreshPlans();
    return { saved: billId.data };
  } catch {
    return {
      error:
        "Couldn’t send the proposal. Refresh to check whether it was saved.",
    };
  }
}

export async function withdrawPlan(
  planId: string,
  _previous: PlanActionState,
  _form: FormData,
): Promise<PlanActionState> {
  const id = rentPlanId.safeParse(planId);
  if (!id.success) return { error: "Open the proposal again to withdraw it." };
  try {
    const actor = await authorizedLandlord();
    if (!actor)
      return { error: "Sign in as a landlord to withdraw a proposal." };
    const { data, error } = await createAdminClient()
      .rpc("decide_rent_payment_plan", {
        p_actor_id: actor,
        p_plan_id: id.data,
        p_action: "withdraw",
      })
      .abortSignal(AbortSignal.timeout(10_000));
    const result = rentPlanMutation.safeParse(data);
    if (
      error ||
      !result.success ||
      result.data.outcome !== "withdrawn" ||
      result.data.plan_id !== id.data
    ) {
      return {
        error:
          "Couldn’t withdraw this proposal. Refresh to check its latest status.",
      };
    }
    refreshPlans();
    return { saved: id.data };
  } catch {
    return {
      error:
        "Couldn’t withdraw this proposal. Refresh to check its latest status.",
    };
  }
}
