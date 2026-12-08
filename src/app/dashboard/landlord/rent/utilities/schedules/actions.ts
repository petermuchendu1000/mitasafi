"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  landlordUtilitiesPath,
  utilityInvoiceCategory,
  utilityInvoiceId,
  utilityPaymentMax,
} from "@/lib/landlord/utility-invoices";
import { createAdminClient } from "@/lib/supabase/admin";

export type ScheduleAction = { message?: string; error?: string };

const fields = z.object({
  lease: utilityInvoiceId,
  category: utilityInvoiceCategory,
  amount: z
    .string()
    .trim()
    .regex(/^\d{1,8}(\.\d{1,2})?$/)
    .transform(Number)
    .pipe(z.number().min(1).max(utilityPaymentMax)),
  due: z
    .string()
    .regex(/^([1-9]|1\d|2[0-8])$/)
    .transform(Number),
});
const response = z.object({
  outcome: z.string(),
  id: utilityInvoiceId.optional(),
});
const unavailable = {
  error:
    "Couldn’t confirm the change. Check the current schedule before trying again.",
};

async function actorId() {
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

function refresh() {
  revalidatePath(`${landlordUtilitiesPath}/schedules`);
}

export async function saveUtilitySchedule(
  _state: ScheduleAction,
  form: FormData,
): Promise<ScheduleAction> {
  const parsed = fields.safeParse({
    lease: form.get("lease"),
    category: form.get("category"),
    amount: form.get("amount"),
    due: form.get("due"),
  });
  if (!parsed.success)
    return {
      error: "Choose a lease, service, amount and due day from 1 to 28.",
    };
  try {
    const actor = await actorId();
    if (!actor) return unavailable;
    const result = await createAdminClient()
      .rpc("save_utility_fixed_schedule", {
        p_actor_id: actor,
        p_lease_id: parsed.data.lease,
        p_category: parsed.data.category,
        p_amount: parsed.data.amount,
        p_due_day: parsed.data.due,
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const saved = response.safeParse(result.data);
    if (!result.error && saved.success && saved.data.outcome === "unavailable")
      return {
        error: "This lease isn’t available for monthly utility billing.",
      };
    if (
      result.error ||
      !saved.success ||
      saved.data.outcome !== "saved" ||
      !saved.data.id
    )
      return unavailable;
    refresh();
    return { message: "Monthly billing schedule saved." };
  } catch {
    return unavailable;
  }
}

export async function stopUtilitySchedule(
  id: string,
  _state: ScheduleAction,
  _form: FormData,
): Promise<ScheduleAction> {
  const schedule = utilityInvoiceId.safeParse(id);
  if (!schedule.success) return unavailable;
  try {
    const actor = await actorId();
    if (!actor) return unavailable;
    const result = await createAdminClient()
      .rpc("stop_utility_fixed_schedule", {
        p_actor_id: actor,
        p_schedule_id: schedule.data,
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const saved = response.safeParse(result.data);
    if (
      result.error ||
      !saved.success ||
      saved.data.outcome !== "stopped" ||
      saved.data.id !== schedule.data
    )
      return unavailable;
    refresh();
    return { message: "Monthly billing stopped." };
  } catch {
    return unavailable;
  }
}
