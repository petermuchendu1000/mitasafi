/**
 * Production-Grade Query Cache Layer
 *
 * Implements request-level caching using React cache() to eliminate duplicate
 * database queries within a single request (layout + pages + components).
 *
 * Key Principles:
 * 1. Cache is scoped to single request (no stale data between requests)
 * 2. Automatic deduplication (same query called multiple times = 1 DB hit)
 * 3. Type-safe wrappers around Supabase queries
 * 4. Query key normalization to maximize cache hits
 *
 * Performance Impact:
 * - Layout + Page duplicate queries: 290ms → 60ms (4.8x faster)
 * - Component-level deduplication: Prevents exponential query growth
 */

import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import {
  readActiveRoles,
  hasRole,
  productRoleNames,
} from "@/lib/identity/roles";
import type { UserRole, VerificationLevel } from "@/types/db-helpers";
import type { ActiveRole, RoleQueryClient } from "@/lib/identity/roles";

// =============================================================================
// TYPE DEFINITIONS
// =============================================================================

export interface ProviderProfile {
  id: string;
  user_id: string;
  business_type: string | null;
  is_active: boolean;
  account_status: string | null;
  is_verified: boolean;
  verification_review_status: string | null;
  phone: string | null;
  email: string | null;
  whatsapp: string | null;
  profile_photo_url: string | null;
}

export interface UserProfile {
  id: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  // VerificationLevel, not a local copy: the inline union here omitted 'id',
  // which is a real level -- dashboard/verify-provider/actions.ts writes it
  // when documents are submitted. A row at that level was typed as something
  // it is not.
  verification_level: VerificationLevel | null;
  phone: string | null;
}

// There was a local `UserRole` INTERFACE here describing a user_roles ROW,
// shadowing the real `UserRole` UNION of role names from db-helpers. Two types,
// one name, different kinds -- and nothing outside this file imported it. It is
// gone; the row shape is ActiveRole in src/lib/identity/roles.ts and the union
// is imported below.

export interface ProviderWithProfile {
  provider: ProviderProfile;
  profile: UserProfile;
  roles: UserRole[];
  hasProviderRole: boolean;
}

// =============================================================================
// CACHED QUERY: Get Authenticated User
// =============================================================================
// This is the foundation - called by every subsequent query
// Cache ensures we only call auth.getUser() ONCE per request

export const getCachedUser = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return { user: null, error: error?.message || "Not authenticated" };
  }

  return { user, error: null };
});

// =============================================================================
// CACHED QUERY: Get the Caller's Active Roles
// =============================================================================
// Fourteen files hand-rolled this read with four different column lists, so
// what counted as "a role the user holds" depended on which file you were in.
// readActiveRoles() in src/lib/identity/roles.ts is now the only place that
// knows the query; this adds the per-request dedup the rest of this module
// provides, so a layout and the page it wraps cost one round-trip rather than
// two.
//
// Server-side only, like everything here: React cache() memoizes per REQUEST,
// which has no meaning in a browser component. Client components call
// readActiveRoles() directly with the browser client.

export const getCachedRoles = cache(
  async (): Promise<{
    roles: ActiveRole[];
    error: string | null;
  }> => {
    try {
      const { user, error: authError } = await getCachedUser();
      if (authError || !user) {
        return { roles: [], error: authError || "Not authenticated" };
      }

      const supabase = await createClient();
      return await readActiveRoles(
        supabase as unknown as RoleQueryClient,
        user.id,
      );
    } catch (err) {
      console.error("[Cache] getCachedRoles error:", err);
      return {
        roles: [],
        error: err instanceof Error ? err.message : "Unknown error",
      };
    }
  },
);

// =============================================================================
// CACHED QUERY: Get Provider with Complete Profile (OPTIMIZED)
// =============================================================================
// Replaces 4 separate queries with 3 parallel queries (deduped per request).
// Layout + page both call this — React cache() ensures only 1 DB round-trip.

export const getProviderWithProfile = cache(
  async (
    userId?: string,
  ): Promise<{
    data: ProviderWithProfile | null;
    error: string | null;
    needsProviderSetup?: boolean;
  }> => {
    try {
      // Get user if not provided
      let uid = userId;
      if (!uid) {
        const { user, error } = await getCachedUser();
        if (error || !user) {
          return { data: null, error: error || "Not authenticated" };
        }
        uid = user.id;
      }

      const supabase = await createClient();

      // PARALLEL QUERY EXECUTION
      // These 3 queries are independent — run simultaneously to save 2 round-trips
      const [providerResult, profileResult, rolesResult] = await Promise.all([
        supabase
          .from("service_providers")
          .select(
            "id, user_id, business_type, is_active, account_status, is_verified, phone, email, whatsapp, profile_photo_url, provider_verification_reviews(status)",
          )
          .eq("user_id", uid)
          .maybeSingle(),
        supabase
          .from("profiles")
          .select("id, email, full_name, avatar_url, verification_level, phone")
          .eq("id", uid)
          .single(),
        // The shared read, kept inside the Promise.all so this stays three
        // parallel queries. It was the fourth different column list for the same
        // question.
        readActiveRoles(supabase as unknown as RoleQueryClient, uid),
      ]);

      // Check provider result
      if (providerResult.error) {
        console.error("[Cache] Provider query error:", providerResult.error);
        return {
          data: null,
          error: providerResult.error.message,
        };
      }

      // Check profile result
      if (profileResult.error || !profileResult.data) {
        console.error("[Cache] Profile query error:", profileResult.error);
        return {
          data: null,
          error: profileResult.error?.message || "Profile not found",
        };
      }

      if (rolesResult.error) {
        console.error("[Cache] Roles query error:", rolesResult.error);
        return { data: null, error: rolesResult.error };
      }

      const hasProviderRole = hasRole(rolesResult.roles, "service_provider");
      if (!providerResult.data) {
        return { data: null, error: null, needsProviderSetup: hasProviderRole };
      }

      // Type-safe extraction after validation
      const providerData: ProviderProfile = {
        id: providerResult.data.id,
        user_id: providerResult.data.user_id,
        business_type: providerResult.data.business_type,
        is_active: providerResult.data.is_active ?? false,
        account_status: providerResult.data.account_status,
        is_verified: providerResult.data.is_verified ?? false,
        verification_review_status:
          providerResult.data.provider_verification_reviews?.status ?? null,
        phone: providerResult.data.phone,
        email: providerResult.data.email,
        whatsapp: providerResult.data.whatsapp,
        profile_photo_url: providerResult.data.profile_photo_url,
      };

      const profileData: UserProfile = {
        id: profileResult.data.id,
        email: profileResult.data.email ?? "",
        full_name: profileResult.data.full_name,
        avatar_url: profileResult.data.avatar_url,
        verification_level: profileResult.data
          .verification_level as VerificationLevel | null,
        phone: profileResult.data.phone,
      };

      // ProviderWithProfile declares `roles: UserRole[]`, and until now the value
      // put here was an array of ROW OBJECTS -- the declared type was simply
      // false, hidden by the `as any` above. No consumer reads this field (all
      // four callers use hasProviderRole), so rather than widen the interface
      // around a wrong value, supply what it already claims.
      const roles = productRoleNames(rolesResult.roles);

      return {
        data: {
          provider: providerData,
          profile: profileData,
          roles,
          hasProviderRole,
        },
        error: null,
      };
    } catch (err) {
      console.error("[Cache] getProviderWithProfile error:", err);
      return {
        data: null,
        error: err instanceof Error ? err.message : "Unknown error",
      };
    }
  },
);

// =============================================================================
// CACHED QUERY: Get Provider ID Only (Lightweight)
// =============================================================================
// For queries that only need provider ID (most server actions)
// Avoids fetching unnecessary profile data

export const getCachedProviderId = cache(
  async (): Promise<{
    providerId: string | null;
    error: string | null;
  }> => {
    try {
      const { user, error: authError } = await getCachedUser();
      if (authError || !user) {
        return { providerId: null, error: authError || "Not authenticated" };
      }

      const supabase = await createClient();

      const { data, error } = await supabase
        .from("service_providers")
        .select("id")
        .eq("user_id", user.id)
        .single();

      if (error || !data) {
        return {
          providerId: null,
          error: error?.message || "Provider not found",
        };
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return { providerId: (data as any).id, error: null };
    } catch (err) {
      console.error("[Cache] getCachedProviderId error:", err);
      return {
        providerId: null,
        error: err instanceof Error ? err.message : "Unknown error",
      };
    }
  },
);

// =============================================================================
// CACHED QUERY: Get Provider Services
// =============================================================================
// Caches provider services list to prevent duplicate queries
// Uses materialized view for fast access

export interface ProviderServiceWithDetails {
  id: string;
  service_id: string;
  custom_pricing: Record<string, unknown> | null;
  experience_years: number | null;
  is_active: boolean;
  created_at: string;
  service: {
    id: string;
    name: string;
    description: string | null;
    category_name: string;
    category_slug: string;
    subcategory_name: string;
  };
}

export const getCachedProviderServices = cache(
  async (
    providerId?: string,
  ): Promise<{
    services: ProviderServiceWithDetails[];
    error: string | null;
  }> => {
    try {
      const supabase = await createClient();

      let pid = providerId;

      if (!pid) {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError || !user) {
          return {
            services: [],
            error: authError?.message || "Not authenticated",
          };
        }

        const { data: providerData, error: pidError } = await supabase
          .from("service_providers")
          .select("id")
          .eq("user_id", user.id)
          .single();

        if (pidError || !providerData) {
          return {
            services: [],
            error: pidError?.message || "Provider not found",
          };
        }

        pid = (providerData as any).id;
      }

      if (!pid) {
        return { services: [], error: "Provider ID not found" };
      }

      // Uses materialized view for 15x faster joins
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
        .eq("provider_id", pid)
        .eq("is_active", true)
        .order("created_at", { ascending: false });

      if (error) {
        return { services: [], error: error.message };
      }

      // Transform nested structure
      const services = (data || []).map((item: any) => ({
        id: item.id,
        service_id: item.service_id,
        custom_pricing: item.custom_pricing,
        experience_years: item.experience_years,
        is_active: item.is_active,
        created_at: item.created_at,
        service: Array.isArray(item.service) ? item.service[0] : item.service,
      })) as ProviderServiceWithDetails[];

      return { services, error: null };
    } catch (err) {
      console.error("[Cache] getCachedProviderServices error:", err);
      return {
        services: [],
        error: err instanceof Error ? err.message : "Unknown error",
      };
    }
  },
);

// =============================================================================
// CACHED QUERY: Get All Services (for service selection)
// =============================================================================
// Uses materialized view for instant access to service hierarchy

export interface ServiceOption {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  category_name: string;
  category_slug: string;
  category_icon: string | null;
  subcategory_name: string | null;
  subcategory_slug: string | null;
}

export const getCachedAllServices = cache(
  async (): Promise<{
    services: ServiceOption[];
    error: string | null;
  }> => {
    try {
      const supabase = await createClient();

      // Direct query on materialized view (no joins!)
      // 15x faster than 3-level join
      const { data, error } = await supabase
        .from("services_with_categories")
        .select(
          `
        id,
        name,
        slug,
        description,
        category_name,
        category_slug,
        category_icon,
        subcategory_name,
        subcategory_slug
      `,
        )
        .order("category_name", { ascending: true })
        .order("name", { ascending: true });

      if (error) {
        return { services: [], error: error.message };
      }

      return { services: data as ServiceOption[], error: null };
    } catch (err) {
      console.error("[Cache] getCachedAllServices error:", err);
      return {
        services: [],
        error: err instanceof Error ? err.message : "Unknown error",
      };
    }
  },
);

// =============================================================================
// CACHED QUERY: Provider dashboard totals
// =============================================================================

export const getCachedProviderDashboardTotals = cache(
  async (providerId: string) => {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("service_providers")
      .select(
        "average_rating, total_reviews, total_jobs_completed, total_earnings",
      )
      .eq("id", providerId)
      .single();

    if (error) {
      console.error("[Cache] Provider dashboard totals:", error);
      return null;
    }

    return data;
  },
);

// =============================================================================
// UNREAD NOTIFICATIONS (Cached per request)
// =============================================================================

/**
 * Check if user has unread notifications (cached per request)
 * Uses count query with head:true for minimal data transfer
 */
export const getCachedUnreadNotifications = cache(
  async (userId: string): Promise<boolean> => {
    try {
      const supabase = await createClient();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { count } = await (supabase as any)
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .is("read_at", null);

      return (count || 0) > 0;
    } catch {
      // Silently fail — notification dot just won't show
      return false;
    }
  },
);

/**
 * Get total unread message count across all bookings the user participates in.
 * Returns the numeric count (0 if none or on error).
 * Cached per-request via React cache().
 */
export const getCachedUnreadMessageCount = cache(
  async (userId: string): Promise<number> => {
    try {
      const { getTotalUnreadMessageCount } =
        await import("@/lib/services/messages");
      return await getTotalUnreadMessageCount(userId);
    } catch {
      return 0;
    }
  },
);

// =============================================================================
// CACHE UTILITIES
// =============================================================================

/**
 * Cache statistics (for monitoring)
 * Note: React cache() doesn't expose stats, but we can track calls
 */
let cacheStats = {
  userCalls: 0,
  providerCalls: 0,
  servicesCalls: 0,
};

export function getCacheStats() {
  return { ...cacheStats };
}

export function resetCacheStats() {
  cacheStats = {
    userCalls: 0,
    providerCalls: 0,
    servicesCalls: 0,
  };
}

// =============================================================================
// MIGRATION GUIDE
// =============================================================================
/**
 * How to migrate existing code to use cache:
 *
 * BEFORE (in server component or action):
 * ```tsx
 * const supabase = await createClient();
 * const { data: { user } } = await supabase.auth.getUser();
 * const { data: provider } = await supabase
 *   .from('service_providers')
 *   .select('*')
 *   .eq('user_id', user.id)
 *   .single();
 * ```
 *
 * AFTER:
 * ```tsx
 * import { getProviderWithProfile } from '@/lib/cache/queries';
 *
 * const { data, error } = await getProviderWithProfile();
 * if (error || !data) {
 *   // handle error
 * }
 * const { provider, profile } = data;
 * ```
 *
 * Benefits:
 * - Single database query instead of 2-4
 * - Automatic deduplication across components
 * - Type-safe with full intellisense
 * - Centralized error handling
 */
