/**
 * Service Provider Services - Server Actions
 *
 * CRUD operations for provider_services table.
 * Pattern: Auth check → Ownership verify → Operation → Revalidate
 */

"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCachedProviderId } from "@/lib/cache/queries";
import type { AddServicesInput } from "./new/types";

// Local ActionResult with optional generic
interface ActionResult<T = unknown> {
  success: boolean;
  error?: string;
  data?: T;
}

// =============================================================================
// HELPER TYPES (to handle Supabase inference)
// =============================================================================

interface NeighborhoodRow {
  id: string;
  name: string;
  cluster: string | null;
}

export interface NeighborhoodClusterResult {
  cluster: string;
  neighborhoods: NeighborhoodRow[];
}

// =============================================================================
// PUBLIC ACTION: Get Neighborhoods (for service wizard Step 4)
// =============================================================================
// Uses admin client to bypass RLS — neighborhoods is public reference data.

export async function getNeighborhoodsGrouped(): Promise<{
  clusters: NeighborhoodClusterResult[];
  error: string | null;
}> {
  try {
    const supabase = createAdminClient();

    const { data, error } = await supabase
      .from("neighborhoods")
      .select("id, name, cluster")
      .eq("is_active", true)
      .order("display_order");

    if (error) {
      console.error("getNeighborhoodsGrouped: query error", error);
      return { clusters: [], error: error.message };
    }

    if (!data || data.length === 0) {
      return { clusters: [], error: null };
    }

    // Group by cluster
    const clusterMap = new Map<string, NeighborhoodRow[]>();
    for (const n of data) {
      const key = (n as NeighborhoodRow).cluster || "Other";
      if (!clusterMap.has(key)) clusterMap.set(key, []);
      clusterMap.get(key)!.push(n as NeighborhoodRow);
    }

    const clusters: NeighborhoodClusterResult[] = Array.from(
      clusterMap.entries(),
    ).map(([cluster, neighborhoods]) => ({ cluster, neighborhoods }));

    return { clusters, error: null };
  } catch (err) {
    console.error("getNeighborhoodsGrouped: unexpected error", err);
    return {
      clusters: [],
      error:
        err instanceof Error ? err.message : "Failed to load neighborhoods",
    };
  }
}

// =============================================================================
// GET PROVIDER ID
// =============================================================================

/**
 * Get provider ID from currently authenticated user
 * OPTIMIZED: Uses React cache() for request-level deduplication
 */
async function getProviderId(): Promise<{
  providerId: string | null;
  error: string | null;
}> {
  // Use cached query (eliminates duplicate DB calls within same request)
  const result = await getCachedProviderId();

  return {
    providerId: result.providerId || null,
    error: result.error || null,
  };
}

// =============================================================================
// ADD SERVICES
// =============================================================================

/**
 * Upload a service image to Supabase Storage.
 * Uses admin client to bypass storage RLS.
 * Returns the public URL on success.
 */
export async function uploadServiceImage(
  formData: FormData,
): Promise<ActionResult<{ url: string }>> {
  try {
    const { providerId, error: authError } = await getProviderId();
    if (authError || !providerId) {
      return { success: false, error: authError || "Authentication failed" };
    }

    const file = formData.get("file") as File | null;
    const serviceId = formData.get("serviceId") as string | null;

    if (!file || !serviceId) {
      return { success: false, error: "Missing file or serviceId" };
    }

    // Validate file type & size (max 5MB)
    if (!file.type.startsWith("image/")) {
      return { success: false, error: "Only image files are allowed" };
    }
    if (file.size > 5 * 1024 * 1024) {
      return { success: false, error: "Image must be under 5MB" };
    }

    const admin = createAdminClient();
    const fileExt = file.name.split(".").pop()?.toLowerCase() || "jpg";
    const fileName = `service-images/${providerId}/${serviceId}_${Date.now()}.${fileExt}`;

    const { data, error: uploadError } = await admin.storage
      .from("provider-public")
      .upload(fileName, file, {
        contentType: file.type,
        upsert: false,
      });

    if (uploadError) {
      console.error("Service image upload error:", uploadError);
      return { success: false, error: "Failed to upload image" };
    }

    const {
      data: { publicUrl },
    } = admin.storage.from("provider-public").getPublicUrl(data.path);

    return { success: true, data: { url: publicUrl } };
  } catch (error) {
    console.error("Error in uploadServiceImage:", error);
    return { success: false, error: "An unexpected error occurred" };
  }
}

/**
 * Delete a service image from Supabase Storage.
 * Extracts the storage path from the public URL.
 */
export async function deleteServiceImage(
  publicUrl: string,
): Promise<ActionResult> {
  try {
    const { providerId, error: authError } = await getProviderId();
    if (authError || !providerId) {
      return { success: false, error: authError || "Authentication failed" };
    }

    // Extract storage path from public URL
    // URL format: https://<ref>.supabase.co/storage/v1/object/public/provider-documents/<path>
    const marker = "/provider-documents/";
    const idx = publicUrl.indexOf(marker);
    if (idx === -1) return { success: false, error: "Invalid image URL" };

    const storagePath = publicUrl.slice(idx + marker.length);

    // Verify the path belongs to this provider
    if (!storagePath.startsWith(`service-images/${providerId}/`)) {
      return { success: false, error: "Not authorized to delete this image" };
    }

    const admin = createAdminClient();
    const { error: deleteError } = await admin.storage
      .from("provider-public")
      .remove([storagePath]);

    if (deleteError) {
      console.error("Error deleting service image:", deleteError);
      return { success: false, error: "Failed to delete image" };
    }

    return { success: true };
  } catch (error) {
    console.error("Error in deleteServiceImage:", error);
    return { success: false, error: "An unexpected error occurred" };
  }
}

export async function addProviderServices(
  input: AddServicesInput,
): Promise<ActionResult<{ servicesSaved: boolean }>> {
  try {
    const { providerId, error: authError } = await getProviderId();
    if (authError || !providerId) {
      return { success: false, error: authError || "Authentication failed" };
    }

    const supabase = await createClient();

    // Prepare the records to insert
    const records = input.services.map((service) => ({
      provider_id: providerId,
      service_id: service.serviceId,
      custom_pricing: {
        amount: service.customPrice,
        type: service.priceType || "fixed",
        description: service.description || null,
        image_urls: service.imageUrls?.length ? service.imageUrls : null,
      },
      experience_years: service.experienceYears,
      is_active: true,
      capacity_scope: "per_service",
    }));

    // Insert all services (upsert to handle duplicates)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: insertError } = await (supabase as any)
      .from("provider_services")
      .upsert(records, {
        onConflict: "provider_id,service_id",
        ignoreDuplicates: false,
      });

    if (insertError) {
      console.error("Error adding services:", insertError);
      return {
        success: false,
        error: `Failed to add services: ${insertError.message || insertError.code || "Unknown error"}`,
      };
    }

    revalidatePath("/dashboard/provider/services");

    if (input.serviceAreas?.bulk?.length) {
      try {
        const adminClient = createAdminClient();
        const ids = [...new Set(input.serviceAreas.bulk)];
        const [
          { data: neighborhoods, error: lookupError },
          { data: existingAreas, error: areasError },
        ] = await Promise.all([
          adminClient
            .from("neighborhoods")
            .select("id, name")
            .in("id", ids)
            .eq("is_active", true),
          adminClient
            .from("provider_service_areas")
            .select("area_name")
            .eq("provider_id", providerId)
            .is("service_id", null),
        ]);

        if (lookupError || areasError || neighborhoods?.length !== ids.length) {
          throw (
            lookupError ||
            areasError ||
            new Error("Selected service areas unavailable")
          );
        }

        const existingNames = new Set(
          existingAreas.map(({ area_name }) => area_name),
        );
        const newAreas = [...new Set(neighborhoods.map(({ name }) => name))]
          .filter((name) => !existingNames.has(name))
          .map((name) => ({
            provider_id: providerId,
            area_name: name,
            area_type: "neighborhood",
            is_primary_area: false,
          }));

        if (newAreas.length) {
          const { error } = await adminClient
            .from("provider_service_areas")
            .insert(newAreas);
          if (error) throw error;
        }
      } catch (error) {
        console.error("[addProviderServices] Could not save areas:", error);
        return { success: false, data: { servicesSaved: true } };
      }
    }

    return { success: true };
  } catch (error) {
    console.error("Error in addProviderServices:", error);
    const errorMessage =
      error instanceof Error ? error.message : "Unknown error";
    return {
      success: false,
      error: `An unexpected error occurred: ${errorMessage}`,
    };
  }
}

// =============================================================================
// TOGGLE SERVICE ACTIVE STATUS
// =============================================================================

export async function setProviderServiceActive(
  providerServiceId: string,
  active: boolean,
): Promise<ActionResult> {
  try {
    if (typeof active !== "boolean") {
      return {
        success: false,
        error: "Choose whether to pause or resume this service",
      };
    }

    const { providerId, error: authError } = await getProviderId();
    if (authError || !providerId) {
      return { success: false, error: authError || "Authentication failed" };
    }

    const supabase = await createClient();
    const { data, error } = await supabase
      .from("provider_services")
      .update({ is_active: active, updated_at: new Date().toISOString() })
      .eq("id", providerServiceId)
      .eq("provider_id", providerId)
      .select("id")
      .maybeSingle();

    if (error || !data) {
      if (error) console.error("Error updating service visibility:", error);
      return {
        success: false,
        error: "Couldn’t update the service. Try again.",
      };
    }

    revalidatePath("/dashboard/provider/services");
    revalidatePath(`/dashboard/provider/services/${providerServiceId}`);
    return { success: true };
  } catch (error) {
    console.error("Error in setProviderServiceActive:", error);
    return { success: false, error: "Couldn’t update the service. Try again." };
  }
}

// =============================================================================
// UPDATE PROVIDER SERVICE (Edit page — price + description + images)
// =============================================================================

export async function updateProviderService(
  providerServiceId: string,
  data: {
    priceType: string;
    price: number | null;
    description: string | null;
    imageUrls: string[];
  },
): Promise<ActionResult> {
  try {
    const { providerId, error: authError } = await getProviderId();
    if (authError || !providerId) {
      return { success: false, error: authError || "Authentication failed" };
    }

    const supabase = await createClient();

    // Verify ownership
    const { data: existing, error: fetchError } = await supabase
      .from("provider_services")
      .select("id, provider_id")
      .eq("id", providerServiceId)
      .single();

    const service = existing as { id: string; provider_id: string } | null;
    if (fetchError || !service) {
      return { success: false, error: "Service not found" };
    }
    if (service.provider_id !== providerId) {
      return { success: false, error: "Not authorized" };
    }

    // Build custom_pricing JSON — single source of truth
    const customPricing: Record<string, unknown> = {
      amount: data.price,
      type: data.priceType || "fixed",
      description: data.description || null,
      image_urls: data.imageUrls.length > 0 ? data.imageUrls : null,
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: updateError } = await (supabase as any)
      .from("provider_services")
      .update({
        custom_pricing: customPricing,
        updated_at: new Date().toISOString(),
      })
      .eq("id", providerServiceId);

    if (updateError) {
      console.error("Error updating service:", updateError);
      return { success: false, error: "Failed to update service" };
    }

    revalidatePath("/dashboard/provider/services");
    revalidatePath(`/dashboard/provider/services/${providerServiceId}/edit`);
    return { success: true };
  } catch (error) {
    console.error("Error in updateProviderService:", error);
    return { success: false, error: "An unexpected error occurred" };
  }
}

// =============================================================================
// DELETE SERVICE
// =============================================================================

export async function deleteProviderService(
  providerServiceId: string,
): Promise<ActionResult> {
  try {
    const { providerId, error: authError } = await getProviderId();
    if (authError || !providerId) {
      return { success: false, error: authError || "Authentication failed" };
    }

    const supabase = await createClient();

    const { data, error: deleteError } = await supabase
      .from("provider_services")
      .delete()
      .eq("id", providerServiceId)
      .eq("provider_id", providerId)
      .select("custom_pricing")
      .maybeSingle();

    if (deleteError || !data) {
      if (deleteError) console.error("Error deleting service:", deleteError);
      return {
        success: false,
        error: "Couldn’t delete the service. Try again.",
      };
    }

    const pricing = data.custom_pricing;
    const urls =
      pricing && typeof pricing === "object" && !Array.isArray(pricing)
        ? pricing.image_urls
        : null;
    const paths = Array.isArray(urls)
      ? urls.flatMap((url) => {
          if (typeof url !== "string") return [];
          const marker =
            /\/storage\/v1\/object\/public\/provider-(?:public|documents)\//;
          const path = url.split(marker)[1];
          return path?.startsWith(`service-images/${providerId}/`)
            ? [path]
            : [];
        })
      : [];

    if (paths.length > 0) {
      try {
        const { error } = await createAdminClient()
          .storage.from("provider-public")
          .remove(paths);
        if (error)
          console.error("Error removing deleted service photos:", error);
      } catch (error) {
        console.error("Error removing deleted service photos:", error);
      }
    }

    revalidatePath("/dashboard/provider/services");
    revalidatePath(`/dashboard/provider/services/${providerServiceId}`);
    return { success: true };
  } catch (error) {
    console.error("Error in deleteProviderService:", error);
    return { success: false, error: "An unexpected error occurred" };
  }
}

// =============================================================================
// GET PROVIDER SERVICES (for listing)
// =============================================================================

export interface ProviderServiceWithDetails {
  id: string;
  service_id: string;
  custom_pricing: Record<string, unknown> | null;
  experience_years: number | null;
  is_active: boolean;
  created_at: string;
  image_urls: string[];
  service: {
    id: string;
    name: string;
    description: string | null;
    subcategory: {
      id: string;
      name: string;
      category: {
        id: string;
        name: string;
      };
    };
  };
}

/** Returns the signed-in provider's active and paused listings. */
export async function getProviderServices(): Promise<{
  services: ProviderServiceWithDetails[];
  error: string | null;
}> {
  try {
    const { providerId, error: providerError } = await getProviderId();
    if (providerError || !providerId) {
      return {
        services: [],
        error: providerError || "Provider profile not found",
      };
    }
    const supabase = await createClient();

    // Query ALL services (active + paused) — dashboard needs full list
    const { data, error } = await supabase
      .from("provider_services")
      .select(
        `
        id,
        service_id,
        custom_pricing,
        experience_years,
        is_active,
        created_at,
        service:services_with_categories!service_id (
          id,
          name,
          description,
          category_name,
          category_slug,
          subcategory_name
        )
      `,
      )
      .eq("provider_id", providerId)
      .order("created_at", { ascending: false });

    if (error) {
      return { services: [], error: error.message };
    }

    // Transform materialized view flat structure → nested
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const services = (data || []).map((item: any) => {
      const svc = Array.isArray(item.service) ? item.service[0] : item.service;
      const pricing = item.custom_pricing as Record<string, unknown> | null;
      const imageUrls = Array.isArray(pricing?.image_urls)
        ? pricing.image_urls.filter(
            (url): url is string => typeof url === "string" && url.length > 0,
          )
        : [];

      return {
        id: item.id,
        service_id: item.service_id,
        custom_pricing: pricing,
        experience_years: item.experience_years,
        is_active: item.is_active,
        created_at: item.created_at,
        image_urls: imageUrls,
        service: {
          id: svc?.id ?? item.service_id,
          name: svc?.name ?? "Home service",
          description: svc?.description ?? null,
          subcategory: {
            id: svc?.subcategory_id || "",
            name: svc?.subcategory_name || "",
            category: {
              id: svc?.category_id || "",
              name: svc?.category_name || "Other",
            },
          },
        },
      };
    });

    return { services, error: null };
  } catch (error) {
    console.error("Error in getProviderServices:", error);
    return {
      services: [],
      error: "An unexpected error occurred",
    };
  }
}

// =============================================================================
// GET SERVICE PREVIEW DATA (for client-view preview)
// =============================================================================

export interface ServicePreviewData {
  id: string;
  custom_pricing: Record<string, unknown> | null;
  is_active: boolean;
  service: {
    name: string;
    description: string | null;
    subcategory_name: string | null;
    category_name: string | null;
  };
  provider: {
    id: string;
    business_name: string | null;
    account_status: string | null;
    is_active: boolean | null;
    is_verified: boolean | null;
    primary_location: string | null;
    rating_average: number | null;
    rating_count: number | null;
    total_jobs_completed: number | null;
    service_areas: string[];
  };
}

export async function getServicePreview(
  providerServiceId: string,
): Promise<{ data: ServicePreviewData | null; error: string | null }> {
  try {
    const { providerId, error: authError } = await getProviderId();
    if (authError || !providerId) {
      return { data: null, error: authError || "Authentication failed" };
    }

    const supabase = await createClient();
    const [listingResult, providerResult, areasResult] = await Promise.all([
      supabase
        .from("provider_services")
        .select(
          "id, service_id, custom_pricing, is_active, service:services_with_categories!service_id(name, description, category_name, subcategory_name)",
        )
        .eq("id", providerServiceId)
        .eq("provider_id", providerId)
        .maybeSingle(),
      supabase
        .from("service_providers")
        .select(
          "id, business_name, account_status, is_active, is_verified, primary_location, average_rating, total_reviews, total_jobs_completed",
        )
        .eq("id", providerId)
        .single(),
      supabase
        .from("provider_service_areas")
        .select("area_name")
        .eq("provider_id", providerId)
        .order("area_name"),
    ]);

    const listing = listingResult.data;
    const provider = providerResult.data;
    if (listingResult.error || providerResult.error || areasResult.error) {
      console.error(
        "[Service preview] Could not load preview:",
        listingResult.error ?? providerResult.error ?? areasResult.error,
      );
      return { data: null, error: "Couldn’t load service preview" };
    }
    if (!listing || !provider)
      return { data: null, error: "Service not found" };

    const service = Array.isArray(listing.service)
      ? listing.service[0]
      : listing.service;
    const pricing = listing.custom_pricing;
    return {
      data: {
        id: listing.id,
        custom_pricing:
          pricing && typeof pricing === "object" && !Array.isArray(pricing)
            ? pricing
            : null,
        is_active: listing.is_active ?? false,
        service: {
          name: service?.name || "Home service",
          description: service?.description ?? null,
          subcategory_name: service?.subcategory_name ?? null,
          category_name: service?.category_name ?? null,
        },
        provider: {
          id: provider.id,
          business_name: provider.business_name,
          account_status: provider.account_status,
          is_active: provider.is_active,
          is_verified: provider.is_verified,
          primary_location: provider.primary_location,
          rating_average: provider.average_rating,
          rating_count: provider.total_reviews,
          total_jobs_completed: provider.total_jobs_completed,
          service_areas: [
            ...new Set(
              (areasResult.data ?? [])
                .map(({ area_name }) => area_name.trim())
                .filter(Boolean),
            ),
          ],
        },
      },
      error: null,
    };
  } catch (error) {
    console.error("[Service preview] Could not load preview:", error);
    return { data: null, error: "Couldn’t load service preview" };
  }
}

// =============================================================================
// GET SERVICE WITH DETAILS (for edit page)
// =============================================================================

export interface ServiceEditData {
  id: string;
  service_id: string;
  custom_pricing: Record<string, unknown> | null;
  service: {
    id: string;
    name: string;
    subcategory_name: string;
    category_name: string;
  };
}

export async function getServiceForEdit(
  providerServiceId: string,
): Promise<{ service: ServiceEditData | null; error: string | null }> {
  try {
    const { providerId, error: authError } = await getProviderId();
    if (authError || !providerId) {
      return { service: null, error: authError || "Authentication failed" };
    }

    const supabase = await createClient();

    // Use materialized view — same proven pattern as getProviderServices
    const { data, error } = await supabase
      .from("provider_services")
      .select(
        `
        id,
        service_id,
        custom_pricing,
        provider_id,
        service:services_with_categories!service_id (
          id,
          name,
          category_name,
          subcategory_name
        )
      `,
      )
      .eq("id", providerServiceId)
      .eq("provider_id", providerId)
      .single();

    if (error || !data) {
      return { service: null, error: "Service not found" };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const raw = data as any;
    const svc = Array.isArray(raw.service) ? raw.service[0] : raw.service;

    if (!svc) {
      return { service: null, error: "Service details not found" };
    }

    return {
      service: {
        id: raw.id,
        service_id: raw.service_id,
        custom_pricing: raw.custom_pricing,
        service: {
          id: svc.id,
          name: svc.name,
          subcategory_name: svc.subcategory_name || "",
          category_name: svc.category_name || "Other",
        },
      },
      error: null,
    };
  } catch (error) {
    console.error("Error in getServiceForEdit:", error);
    return { service: null, error: "An unexpected error occurred" };
  }
}
