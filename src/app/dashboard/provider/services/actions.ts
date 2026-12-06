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
import { servicePriceError } from "@/lib/services/service-price";
import {
  catalogPublicationSelect,
  isCatalogServicePublished,
  unavailableCatalogService,
} from "@/lib/services/catalog-publication";
import {
  editPriceTypes,
  maxPhotoBytes,
  maxServicePhotos,
  servicePhotoTypes,
  servicePhotoUrls,
  type EditPriceType,
} from "./[id]/edit/service-edit-data";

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

    const file = formData.get("file");
    const serviceId = formData.get("serviceId");
    if (
      !(file instanceof File) ||
      typeof serviceId !== "string" ||
      !/^[a-z0-9-]+$/i.test(serviceId)
    ) {
      return { success: false, error: "Choose a photo and try again." };
    }
    if (
      !servicePhotoTypes.includes(file.type) ||
      file.size === 0 ||
      file.size > maxPhotoBytes
    ) {
      return {
        success: false,
        error: "Choose a JPG, PNG, or WebP up to 5 MB.",
      };
    }

    const admin = createAdminClient();
    const extension = file.type.split("/")[1];
    const fileName = `service-images/${providerId}/${serviceId}_${crypto.randomUUID()}.${extension}`;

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

export async function addProviderServices(
  input: AddServicesInput,
): Promise<ActionResult<{ servicesSaved: boolean }>> {
  try {
    const { providerId, error: authError } = await getProviderId();
    if (authError || !providerId) {
      return { success: false, error: authError || "Authentication failed" };
    }

    if (!Array.isArray(input?.services) || input.services.length === 0) {
      return { success: false, error: "Choose at least one service." };
    }

    // Same price rule as the edit path. The wizard checks this too, but the
    // action is reachable on its own, and without it a price the column
    // cannot hold reaches the database and fails the whole upsert.
    for (const service of input.services) {
      if (service.priceType === "quote") continue;
      const priceError = servicePriceError(service.customPrice);
      if (priceError) {
        return { success: false, error: priceError };
      }
    }

    const supabase = await createClient();

    const ids = [...new Set(input.services.map(({ serviceId }) => serviceId))];
    const { data: published, error: catalogError } = await supabase
      .from("service_catalog_public")
      .select("id")
      .in("id", ids);
    if (catalogError) {
      return { success: false, error: "Couldn’t check the catalog. Try again." };
    }
    if (published.length !== ids.length) {
      return {
        success: false,
        error: "One or more selected services are no longer available. Return to Choose services to update your draft.",
      };
    }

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
      if (insertError.message === unavailableCatalogService)
        return { success: false, error: unavailableCatalogService };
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
      if (error?.message === unavailableCatalogService)
        return { success: false, error: unavailableCatalogService };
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
    priceType: EditPriceType;
    price: number | null;
    description: string;
    imageUrls: string[];
    updatedAt: string | null;
  },
): Promise<ActionResult<{ updatedAt: string | null }>> {
  try {
    // The price is checked against the shape the column actually accepts, so
    // a value the database would refuse is named here instead of coming back
    // as a generic save failure. See lib/services/service-price.
    const priceError =
      data && data.priceType !== "quote" ? servicePriceError(data.price) : null;
    if (priceError) return { success: false, error: priceError };

    if (
      !data ||
      !editPriceTypes.some(({ id }) => id === data.priceType) ||
      typeof data.description !== "string" ||
      !Array.isArray(data.imageUrls) ||
      !data.imageUrls.every((url) => typeof url === "string" && !!url.trim()) ||
      !data.imageUrls.length ||
      (data.updatedAt !== null &&
        (typeof data.updatedAt !== "string" ||
          !Number.isFinite(Date.parse(data.updatedAt))))
    ) {
      return {
        success: false,
        error: "Check your price and photos before saving.",
      };
    }

    const { providerId, error: authError } = await getProviderId();
    if (authError || !providerId)
      return { success: false, error: "Sign in to save your changes." };

    const supabase = await createClient();
    const { data: existing, error: fetchError } = await supabase
      .from("provider_services")
      .select("custom_pricing, updated_at")
      .eq("id", providerServiceId)
      .eq("provider_id", providerId)
      .maybeSingle();

    if (fetchError || !existing)
      return {
        success: false,
        error: "Couldn’t open this service. Try again.",
      };

    const previous = existing.custom_pricing;
    const pricing =
      previous && typeof previous === "object" && !Array.isArray(previous)
        ? previous
        : {};
    const previousPhotos = servicePhotoUrls(pricing.image_urls);
    const imageUrls = [...new Set(data.imageUrls)];
    const description = data.description.trim();
    const previousLength =
      typeof pricing.description === "string" ? pricing.description.length : 0;
    if (
      imageUrls.length > Math.max(maxServicePhotos, previousPhotos.length) ||
      description.length > Math.max(200, previousLength)
    ) {
      return {
        success: false,
        error: "Check the photo count and description length.",
      };
    }

    const storageBase = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(
      /\/$/,
      "",
    );
    const photoPrefix = `${storageBase}/storage/v1/object/public/provider-public/service-images/${providerId}/${providerServiceId}_`;
    if (
      imageUrls.some(
        (url) =>
          !previousPhotos.includes(url) &&
          (!url.startsWith(photoPrefix) ||
            !/^[a-z0-9-]+\.(?:jpeg|png|webp)$/i.test(
              url.slice(photoPrefix.length),
            )),
      )
    ) {
      return { success: false, error: "Use photos uploaded for this service." };
    }

    const customPricing = {
      ...pricing,
      amount: data.priceType === "quote" ? null : data.price,
      type: data.priceType,
      description: description || null,
      image_urls: imageUrls,
    };
    const conflict = {
      success: false,
      error:
        "This service changed while you were editing. Open the latest version before saving again.",
    };
    if (existing.updated_at !== data.updatedAt) {
      // A retry after a lost response can safely confirm the same saved values.
      if (
        pricing.type === customPricing.type &&
        pricing.amount === customPricing.amount &&
        pricing.description === customPricing.description &&
        previousPhotos.length === imageUrls.length &&
        previousPhotos.every((url, index) => url === imageUrls[index])
      ) {
        return { success: true, data: { updatedAt: existing.updated_at } };
      }
      return conflict;
    }

    const update = supabase
      .from("provider_services")
      .update({
        custom_pricing: customPricing,
        updated_at: new Date().toISOString(),
      })
      .eq("id", providerServiceId)
      .eq("provider_id", providerId);
    const { data: saved, error } = await (
      data.updatedAt === null
        ? update.is("updated_at", null)
        : update.eq("updated_at", data.updatedAt)
    )
      .select("updated_at")
      .maybeSingle();
    if (error) {
      console.error("[Service edit] Update failed:", error);
      return {
        success: false,
        error: "Couldn’t save your changes. Try again.",
      };
    }
    if (!saved) return conflict;

    revalidatePath("/dashboard/provider/services");
    revalidatePath(`/dashboard/provider/services/${providerServiceId}`);
    revalidatePath(`/dashboard/provider/services/${providerServiceId}/edit`);
    revalidatePath(`/services/provider/${providerId}`);
    revalidatePath(
      `/services/provider/${providerId}/service/${providerServiceId}`,
    );
    return { success: true, data: { updatedAt: saved.updated_at } };
  } catch (error) {
    console.error("[Service edit] Update failed:", error);
    return { success: false, error: "Couldn’t save your changes. Try again." };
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
  catalog_is_published: boolean;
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
        catalog:services!service_id (${catalogPublicationSelect}),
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
        catalog_is_published: isCatalogServicePublished(item.catalog),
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
  catalog_is_published: boolean;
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
          `id, service_id, custom_pricing, is_active,
          catalog:services!service_id (${catalogPublicationSelect}),
          service:services_with_categories!service_id(name, description, category_name, subcategory_name)`,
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
        catalog_is_published: isCatalogServicePublished(listing.catalog),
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
  updated_at: string | null;
  custom_pricing: Record<string, unknown> | null;
  service: {
    name: string;
    subcategory_name: string | null;
    category_name: string | null;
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
    const { data, error } = await supabase
      .from("provider_services")
      .select(
        "id, updated_at, custom_pricing, service:services_with_categories!service_id(name, category_name, subcategory_name)",
      )
      .eq("id", providerServiceId)
      .eq("provider_id", providerId)
      .maybeSingle();

    if (error || !data) return { service: null, error: "Service not found" };

    const service = Array.isArray(data.service)
      ? data.service[0]
      : data.service;
    const pricing = data.custom_pricing;
    return {
      service: {
        id: data.id,
        updated_at: data.updated_at,
        custom_pricing:
          pricing && typeof pricing === "object" && !Array.isArray(pricing)
            ? pricing
            : null,
        service: {
          name: service?.name || "Home service",
          subcategory_name: service?.subcategory_name ?? null,
          category_name: service?.category_name ?? null,
        },
      },
      error: null,
    };
  } catch (error) {
    console.error("[Service edit] Could not open the service:", error);
    return { service: null, error: "Couldn’t load service details" };
  }
}
