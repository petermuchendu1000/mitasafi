"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";

const pageSize = 12;
const accountState = z.enum(["active", "suspended"]);
const statusFilter = z.enum(["all", "active", "suspended", "other"]);

export type AdminProvider = {
  id: string;
  name: string;
  location: string | null;
  status: string | null;
  statusVersion: string | null;
  available: boolean;
  completedJobs: number;
  reviewCount: number;
  rating: number | null;
  verified: boolean;
};

type ProviderPage = {
  items: AdminProvider[];
  total: number;
  page: number;
  totalPages: number;
  error?: true;
};

export async function getAdminProviders(input: {
  page: number;
  query: string;
  status: z.infer<typeof statusFilter>;
  providerId?: string;
}): Promise<ProviderPage> {
  const failed: ProviderPage = {
    items: [],
    total: 0,
    page: 1,
    totalPages: 0,
    error: true,
  };
  const criteria = z
    .object({
      page: z.number().int().min(1).max(1_000_000),
      query: z.string().trim().max(100),
      status: statusFilter,
      providerId: z.string().uuid().optional(),
    })
    .safeParse(input);
  if (!criteria.success) return failed;

  try {
    const { error: authError } = await requireAdmin();
    if (authError) return failed;

    const { page, query, status, providerId } = criteria.data;
    const admin = createAdminClient();
    const start = (page - 1) * pageSize;
    const selection = admin
      .from("service_providers")
      .select(
        "id, business_name, primary_location, account_status, account_status_changed_at, is_active, total_jobs_completed, total_reviews, average_rating, is_verified",
        { count: "exact" },
      );

    if (providerId) selection.eq("id", providerId);

    if (query) {
      const literal = query
        .replaceAll("\\", "\\\\")
        .replaceAll("%", "\\%")
        .replaceAll("_", "\\_");
      const filter = `"%${literal.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}%"`;
      selection.or(
        `business_name.ilike.${filter},primary_location.ilike.${filter}`,
      );
    }
    if (status === "active" || status === "suspended") {
      selection.eq("account_status", status);
    } else if (status === "other") {
      selection.or(
        "account_status.is.null,account_status.not.in.(active,suspended)",
      );
    }

    const { data, count, error } = await selection
      .order("business_name")
      .order("id")
      .range(start, start + pageSize - 1);
    if (error) {
      if (error.code !== "PGRST103" || page === 1) {
        console.error("[Admin providers] Couldn’t load providers:", error.code);
        return { ...failed, page };
      }
      const first = await getAdminProviders({ ...criteria.data, page: 1 });
      return first.error ? { ...failed, page } : { ...first, page, items: [] };
    }

    const total = count ?? 0;
    return {
      items: (data ?? []).map((provider) => ({
        id: provider.id,
        name: provider.business_name.trim() || "Unnamed provider",
        location: provider.primary_location?.trim() || null,
        status: provider.account_status,
        statusVersion: provider.account_status_changed_at,
        available: provider.is_active === true,
        completedJobs: provider.total_jobs_completed ?? 0,
        reviewCount: provider.total_reviews ?? 0,
        rating: provider.average_rating,
        verified: provider.is_verified === true,
      })),
      total,
      page,
      totalPages: Math.ceil(total / pageSize),
    };
  } catch {
    return { ...failed, page: criteria.data.page };
  }
}

export type AdminProviderDecision = {
  id: string;
  status: z.infer<typeof accountState>;
  reason: string | null;
  at: string | null;
};

export async function getAdminProviderHistory(
  providerId: string,
  page = 1,
): Promise<{
  items: AdminProviderDecision[];
  hasMore: boolean;
  error?: true;
}> {
  const failed: {
    items: AdminProviderDecision[];
    hasMore: boolean;
    error: true;
  } = {
    items: [],
    hasMore: false,
    error: true,
  };
  if (
    !z.string().uuid().safeParse(providerId).success ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 1_000_000
  ) {
    return failed;
  }

  try {
    const { userId, error: authError } = await requireAdmin();
    if (!userId || authError) return failed;
    const size = 8;
    const start = (page - 1) * size;
    const { data, error } = await createAdminClient()
      .from("audit_log")
      .select("id, action, created_at, details")
      .eq("entity_type", "provider")
      .eq("entity_id", providerId)
      .in("action", [
        "provider_account_suspended",
        "provider_account_reactivated",
      ])
      .order("created_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .range(start, start + size);

    if (error) {
      return error.code === "PGRST103" ? { items: [], hasMore: false } : failed;
    }

    const rows = data ?? [];
    const items: AdminProviderDecision[] = rows.slice(0, size).map((row) => {
      const details = z.object({ reason: z.string() }).safeParse(row.details);
      return {
        id: row.id,
        status:
          row.action === "provider_account_suspended" ? "suspended" : "active",
        reason: details.success ? details.data.reason : null,
        at: row.created_at,
      };
    });
    return { items, hasMore: rows.length > size };
  } catch {
    return failed;
  }
}

export async function setAdminProviderStatus(
  id: string,
  target: z.infer<typeof accountState>,
  reason: string,
  expected: z.infer<typeof accountState>,
  statusVersion: string | null = null,
): Promise<{ success: boolean; error?: string; stale?: true }> {
  const input = z
    .object({
      id: z.string().uuid(),
      target: accountState,
      reason: z.string().trim().min(1).max(500),
      expected: accountState,
      statusVersion: z.string().datetime({ offset: true }).nullable(),
    })
    .safeParse({ id, target, reason, expected, statusVersion });
  if (!input.success)
    return { success: false, error: "Enter a reason of up to 500 characters." };
  const change = input.data;
  if (change.target === change.expected) {
    return { success: false, error: "Choose a different account status." };
  }

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId) {
      return { success: false, error: "Admin access required." };
    }

    const { data, error } = await createAdminClient().rpc(
      "set_service_provider_account_status",
      {
        p_provider_id: change.id,
        p_admin_id: userId,
        p_target_status: change.target,
        p_reason: change.reason,
        p_expected_status: change.expected,
        p_expected_status_changed_at: change.statusVersion ?? undefined,
      },
    );
    if (error) {
      if (error.message === "Admin access required.") {
        return { success: false, error: error.message };
      }
      console.error("[Admin providers] Account decision failed:", error.code);
      return {
        success: false,
        error: "Couldn’t update the account. Try again.",
      };
    }
    if (!data) {
      return {
        success: false,
        stale: true,
        error: "The account status changed. Refresh to see the latest status.",
      };
    }

    revalidatePath("/admin/providers");
    revalidatePath("/services");
    revalidatePath("/services/browse");
    revalidatePath(`/services/provider/${change.id}`);
    revalidatePath("/services/provider/[id]/request", "page");
    revalidatePath("/services/provider/[id]/service/[serviceId]", "page");
    revalidatePath("/dashboard/provider");
    revalidatePath("/dashboard/bookings");
    revalidatePath("/dashboard/bookings/[id]", "page");
    revalidatePath("/dashboard/bookings/[id]/quote", "page");
    revalidatePath("/dashboard/saved-providers");
    revalidatePath("/dashboard/notifications");
    return { success: true };
  } catch {
    return { success: false, error: "Couldn’t update the account. Try again." };
  }
}
