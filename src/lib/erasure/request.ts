import "server-only";

import { revalidatePath } from "next/cache";
import { getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { readAccountErasureRequest } from "./request-status";

const unavailable = {
  success: false,
  error: "Couldn’t submit your request. Please try again.",
} as const;

export async function getAccountErasureRequest(userId: string) {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("profiles")
      .select("requested_at:metadata->deletion_requested_at")
      .eq("id", userId)
      .maybeSingle();

    return error || !data ? null : readAccountErasureRequest(data.requested_at);
  } catch {
    return null;
  }
}

/** Use the verified session as the sole source of the account ID. */
export async function submitAccountErasureRequest(confirmation: string) {
  if (confirmation !== "DELETE") {
    return { success: false, error: "Type DELETE to confirm your request." };
  }

  try {
    const { user, error: authError } = await getCachedUser();
    if (authError || !user || user.is_anonymous) {
      return { success: false, error: "Sign in to request account closure." };
    }

    const { data, error } = await createAdminClient().rpc(
      "request_my_account_erasure",
      { p_subject_id: user.id },
    );
    if (error) {
      console.error("[Account erasure] Request failed", error.code);
      return unavailable;
    }
    if (data !== "requested" && data !== "already_requested")
      return unavailable;

    revalidatePath("/dashboard/settings");
    revalidatePath("/dashboard/landlord/settings");
    revalidatePath("/dashboard/provider/settings");
    revalidatePath("/admin/privacy");
    return { success: true };
  } catch {
    return unavailable;
  }
}
