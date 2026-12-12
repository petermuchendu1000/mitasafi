"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  landlordRepairHref,
  landlordRepairPath,
  repairToday,
  repairWorkflowActions,
  repairWorkflowOperations,
  type RepairScheduleSlot,
  type RepairWorkflowOperation,
} from "@/lib/landlord/repair-workflow";
import { propertyTeamPath } from "@/lib/security/route-access";
import { createAdminClient } from "@/lib/supabase/admin";

type RepairUpdateInput = {
  requestId: string;
  displayedStatus: string | null;
  displayedUpdatedAt: string | null;
  operation: RepairWorkflowOperation;
  scheduledDate?: string | null;
  scheduledTimeSlot?: RepairScheduleSlot | null;
};

type RepairUpdateResult =
  | { ok: true; changed: boolean }
  | { ok: false; error: string; reload?: true };

const uuid = z.string().uuid();
const inputSchema = z.object({
  requestId: uuid,
  displayedStatus: z.string().max(32).nullable(),
  displayedUpdatedAt: z.string().datetime({ offset: true }).nullable(),
  operation: z.enum(repairWorkflowOperations),
  scheduledDate: z.string().date().nullish(),
  scheduledTimeSlot: z.enum(["morning", "afternoon"]).nullish(),
});

const changed = {
  ok: false,
  error: "This request has changed. Refresh it before trying again.",
  reload: true,
} as const;
const unavailable = {
  ok: false,
  error:
    "We couldn’t confirm the update. Refresh the request to check its current status.",
  reload: true,
} as const;
const invalidSchedule = {
  ok: false,
  error: "Enter a visit date of today or later.",
} as const;

export async function updateLandlordRepair(
  input: RepairUpdateInput,
): Promise<RepairUpdateResult> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success)
    return input?.operation === "schedule" ? invalidSchedule : changed;
  const {
    requestId,
    displayedStatus,
    displayedUpdatedAt,
    operation,
    scheduledDate,
    scheduledTimeSlot,
  } = parsed.data;

  if (!repairWorkflowActions(displayedStatus).includes(operation))
    return changed;
  if (
    operation === "schedule" &&
    (!scheduledDate || scheduledDate < repairToday())
  ) {
    return invalidSchedule;
  }
  if (operation !== "schedule" && (scheduledDate || scheduledTimeSlot))
    return changed;

  try {
    const [session, roles] = await Promise.all([
      getCachedUser(),
      getCachedRoles(),
    ]);
    if (session.error || !session.user) {
      return {
        ok: false,
        error: "Sign in again to update this request.",
        reload: true,
      };
    }
    if (roles.error) return unavailable;
    if (!hasRole(roles.roles, "landlord")) return changed;

    const { data, error } = await createAdminClient().rpc(
      "update_landlord_repair",
      {
        p_actor_id: session.user.id,
        p_request_id: requestId,
        p_displayed_status: displayedStatus,
        p_displayed_updated_at: displayedUpdatedAt,
        p_action: operation,
        p_scheduled_date: scheduledDate ?? null,
        p_scheduled_time_slot: scheduledTimeSlot ?? null,
      },
    );
    if (error || !data || typeof data !== "object" || Array.isArray(data))
      return unavailable;
    if (data.status === "unchanged") return { ok: true, changed: false };
    if (data.status === "changed") return changed;
    if (data.status === "invalid")
      return operation === "schedule" ? invalidSchedule : changed;
    if (data.status !== "updated") return unavailable;

    const unit = uuid.safeParse(data.unit_id);
    const building = uuid.nullable().safeParse(data.building_id);
    if (!unit.success || !building.success) return unavailable;

    revalidatePath(landlordRepairPath);
    revalidatePath(landlordRepairHref(requestId));
    revalidatePath("/dashboard/landlord");
    revalidatePath("/dashboard/landlord/tenants/[id]", "page");
    revalidatePath(propertyTeamPath);
    revalidatePath("/dashboard/rent");
    revalidatePath("/dashboard/notifications");
    if (building.data) {
      const buildPath = `/dashboard/landlord/buildings/${building.data}`;
      revalidatePath(buildPath);
      revalidatePath(`${buildPath}/units/${unit.data}`);
    }
    return { ok: true, changed: true };
  } catch {
    return unavailable;
  }
}
