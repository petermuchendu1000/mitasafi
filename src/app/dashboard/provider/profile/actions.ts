/**
 * Provider Profile Server Actions
 *
 * Server actions for managing provider profiles, service areas,
 * working hours, and profile photos.
 *
 * PERFORMANCE OPTIMIZED:
 * - Uses getCachedUser() for auth deduplication
 * - Uses getCachedProviderId() for lightweight provider lookups
 * - Parallel queries where possible (Promise.all)
 */

"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCachedUser, getCachedProviderId } from "@/lib/cache/queries";
import { revalidatePath } from "next/cache";
import {
  buildWeeklyHours,
  readWeeklyHours,
} from "@/lib/services/provider-working-hours";
import {
  RESPONSE_TIME_OPTIONS,
  SOCIAL_PLATFORMS,
} from "@/types/provider-profile";
import type {
  Neighborhood,
  NeighborhoodCluster,
  ProviderWorkingHours,
  ProfileBasicsFormData,
  WorkingHoursFormData,
  ServiceAreasFormData,
  SocialLinks,
} from "@/types/provider-profile";

// ============================================================================
// TYPES
// ============================================================================

type SavedServiceArea = {
  area_name: string;
  is_primary_area: boolean | null;
  area_type: string | null;
};

function revalidateProfile(providerId: string) {
  revalidatePath("/dashboard/provider");
  revalidatePath("/dashboard/provider/profile");
  revalidatePath(`/services/provider/${providerId}`);
}

// ============================================================================
// NEIGHBORHOODS
// ============================================================================

/**
 * Get all active neighborhoods grouped by cluster
 */
export async function getNeighborhoodsByCluster(): Promise<{
  clusters: NeighborhoodCluster[];
  error: string | null;
}> {
  try {
    const supabase = createAdminClient();

    const { data: neighborhoods, error } = await supabase
      .from("neighborhoods")
      .select("*")
      .eq("is_active", true)
      .order("display_order");

    if (error) throw error;

    // Group by cluster
    const clusterMap = new Map<string, Neighborhood[]>();

    for (const n of neighborhoods || []) {
      const neighborhood = n as Neighborhood;
      const cluster = neighborhood.cluster || "Other";
      if (!clusterMap.has(cluster)) {
        clusterMap.set(cluster, []);
      }
      clusterMap.get(cluster)!.push(neighborhood);
    }

    const clusters: NeighborhoodCluster[] = Array.from(
      clusterMap.entries(),
    ).map(([cluster, neighborhoods]) => ({ cluster, neighborhoods }));

    return { clusters, error: null };
  } catch (error) {
    console.error("Error fetching neighborhoods:", error);
    return { clusters: [], error: "Failed to load neighborhoods" };
  }
}

/**
 * Get all neighborhoods as flat list
 */
export async function getAllNeighborhoods(): Promise<{
  neighborhoods: Neighborhood[];
  error: string | null;
}> {
  try {
    const supabase = await createClient();

    const { data, error } = await supabase
      .from("neighborhoods")
      .select("*")
      .eq("is_active", true)
      .order("name");

    if (error) throw error;

    return { neighborhoods: (data || []) as Neighborhood[], error: null };
  } catch (error) {
    console.error("Error fetching neighborhoods:", error);
    return { neighborhoods: [], error: "Failed to load neighborhoods" };
  }
}

// ============================================================================
// PROVIDER PROFILE
// ============================================================================

type ProfileDetails = {
  id: string;
  account_status: string | null;
  business_name: string;
  headline: string | null;
  bio: string | null;
  years_experience: string | null;
  languages: string[] | null;
  profile_photo_url: string | null;
  service_radius_km: number | null;
  social_links: SocialLinks;
  working_hours: ProviderWorkingHours[];
};

/** Load the profile, provider-wide coverage and weekly hours. */
export async function getProviderProfile(): Promise<{
  profile: ProfileDetails | null;
  areas: SavedServiceArea[];
}> {
  try {
    const { user } = await getCachedUser();
    if (!user) return { profile: null, areas: [] };

    const supabase = await createClient();
    const { data: provider, error: providerError } = await supabase
      .from("service_providers")
      .select(
        "id, account_status, business_name, headline, bio, years_experience, languages, profile_photo_url, service_radius_km, social_links",
      )
      .eq("user_id", user.id)
      .single();
    if (providerError) throw providerError;
    if (!provider) return { profile: null, areas: [] };

    const [coverage, hours] = await Promise.all([
      supabase
        .from("provider_service_areas")
        .select("area_name, is_primary_area, area_type")
        .eq("provider_id", provider.id)
        .is("service_id", null)
        .order("is_primary_area", { ascending: false, nullsFirst: false })
        .order("area_name"),
      supabase
        .from("provider_availability_intervals")
        .select("*")
        .eq("provider_id", provider.id)
        .is("service_id", null)
        .eq("is_exception", false)
        .eq("is_active", true),
    ]);
    if (coverage.error) throw coverage.error;
    if (hours.error) throw hours.error;

    return {
      profile: {
        ...provider,
        social_links: (provider.social_links as SocialLinks | null) ?? {},
        working_hours: readWeeklyHours(hours.data ?? []),
      },
      areas: coverage.data ?? [],
    };
  } catch (error) {
    console.error("Error fetching provider profile:", error);
    return { profile: null, areas: [] };
  }
}

/**
 * Update profile basics (headline, bio, experience, languages)
 * PERFORMANCE: Uses cached auth
 */
export async function updateProfileBasics(
  data: ProfileBasicsFormData,
): Promise<{
  success: boolean;
  error: string | null;
}> {
  try {
    // Use cached auth - deduped with layout
    const { user, error: authError } = await getCachedUser();

    if (authError || !user) {
      return { success: false, error: authError || "Not authenticated" };
    }

    // Validate
    if (!data.headline || data.headline.length < 10) {
      return {
        success: false,
        error: "Headline must be at least 10 characters",
      };
    }
    if (!data.bio || data.bio.length < 100) {
      return { success: false, error: "Bio must be at least 100 characters" };
    }
    if (data.headline.length > 80) {
      return {
        success: false,
        error: "Headline must be 80 characters or less",
      };
    }
    if (data.bio.length > 500) {
      return { success: false, error: "Bio must be 500 characters or less" };
    }

    // First verify provider exists for this user
    const supabase = await createClient();
    const { data: provider, error: fetchError } = await supabase
      .from("service_providers")
      .select("id")
      .eq("user_id", user.id)
      .single();

    if (fetchError || !provider) {
      console.error("Provider not found for user:", user.id, fetchError);
      return {
        success: false,
        error: "Provider profile not found. Please complete signup first.",
      };
    }

    // Update using user-scoped client — RLS ensures only own row is writable
    const { error } = await supabase
      .from("service_providers")
      .update({
        headline: data.headline.trim(),
        tagline: data.headline.trim(), // Sync: tagline mirrors headline for backward-compat (search, cards, FeaturedByPrice)
        bio: data.bio.trim(),
        years_experience: data.years_experience || null,
        languages: data.languages || [],
        updated_at: new Date().toISOString(),
      })
      .eq("id", provider.id);

    if (error) {
      console.error("Profile basics update error:", JSON.stringify(error));
      return {
        success: false,
        error: error.message || error.code || "Database update failed",
      };
    }

    revalidateProfile(provider.id);
    return { success: true, error: null };
  } catch (error) {
    // Handle different error types properly
    console.error(
      "Error updating profile basics:",
      JSON.stringify(error),
      error,
    );

    let errorMessage = "Failed to update profile";
    if (error instanceof Error) {
      errorMessage = error.message;
    } else if (typeof error === "object" && error !== null) {
      if ("message" in error && typeof error.message === "string") {
        errorMessage = error.message;
      } else {
        errorMessage = JSON.stringify(error);
      }
    }
    return { success: false, error: errorMessage };
  }
}

/**
 * Update provider social media links
 */
export async function updateSocialLinks(data: Record<string, string>): Promise<{
  success: boolean;
  error: string | null;
}> {
  try {
    const { user, error: authError } = await getCachedUser();
    if (authError || !user) {
      return { success: false, error: authError || "Not authenticated" };
    }

    const links: Record<string, string> = {};
    for (const platform of SOCIAL_PLATFORMS) {
      const value = data[platform.key];
      if (!value) continue;
      try {
        const url = new URL(value);
        if (url.protocol !== "https:" && url.protocol !== "http:") {
          throw new Error("Invalid protocol");
        }
        links[platform.key] = url.href;
      } catch {
        return {
          success: false,
          error: `Enter a valid ${platform.label} link.`,
        };
      }
    }

    const supabase = await createClient();
    const { data: provider, error: fetchError } = await supabase
      .from("service_providers")
      .select("id")
      .eq("user_id", user.id)
      .single();

    if (fetchError || !provider) {
      return { success: false, error: "Provider profile not found." };
    }

    // Update using user-scoped client — RLS ensures only own row is writable
    const { error } = await supabase
      .from("service_providers")
      .update({
        social_links: links,
        updated_at: new Date().toISOString(),
      })
      .eq("id", provider.id);

    if (error) {
      return {
        success: false,
        error: error.message || "Database update failed",
      };
    }

    revalidateProfile(provider.id);
    return { success: true, error: null };
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Failed to update social links";
    return { success: false, error: errorMessage };
  }
}

/**
 * Upload profile photo to Supabase Storage
 * Uses admin client to bypass storage RLS
 */
export async function uploadProfilePhoto(formData: FormData): Promise<{
  success: boolean;
  url?: string;
  error: string | null;
}> {
  try {
    const { user, error: authError } = await getCachedUser();

    if (authError || !user) {
      return { success: false, error: authError || "Not authenticated" };
    }
    const supabase = await createClient();

    const file = formData.get("file") as File | null;
    if (!file) {
      return { success: false, error: "No file provided" };
    }

    // Validate file type
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      return {
        success: false,
        error: "Please upload a JPG, PNG, or WebP image",
      };
    }

    // Validate file size (5MB max)
    if (file.size > 5 * 1024 * 1024) {
      return { success: false, error: "Image must be less than 5MB" };
    }

    // Get provider ID
    const { data: provider } = await supabase
      .from("service_providers")
      .select("id")
      .eq("user_id", user.id)
      .single();

    if (!provider) {
      return { success: false, error: "Provider profile not found" };
    }

    const admin = createAdminClient();
    const fileExt =
      file.type === "image/png"
        ? "png"
        : file.type === "image/webp"
          ? "webp"
          : "jpg";
    const fileName = `profile-photos/${provider.id}/${Date.now()}.${fileExt}`;

    const { data, error: uploadError } = await admin.storage
      .from("provider-public")
      .upload(fileName, file, {
        contentType: file.type,
        upsert: false,
      });

    if (uploadError) {
      console.error("Profile photo upload error:", uploadError);
      return { success: false, error: "Failed to upload image" };
    }

    const {
      data: { publicUrl },
    } = admin.storage.from("provider-public").getPublicUrl(data.path);

    // Update the profile_photo_url in the database
    const { error: updateError } = await supabase
      .from("service_providers")
      .update({
        profile_photo_url: publicUrl,
        updated_at: new Date().toISOString(),
      })
      .eq("id", provider.id);

    if (updateError) {
      console.error("Error updating profile photo URL:", updateError);
      return { success: false, error: "Failed to save photo URL" };
    }

    revalidateProfile(provider.id);
    return { success: true, url: publicUrl, error: null };
  } catch (error) {
    console.error("Error uploading profile photo:", error);
    return { success: false, error: "Failed to upload photo" };
  }
}

/**
 * Save provider-wide coverage without changing any service-specific areas.
 */
export async function updateServiceAreas(data: ServiceAreasFormData): Promise<{
  success: boolean;
  error: string | null;
}> {
  try {
    const { user } = await getCachedUser();
    if (!user) {
      return { success: false, error: "Sign in to save your service areas." };
    }
    const { providerId } = await getCachedProviderId();
    if (!providerId) {
      return { success: false, error: "Provider profile not found." };
    }

    const areaIds = [...new Set(data.service_area_ids)];
    if (!areaIds.includes(data.base_neighborhood_id) || areaIds.length > 10) {
      return {
        success: false,
        error: "Choose a base location and up to 10 service areas.",
      };
    }
    const radius = data.service_radius_km;
    if (!Number.isInteger(radius) || radius < 5 || radius > 50) {
      return {
        success: false,
        error: "Choose a travel radius from 5 to 50 km.",
      };
    }

    const admin = createAdminClient();
    const { error } = await admin.rpc("save_provider_profile_areas", {
      p_provider_id: providerId,
      p_base_id: data.base_neighborhood_id,
      p_area_ids: areaIds,
      p_radius: radius,
    });
    if (error) {
      console.error("Error saving provider service areas:", error);
      return {
        success: false,
        error:
          error.code === "22023"
            ? "One of the selected areas is no longer available. Reload and try again."
            : "We couldn’t save your service areas. Try again.",
      };
    }
    revalidateProfile(providerId);
    return { success: true, error: null };
  } catch (error) {
    console.error("Error saving provider service areas:", error);
    return {
      success: false,
      error: "We couldn’t save your service areas. Try again.",
    };
  }
}

// ============================================================================
// WORKING HOURS
// ============================================================================

/**
 * Update provider's working hours
 *
 * PERFORMANCE: Uses cached auth
 * Uses provider_availability_intervals table (canonical) with recurrence rules.
 * Day-of-week schedules are converted to weekly recurring intervals.
 */
export async function updateWorkingHours(data: WorkingHoursFormData): Promise<{
  success: boolean;
  error: string | null;
}> {
  try {
    const { user } = await getCachedUser();
    if (!user)
      return { success: false, error: "Sign in to save your availability." };
    const { providerId } = await getCachedProviderId();
    if (!providerId)
      return { success: false, error: "Provider profile not found." };

    let intervals;
    try {
      intervals = buildWeeklyHours(data.schedule);
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error ? error.message : "Check your working hours.",
      };
    }

    const {
      emergency_available: emergency,
      emergency_surcharge_type: type,
      emergency_surcharge_amount: amount,
      response_time: responseTime,
    } = data;
    if (
      responseTime &&
      !RESPONSE_TIME_OPTIONS.some((option) => option.value === responseTime)
    ) {
      return { success: false, error: "Choose a response time from the list." };
    }
    if (
      emergency &&
      ((type != null && type !== "fixed" && type !== "percent") ||
        (amount != null &&
          (!type ||
            !Number.isFinite(amount) ||
            amount < 0 ||
            amount > (type === "percent" ? 100 : 50000))))
    ) {
      return { success: false, error: "Check the urgent request surcharge." };
    }

    const admin = createAdminClient();
    const { error } = await admin.rpc("save_provider_working_hours", {
      p_provider_id: providerId,
      p_intervals: intervals,
      p_emergency_available: emergency,
      p_surcharge_type: type ?? null,
      p_surcharge_amount: amount ?? null,
      p_response_time: responseTime,
    });

    if (error) {
      console.error("[updateWorkingHours] Save failed:", error);
      return {
        success: false,
        error:
          error.code === "23P01"
            ? "These hours overlap an existing availability window. Choose a different time and try again."
            : "We couldn’t save your availability. Try again.",
      };
    }

    revalidateProfile(providerId);
    revalidatePath("/dashboard/provider/availability");
    return { success: true, error: null };
  } catch (error) {
    console.error("[updateWorkingHours] Unexpected error:", error);
    return {
      success: false,
      error: "We couldn’t save your availability. Try again.",
    };
  }
}

/**
 * Get provider's current working hours
 *
 * Reads general weekly intervals and converts their timestamps to local hours.
 */
export async function getProviderWorkingHours(): Promise<{
  hours: ProviderWorkingHours[];
  emergencyAvailable: boolean;
  emergencySurchargeType: string | null;
  emergencySurchargeAmount: number | null;
  responseTime: string | null;
  error: string | null;
}> {
  const defaultResponse = {
    hours: [],
    emergencyAvailable: false,
    emergencySurchargeType: null,
    emergencySurchargeAmount: null,
    responseTime: null,
  };

  try {
    // Use cached auth - deduped with layout (0ms if already called)
    const { user, error: authError } = await getCachedUser();

    if (authError || !user) {
      return { ...defaultResponse, error: authError || "Not authenticated" };
    }

    // Use admin client for reads
    const adminClient = createAdminClient();

    // First get provider ID (need it for intervals query)
    const { data: provider, error: providerError } = await adminClient
      .from("service_providers")
      .select(
        "id, emergency_available, emergency_surcharge_type, emergency_surcharge_amount, response_time",
      )
      .eq("user_id", user.id)
      .single();

    if (providerError || !provider)
      return { ...defaultResponse, error: "Couldn’t load provider settings." };

    const { data: intervals, error: hoursError } = await adminClient
      .from("provider_availability_intervals")
      .select("id, provider_id, available_from, available_to, recurrence_rule")
      .eq("provider_id", provider.id)
      .is("service_id", null)
      .eq("is_exception", false)
      .eq("is_active", true)
      .order("available_from", { ascending: true });
    if (hoursError)
      return { ...defaultResponse, error: "Couldn’t load your working hours." };
    const hours = readWeeklyHours(intervals ?? []);

    return {
      hours,
      emergencyAvailable: provider.emergency_available || false,
      emergencySurchargeType: provider.emergency_surcharge_type || null,
      emergencySurchargeAmount: provider.emergency_surcharge_amount ?? null,
      responseTime: provider.response_time || null,
      error: null,
    };
  } catch (error) {
    console.error("Error fetching working hours:", error);
    return { ...defaultResponse, error: "Failed to load hours" };
  }
}

// ============================================================================
// PROFILE COMPLETION
// ============================================================================

/**
 * Manually recalculate profile completion
 */
export async function recalculateProfileCompletion(): Promise<{
  percent: number;
  error: string | null;
}> {
  try {
    const { user, error: authError } = await getCachedUser();

    if (authError || !user) {
      return { percent: 0, error: authError || "Not authenticated" };
    }
    const supabase = await createClient();

    const { data: provider } = await supabase
      .from("service_providers")
      .select("id")
      .eq("user_id", user.id)
      .single();

    if (!provider) {
      return { percent: 0, error: "Provider not found" };
    }

    // Call the database function (not in generated types but exists in DB)
    const { data, error } = await supabase.rpc(
      "calculate_provider_profile_completion" as never,
      {
        p_provider_id: provider.id,
      } as never,
    );

    if (error) throw error;

    revalidatePath("/dashboard/provider");
    return { percent: (data as number) || 0, error: null };
  } catch (error) {
    console.error("Error calculating completion:", error);
    return { percent: 0, error: "Failed to calculate completion" };
  }
}
