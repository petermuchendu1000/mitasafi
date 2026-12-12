"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  teamRepairTargets,
  type TeamRepairTarget,
} from "@/lib/landlord/team-repair-status";
import {
  landlordRepairHref,
  landlordRepairPath,
} from "@/lib/landlord/repair-workflow";
import { propertyTeamPath } from "@/lib/security/route-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

type TeamRepairResult =
  | { ok: true; status: TeamRepairTarget; renterNotified: boolean }
  | { ok: false; error: string; reload?: true };

const uuid = z.string().uuid();
const updateInput = z.object({
  assignmentId: uuid,
  repairId: uuid,
  displayedStatus: z.string().max(32).nullable(),
  displayedUpdatedAt: z.string().datetime({ offset: true }).nullable(),
  nextStatus: z.enum(["in_progress", "completed"]),
});
const updateResult = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("updated"),
    renter_notified: z.boolean(),
    building_id: uuid.nullable(),
  }),
  z.object({ status: z.literal("changed") }),
  z.object({ status: z.literal("unavailable") }),
]);

const changed = {
  ok: false,
  error:
    "This request or your access may have changed. Refresh the workspace to continue.",
  reload: true,
} as const;

const failed = {
  ok: false,
  error:
    "We couldn’t confirm the update. Refresh the workspace to check the request.",
  reload: true,
} as const;

export async function updateTeamRepairStatus(
  assignmentId: string,
  repairId: string,
  displayedStatus: string | null,
  displayedUpdatedAt: string | null,
  nextStatus: TeamRepairTarget,
): Promise<TeamRepairResult> {
  const input = updateInput.safeParse({
    assignmentId,
    repairId,
    displayedStatus,
    displayedUpdatedAt,
    nextStatus,
  });
  if (
    !input.success ||
    !teamRepairTargets(displayedStatus).includes(nextStatus)
  )
    return changed;

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return {
        ok: false,
        error: "Sign in again to update this request.",
        reload: true,
      };
    }

    // The database rechecks the exact assignment, repair revision and recipient
    // before committing the progress update and any notification together.
    const { data, error } = await createAdminClient().rpc(
      "update_staff_repair_progress",
      {
        p_actor_id: user.id,
        p_assignment_id: input.data.assignmentId,
        p_request_id: input.data.repairId,
        p_displayed_status: input.data.displayedStatus,
        p_displayed_updated_at: input.data.displayedUpdatedAt,
        p_next_status: input.data.nextStatus,
      },
    );
    if (error) return error.code === "42501" ? changed : failed;
    const result = updateResult.safeParse(data);
    if (!result.success || result.data.status === "unavailable") return failed;
    if (result.data.status === "changed") return changed;

    revalidatePath(propertyTeamPath);
    revalidatePath(landlordRepairPath);
    revalidatePath(landlordRepairHref(input.data.repairId));
    revalidatePath("/dashboard/landlord");
    revalidatePath("/dashboard/rent");
    if (result.data.renter_notified) revalidatePath("/dashboard/notifications");
    if (result.data.building_id) {
      revalidatePath(
        `/dashboard/landlord/buildings/${result.data.building_id}`,
      );
    }
    return {
      ok: true,
      status: nextStatus,
      renterNotified: result.data.renter_notified,
    };
  } catch {
    return failed;
  }
}
