"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createAdminClient } from "@/lib/supabase/admin";

export type DisputeDecisionState = {
  status: "idle" | "saved" | "stale" | "error";
  message: string;
};

export async function reviewDispute(
  disputeId: string,
  expectedUpdatedAt: string | null,
  _previous: DisputeDecisionState,
  form: FormData,
): Promise<DisputeDecisionState> {
  const failure = {
    status: "error",
    message: "Couldn’t save the update. Try again.",
  } as const;
  const id = sanitizeUUID(disputeId);
  const action = form.get("decision");
  const rawResolution = form.get("resolution");
  const resolution =
    typeof rawResolution === "string" ? rawResolution.trim() : "";
  if (
    !id ||
    !z
      .string()
      .datetime({ offset: true })
      .nullable()
      .safeParse(expectedUpdatedAt).success
  )
    return failure;
  if (action !== "investigate" && action !== "resolve" && action !== "close")
    return failure;
  if (action !== "investigate" && (!resolution || resolution.length > 1000)) {
    return {
      status: "error",
      message: "Write an outcome between 1 and 1,000 characters.",
    };
  }

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId)
      return {
        status: "error",
        message: "Your admin session couldn’t be verified. Sign in again.",
      };

    const admin = createAdminClient();
    const { data: saved, error } = await admin.rpc("review_booking_dispute", {
      p_dispute_id: id,
      p_admin_id: userId,
      p_expected_updated_at: expectedUpdatedAt,
      p_action: action,
      p_resolution: action === "investigate" ? null : resolution,
    });
    if (error) {
      console.error("[Admin disputes] Decision failed", error.code);
      return failure;
    }
    if (!saved) {
      return {
        status: "stale",
        message:
          "This case changed while you were reviewing it. Reload to see the current status.",
      };
    }
    revalidatePath("/admin/disputes");
    revalidatePath(`/admin/disputes/${id}`);
    revalidatePath("/dashboard/bookings");
    revalidatePath("/dashboard/bookings/[id]", "page");
    revalidatePath("/dashboard/bookings/[id]/dispute", "page");
    revalidatePath("/dashboard/provider/jobs");
    revalidatePath("/dashboard/provider/jobs/[id]", "page");
    return {
      status: "saved",
      message: action === "investigate" ? "Review started." : "Outcome saved.",
    };
  } catch (error) {
    console.error(
      "[Admin disputes] Could not update the case",
      error instanceof Error ? error.name : "unknown",
    );
    return failure;
  }
}
