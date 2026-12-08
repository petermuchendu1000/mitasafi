"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  landlordMoveOutPath,
  moveOutId,
  moveOutReason,
  tenantMoveOutPath,
} from "@/lib/landlord/lease-move-out";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type MoveOutResponse = { error?: string; message?: string };

const decision = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept"), reason: z.literal("") }),
  z.object({ action: z.literal("request_changes"), reason: moveOutReason }),
]);
const resultSchema = z.object({
  outcome: z.string(),
  id: moveOutId.optional(),
});
const retry = {
  error:
    "Couldn’t confirm your response. Refresh to check its status before trying again.",
};

export async function respondToMoveOut(
  id: string,
  _state: MoveOutResponse,
  form: FormData,
): Promise<MoveOutResponse> {
  const statement = moveOutId.safeParse(id);
  const response = decision.safeParse({
    action: form.get("action"),
    reason: form.get("reason") ?? "",
  });
  if (!statement.success) return retry;
  if (!response.success)
    return { error: "Say what needs to change in 500 characters or fewer." };

  try {
    const {
      data: { user },
      error: sessionError,
    } = await (await createClient()).auth.getUser();
    if (sessionError || !user)
      return { error: "Sign in to respond to your statement." };
    const { action, reason } = response.data;
    const result = await createAdminClient()
      .rpc("decide_lease_move_out_settlement", {
        p_actor_id: user.id,
        p_statement_id: statement.data,
        p_action: action,
        ...(reason && { p_reason: reason }),
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const parsed = resultSchema.safeParse(result.data);
    if (result.error || !parsed.success) return retry;
    if (parsed.data.outcome === "changed") {
      revalidatePath(tenantMoveOutPath);
      return {
        error:
          "The lease or deposit details changed. Request an updated statement before accepting.",
      };
    }
    if (parsed.data.outcome === "conflict") {
      revalidatePath(tenantMoveOutPath);
      return {
        error:
          "The statement has been updated. Open the latest version to respond.",
      };
    }
    if (
      parsed.data.id !== statement.data ||
      parsed.data.outcome !==
        (action === "accept" ? "agreed" : "changes_requested")
    )
      return retry;
    revalidatePath(tenantMoveOutPath);
    revalidatePath(landlordMoveOutPath);
    return {
      message:
        action === "accept"
          ? "Statement agreed."
          : "Your request was shared with your landlord.",
    };
  } catch {
    return retry;
  }
}
