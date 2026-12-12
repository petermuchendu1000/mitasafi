"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { teamRepairTargets, type TeamRepairTarget } from "@/lib/landlord/team-repair-status";
import { landlordRepairHref } from "@/lib/landlord/repair-workflow";
import { findTeamRepair, listTeamAssignments } from "@/lib/landlord/team-workspace";
import { propertyTeamPath } from "@/lib/security/route-access";
import { createClient } from "@/lib/supabase/server";

type TeamRepairResult =
  | { ok: true; status: TeamRepairTarget }
  | { ok: false; error: string; reload?: true };

const updateInput = z.object({
  assignmentId: z.string().uuid(),
  repairId: z.string().uuid(),
  displayedStatus: z.string().nullable(),
  displayedUpdatedAt: z.string().datetime({ offset: true }).nullable(),
  nextStatus: z.enum(["in_progress", "completed"]),
});

const changed = {
  ok: false,
  error: "This request or your access may have changed. Refresh the workspace to continue.",
  reload: true,
} as const;

const failed = {
  ok: false,
  error: "We couldn’t confirm the update. Refresh the workspace to check the request.",
  reload: true,
} as const;

export async function updateTeamRepairStatus(
  assignmentId: string,
  repairId: string,
  displayedStatus: string | null,
  displayedUpdatedAt: string | null,
  nextStatus: TeamRepairTarget,
): Promise<TeamRepairResult> {
  const input = updateInput.safeParse({ assignmentId, repairId, displayedStatus, displayedUpdatedAt, nextStatus });
  if (!input.success || !teamRepairTargets(displayedStatus).includes(nextStatus)) return changed;

  try {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return { ok: false, error: "Sign in again to update this request.", reload: true };
    }

    const { assignments, error: assignmentError } = await listTeamAssignments(supabase, user.id);
    if (assignmentError) return failed;
    const assignment = assignments.find(({ id }) => id === input.data.assignmentId);
    if (!assignment || assignment.maintenanceAccess !== "all") return changed;

    const { repair, error: repairError } = await findTeamRepair(supabase, assignment, input.data.repairId);
    if (repairError) return failed;
    if (!repair || repair.status !== displayedStatus || repair.updatedAt !== displayedUpdatedAt) return changed;

    const patch = nextStatus === "completed"
      ? { status: nextStatus, completed_at: new Date().toISOString() }
      : { status: nextStatus };
    let query = supabase.from("maintenance_requests").update(patch)
      .eq("id", repair.id)
      .eq("landlord_id", assignment.landlordId)
      .eq("unit_id", repair.unitId)
      .eq("category", repair.category);
    query = displayedStatus === null ? query.is("status", null) : query.eq("status", displayedStatus);
    query = displayedUpdatedAt === null
      ? query.is("updated_at", null)
      : query.eq("updated_at", displayedUpdatedAt);

    // The signed-in database session rechecks current staff access at write time.
    const { data: saved, error } = await query.select("id,status").maybeSingle();
    if (error) return error.code === "42501" ? changed : failed;
    if (!saved) return changed;
    if (saved.id !== repair.id || saved.status !== nextStatus) return failed;

    revalidatePath(propertyTeamPath);
    revalidatePath("/dashboard/landlord/maintenance");
    revalidatePath(landlordRepairHref(repair.id));
    revalidatePath("/dashboard/landlord");
    revalidatePath("/dashboard/rent");
    if (repair.buildingId) revalidatePath(`/dashboard/landlord/buildings/${repair.buildingId}`);
    return { ok: true, status: nextStatus };
  } catch {
    return failed;
  }
}
