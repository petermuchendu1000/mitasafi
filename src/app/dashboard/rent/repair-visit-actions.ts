"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { landlordRepairHref } from "@/lib/landlord/repair-workflow";
import {
  repairVisitResponses,
  type RepairVisitResponse,
} from "@/lib/repairs/visit";
import { propertyTeamPath } from "@/lib/security/route-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const uuid = z.string().uuid();
const visitInput = z.object({
  requestId: uuid,
  leaseId: uuid,
  visitVersion: uuid,
  response: z.enum(repairVisitResponses),
});

const visitResult = z.object({
  status: z.enum([
    "updated",
    "unchanged",
    "changed",
    "not_eligible",
    "unavailable",
  ]),
});

type VisitResult =
  | { success: true; response: RepairVisitResponse }
  | {
      success: false;
      error: string;
      reason: "changed" | "not_eligible" | "unavailable" | "invalid";
    };

const unavailable = {
  success: false,
  error: "We couldn’t save your response. Try again.",
  reason: "unavailable",
} as const;

export async function respondToRepairVisit(
  input: z.input<typeof visitInput>,
): Promise<VisitResult> {
  const parsed = visitInput.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: "Reload the repair to check the latest visit details.",
      reason: "invalid",
    };
  }

  const { requestId, leaseId, visitVersion, response } = parsed.data;
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return {
        success: false,
        error: "Sign in again to respond to this visit.",
        reason: "not_eligible",
      };
    }

    const { data, error } = await createAdminClient().rpc(
      "respond_to_repair_visit",
      {
        p_actor_id: user.id,
        p_request_id: requestId,
        p_lease_id: leaseId,
        p_visit_version: visitVersion,
        p_response: response,
      },
    );
    if (error) return unavailable;
    const result = visitResult.safeParse(data);
    if (!result.success || result.data.status === "unavailable")
      return unavailable;
    if (result.data.status === "not_eligible") {
      return {
        success: false,
        error: "This visit is unavailable for this lease.",
        reason: "not_eligible",
      };
    }
    if (result.data.status === "changed") {
      return {
        success: false,
        error: "The visit has changed. Reload to see the latest details.",
        reason: "changed",
      };
    }

    revalidatePath("/dashboard/rent");
    revalidatePath(landlordRepairHref(requestId));
    revalidatePath(propertyTeamPath);
    revalidatePath("/dashboard/notifications");
    return { success: true, response };
  } catch {
    return unavailable;
  }
}
