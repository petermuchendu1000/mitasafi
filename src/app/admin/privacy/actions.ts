"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { completeAdminPrivacyRequest } from "@/lib/services/admin-privacy";
import { privacyCaseHref, privacyPath, privacyReference } from "./privacy-view";

export type PrivacyActionState = { error?: string; reload?: boolean };

export async function completePrivacyRequest(
  id: string,
  requestedAt: string,
  _previous: PrivacyActionState,
  form: FormData,
): Promise<PrivacyActionState> {
  const confirmation = form.get("confirmation");
  if (confirmation !== "ERASE") return { error: "Type ERASE to confirm." };

  const result = await completeAdminPrivacyRequest({
    id,
    expectedRequest: requestedAt,
    confirmation,
    reference: privacyReference(id),
  });

  if (result === "success" || result === "already_completed") {
    revalidatePath(privacyPath);
    revalidatePath(privacyCaseHref(id));
    revalidatePath("/admin/audit");
    redirect(privacyCaseHref(id));
  }
  if (result === "protected_admin")
    return {
      error:
        "This account has protected admin access. Reload to review its current status.",
      reload: true,
    };
  if (result === "stale" || result === "not_found")
    return {
      error: "This request changed. Reload the case before continuing.",
      reload: true,
    };
  if (result === "denied")
    return {
      error:
        "We couldn’t verify your admin access. Sign in again before continuing.",
      reload: true,
    };
  return {
    error:
      "We couldn’t confirm completion. Reload to check the case before trying again.",
    reload: true,
  };
}
