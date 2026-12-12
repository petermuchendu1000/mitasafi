"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  landlordRepairHref,
  landlordRepairPath,
} from "@/lib/landlord/repair-workflow";
import {
  repairCompletionResponses,
  type RepairCompletionResponse,
} from "@/lib/repairs/completion";
import { propertyTeamPath } from "@/lib/security/route-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const uuid = z.string().uuid();
const inputSchema = z.object({
  requestId: uuid,
  leaseId: uuid,
  completionVersion: uuid,
  response: z.enum(repairCompletionResponses),
});

const resultSchema = z.object({
  status: z.enum([
    "updated",
    "unchanged",
    "changed",
    "not_eligible",
    "unavailable",
  ]),
});

type CompletionResult =
  | { success: true; response: RepairCompletionResponse }
  | {
      success: false;
      reason: "changed" | "not_eligible" | "unavailable" | "invalid";
      error: string;
    };

const unavailable = {
  success: false,
  reason: "unavailable",
  error: "We couldn’t save your response. Try again.",
} as const;

export async function respondToRepairCompletion(
  input: z.input<typeof inputSchema>,
): Promise<CompletionResult> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      reason: "invalid",
      error: "Reload the repair to check its latest status.",
    };
  }

  const { requestId, leaseId, response, completionVersion } = parsed.data;
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return {
        success: false,
        reason: "not_eligible",
        error: "Sign in again to respond to this repair.",
      };
    }

    const { data, error } = await createAdminClient().rpc(
      "respond_to_repair_completion",
      {
        p_actor_id: user.id,
        p_request_id: requestId,
        p_lease_id: leaseId,
        p_completion_version: completionVersion,
        p_response: response,
      },
    );
    if (error) return unavailable;
    const result = resultSchema.safeParse(data);
    if (!result.success || result.data.status === "unavailable")
      return unavailable;
    if (result.data.status === "not_eligible") {
      return {
        success: false,
        reason: "not_eligible",
        error: "This repair can’t be updated from this lease.",
      };
    }
    if (result.data.status === "changed") {
      return {
        success: false,
        reason: "changed",
        error: "This repair has changed. Reload to see the latest status.",
      };
    }

    revalidatePath("/dashboard/rent");
    revalidatePath(landlordRepairPath);
    revalidatePath(landlordRepairHref(requestId));
    revalidatePath("/dashboard/landlord");
    revalidatePath(propertyTeamPath);
    revalidatePath("/dashboard/notifications");
    return { success: true, response };
  } catch {
    return unavailable;
  }
}
