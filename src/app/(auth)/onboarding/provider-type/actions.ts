"use server";

import { revalidatePath } from "next/cache";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { buildProviderProfile } from "@/lib/identity/provider-profile";
import { hasRole } from "@/lib/identity/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

type ProviderType = "individual" | "company";
type SaveResult = {
  success: boolean;
  error?: string;
  code?: "already-set";
};

const saveError = "We couldn’t save your provider profile. Try again.";
function savedProviderType(
  saved: string | null | undefined,
  requested: ProviderType,
): SaveResult {
  if (!saved) return { success: false, error: saveError };
  if (saved === requested) return { success: true };
  return {
    success: false,
    code: "already-set",
    error: "An account type is already saved for this profile.",
  };
}

function refreshProvider() {
  revalidatePath("/dashboard/provider", "layout");
  revalidatePath("/dashboard/verify-provider");
  revalidatePath("/onboarding/provider-type");
}

export async function setProviderType(
  providerType: ProviderType,
): Promise<SaveResult> {
  if (providerType !== "individual" && providerType !== "company") {
    return {
      success: false,
      error: "Choose Individual or Registered business.",
    };
  }

  try {
    const { user } = await getCachedUser();
    if (!user) return { success: false, error: "Sign in again to continue." };

    const { roles, error: rolesError } = await getCachedRoles();
    if (rolesError) return { success: false, error: saveError };
    if (!hasRole(roles, "service_provider")) {
      return {
        success: false,
        error: "You need a provider account to continue.",
      };
    }

    const supabase = await createClient();
    const readProvider = () =>
      supabase
        .from("service_providers")
        .select("id, business_type")
        .eq("user_id", user.id)
        .maybeSingle();

    const { data: existing, error: lookupError } = await readProvider();
    if (lookupError) throw lookupError;
    if (existing?.business_type)
      return savedProviderType(existing.business_type, providerType);

    if (existing) {
      const { data: updated, error } = await supabase
        .from("service_providers")
        .update({
          business_type: providerType,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existing.id)
        .eq("user_id", user.id)
        .filter(
          "business_type",
          existing.business_type === null ? "is" : "eq",
          existing.business_type === null ? "null" : "",
        )
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (!updated) {
        const current = await readProvider();
        if (current.error) throw current.error;
        return savedProviderType(current.data?.business_type, providerType);
      }
    } else {
      const { data: profile, error } = await supabase
        .from("profiles")
        .select("full_name")
        .eq("id", user.id)
        .single();
      if (error || !profile) throw error ?? new Error("Profile missing");

      const built = buildProviderProfile({
        userId: user.id,
        businessName:
          profile.full_name?.trim() ||
          user.user_metadata?.full_name ||
          user.user_metadata?.name ||
          "Service provider",
        phoneCandidates: [],
        businessType: providerType,
        onboarding: true,
      });
      if (!built.ok) return { success: false, error: saveError };

      const admin = createAdminClient();
      const { error: insertError } = await admin
        .from("service_providers")
        .insert(built.record);
      if (insertError) {
        if (insertError.code !== "23505") throw insertError;
        const current = await readProvider();
        if (current.error) throw current.error;
        return savedProviderType(current.data?.business_type, providerType);
      }
    }

    refreshProvider();
    return { success: true };
  } catch (error) {
    console.error("[ProviderOnboarding] Could not save provider type:", error);
    return { success: false, error: saveError };
  }
}
