"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { normalizePropertyTeamInviteCode } from "@/lib/landlord/team-invite-code";
import {
  normalizeTeamWorkspaceQuery,
  teamWorkspaceHref,
} from "@/lib/landlord/team-workspace-url";
import {
  propertyTeamClaimPath,
  propertyTeamPath,
} from "@/lib/security/route-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type PropertyTeamClaimResult =
  | { status: "idle" | "format" | "invalid" | "phone_required" | "unavailable" }
  | { status: "linked"; href: string };

const loginPath = `/login?redirectTo=${encodeURIComponent(propertyTeamClaimPath)}`;

export async function claimPropertyTeamInvite(
  _previous: PropertyTeamClaimResult,
  form: FormData,
): Promise<PropertyTeamClaimResult> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) redirect(loginPath);

  const code = normalizePropertyTeamInviteCode(form.get("code"));
  if (!code) return { status: "format" };

  try {
    const { data, error } = await createAdminClient().rpc(
      "claim_property_staff_invite",
      { p_actor_id: user.id, p_code: code },
    );
    if (error || !data || typeof data !== "object" || Array.isArray(data)) {
      return { status: "unavailable" };
    }
    if (data.status === "invalid" || data.status === "phone_required") {
      return { status: data.status };
    }
    if (data.status === "linked" && typeof data.staff_id === "string") {
      const location = normalizeTeamWorkspaceQuery({
        assignment: data.staff_id,
      });
      if (location.assignment) {
        revalidatePath(propertyTeamPath);
        revalidatePath("/dashboard");
        revalidatePath("/dashboard/landlord/users");
        return { status: "linked", href: teamWorkspaceHref(location) };
      }
    }
  } catch {
    // A retry can recover a claim whose response was lost.
  }
  return { status: "unavailable" };
}

export async function switchPropertyTeamClaimAccount(): Promise<string> {
  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) return "We couldn’t sign you out. Try again in a moment.";
  } catch {
    return "We couldn’t sign you out. Try again in a moment.";
  }
  redirect(loginPath);
}
