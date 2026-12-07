"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  rentIssue,
  rentIssueId,
  rentIssuePath,
  rentIssueReason,
  rentIssueReference,
  rentIssuesOwnerPath,
} from "@/lib/payments/rent-reversals";

export async function updateRentIssue(
  attemptId: string,
  _previous: { error?: string },
  fields: FormData,
): Promise<{ error?: string }> {
  const id = rentIssueId.safeParse(attemptId);
  const intent = fields.get("intent");
  if (
    !id.success ||
    (intent !== "report" && intent !== "submitted" && intent !== "closed")
  ) {
    return { error: "Open the payment again to manage this case." };
  }

  const reason = rentIssueReason.safeParse(fields.get("reason"));
  const reference = rentIssueReference.safeParse(fields.get("reference"));
  if (intent === "report" && !reason.success) {
    return { error: "Choose what happened with this payment." };
  }
  if (intent === "submitted" && !reference.success) {
    return { error: "Enter the case reference from Palpluss." };
  }

  try {
    const { data, error: authError } = await (
      await createClient()
    ).auth.getUser();
    if (authError || !data.user)
      return { error: "Sign in to update this case." };

    const admin = createAdminClient();
    const base = { p_actor_id: data.user.id, p_attempt_id: id.data };
    const result = await (intent === "report" && reason.success
      ? admin.rpc("request_tenant_rent_reversal", {
          ...base,
          p_reason: reason.data,
        })
      : admin.rpc("update_tenant_rent_reversal", {
          ...base,
          p_action: intent,
          ...(intent === "submitted" &&
            reference.success && { p_case_reference: reference.data }),
        }));
    const saved = rentIssue.safeParse(result.data);
    if (
      result.error ||
      !saved.success ||
      saved.data.attempt_id !== id.data.toLowerCase() ||
      !saved.data.request ||
      (intent !== "report" && saved.data.request.status !== intent)
    ) {
      return {
        error:
          "Couldn’t save that update. Reload the case to check its latest status.",
      };
    }
  } catch {
    return { error: "Couldn’t save that update. Try again." };
  }

  revalidatePath(rentIssuesOwnerPath);
  redirect(rentIssuePath(id.data));
}
