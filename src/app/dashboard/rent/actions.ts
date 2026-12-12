"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import {
  landlordRepairHref,
  landlordRepairPath,
} from "@/lib/landlord/repair-workflow";
import { notifyRepairReported } from "@/lib/notifications/emit";
import { propertyTeamPath } from "@/lib/security/route-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { REPAIR_CATEGORIES, REPAIR_URGENCIES } from "@/lib/tenant/repairs";

const uuid = z.string().uuid();
const repairInput = z.object({
  leaseId: uuid,
  submissionId: uuid,
  category: z.enum(REPAIR_CATEGORIES),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(10).max(4000),
  urgency: z.enum(REPAIR_URGENCIES),
  preferredTime: z.string().trim().max(200),
  accessInstructions: z.string().trim().max(500),
});

export type RepairInput = Omit<z.input<typeof repairInput>, "category" | "urgency"> & {
  category: string;
  urgency: string;
};

export type RepairResult =
  | { success: true; requestId: string; replayed: boolean }
  | {
      success: false;
      error: string;
      reason?: "retry" | "conflict" | "unavailable" | "invalid";
    };

const retry = {
  success: false,
  error:
    "We couldn’t confirm your repair request. Try sending this same report again.",
  reason: "retry",
} as const;

const invalid = {
  success: false,
  error: "Check your repair details and try again.",
  reason: "invalid",
} as const;

export async function submitRepairRequest(
  input: RepairInput,
): Promise<RepairResult> {
  const parsed = repairInput.safeParse(input);
  if (!parsed.success) return invalid;
  const repair = parsed.data;

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return {
        success: false,
        error: "Sign in again to send your repair request.",
        reason: "unavailable",
      };
    }

    const { data, error } = await createAdminClient().rpc(
      "report_tenant_repair",
      {
        p_actor_id: user.id,
        p_lease_id: repair.leaseId,
        p_submission_id: repair.submissionId,
        p_category: repair.category,
        p_title: repair.title,
        p_description: repair.description,
        p_urgency: repair.urgency,
        p_preferred_time: repair.preferredTime || null,
        p_access_instructions: repair.accessInstructions || null,
      },
    );
    if (error || !data || typeof data !== "object" || Array.isArray(data))
      return retry;
    if (data.status === "not_eligible") {
      return {
        success: false,
        error:
          "We couldn’t report a repair for this lease. Choose a current lease in My Home.",
        reason: "unavailable",
      };
    }
    if (data.status === "conflict") {
      return {
        success: false,
        error:
          "This draft already has a saved request. Check your repair history before starting another.",
        reason: "conflict",
      };
    }
    if (data.status === "invalid") return invalid;
    if (data.status !== "created" && data.status !== "existing") return retry;

    const request = uuid.safeParse(data.repair_id);
    if (!request.success) return retry;
    const requestId = request.data;
    const replayed = data.status === "existing";

    // The inbox event is persisted by the RPC. The optional email can start
    // after replying, and retries of a saved request never send it again.
    if (!replayed) {
      after(() => notifyRepairReported({ requestId }));
    }
    revalidatePath("/dashboard/rent");
    revalidatePath(landlordRepairPath);
    revalidatePath(landlordRepairHref(requestId));
    revalidatePath("/dashboard/landlord");
    revalidatePath(propertyTeamPath);
    revalidatePath("/dashboard/notifications");
    return { success: true, requestId, replayed };
  } catch {
    return retry;
  }
}
