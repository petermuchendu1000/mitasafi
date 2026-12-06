"use server";

// =============================================================================
// MITASAFI: ADMIN VERIFICATION ACTIONS (M-D.4)
// =============================================================================
// Server actions for admin review of provider verification documents:
//   - getVerificationQueue: Paginated list of pending verifications
//   - getVerificationDetail: Full detail for a single provider's submission
//   - approveVerification: Approve documents and unlock booking acceptance
//   - rejectVerification: Reject with reasons & notify provider
//
// Authorization: Every action verifies admin role via requireAdmin().
// Mutations: Uses createAdminClient() (bypasses RLS).
// =============================================================================

import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createSignedUrl } from "@/lib/storage/signed-url";
import { revalidatePath } from "next/cache";
import {
  notifyProviderVerificationApproved,
  notifyProviderVerificationRejected,
} from "@/lib/notifications/triggers";

// =============================================================================
// TYPES
// =============================================================================

export interface AdminActionResult {
  success: boolean;
  error?: string;
}

export interface VerificationQueueItem {
  providerId: string;
  providerName: string;
  providerEmail: string;
  providerPhone: string | null;
  businessType: string | null;
  reviewStatus: string | null;
  profilePhotoUrl: string | null;
  documentCount: number;
  pendingCount: number;
  submittedAt: string;
  userId: string;
}

export interface VerificationQueueResult {
  data: VerificationQueueItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
}

export interface VerificationDocument {
  id: string;
  documentType: string;
  /**
   * Short-lived signed URL for the stored object, or null when it could not be
   * signed (missing object, storage error). The underlying column holds a
   * storage PATH, not a URL, because provider-documents is a private bucket.
   * Consumers must render a placeholder for null rather than an <img src="">.
   */
  documentUrl: string | null;
  status: string;
  rejectionReason: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  createdAt: string;
}

export interface VerificationDetail {
  providerId: string;
  providerName: string;
  providerEmail: string;
  providerPhone: string | null;
  businessType: string | null;
  reviewStatus: string | null;
  profilePhotoUrl: string | null;
  userId: string;
  createdAt: string;
  submittedAt: string | null;
  verificationLevel: string | null;
  documents: VerificationDocument[];
}

// =============================================================================
// HELPERS
// =============================================================================

/** Verify the current user has admin role. Returns user ID or error. */
// requireAdmin now lives in src/lib/identity/require-admin.ts. It was defined
// privately here AND privately in the sibling service with a byte-identical
// signature, plus a third time inline in src/app/admin/layout.tsx -- three
// copies of the only check between a signed-in user and the admin surface.

// =============================================================================
// GET VERIFICATION QUEUE
// =============================================================================

/**
 * Fetch pending verification submissions for admin queue.
 *
 * Shows submitted reviews in submission order.
 *
 * @param page 1-based page number
 * @param pageSize Items per page
 * @param filter 'pending' | 'rejected' | 'all' (default: 'pending')
 */
export async function getVerificationQueue(
  page = 1,
  pageSize = 20,
  filter: "pending" | "rejected" | "all" = "pending",
): Promise<VerificationQueueResult> {
  const emptyResult: VerificationQueueResult = {
    data: [],
    pagination: { page, pageSize, total: 0, totalPages: 0, hasMore: false },
  };

  try {
    const { error: authError } = await requireAdmin();
    if (authError) {
      console.error("[Admin] getVerificationQueue auth:", authError);
      return emptyResult;
    }

    const admin = createAdminClient();

    const reviewStatuses =
      filter === "all" ? ["pending", "rejected"] : [filter];
    const offset = (page - 1) * pageSize;
    const {
      data: reviews,
      count,
      error: provError,
    } = await admin
      .from("provider_verification_reviews")
      .select(
        `
        status,
        submitted_at,
        provider:service_providers!inner (
          id, user_id, business_name, business_type, phone, profile_photo_url,
          profile:profiles!service_providers_user_id_fkey (full_name, email, phone)
        )
      `,
        { count: "exact" },
      )
      .in("status", reviewStatuses)
      .order("submitted_at", { ascending: true })
      .order("provider_id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    const total = count ?? 0;
    const totalPages = Math.ceil(total / pageSize);

    if (provError) {
      console.error("[Admin] Queue fetch error:", provError);
      return emptyResult;
    }

    if (!reviews?.length) {
      return {
        ...emptyResult,
        pagination: { page, pageSize, total, totalPages, hasMore: false },
      };
    }

    // Fetch document counts for these providers
    const providerIds = reviews.map(({ provider }) => provider.id);
    const { data: docs, error: docsError } = await admin
      .from("provider_documents")
      .select("provider_id, status")
      .in("provider_id", providerIds)
      .neq("status", "draft");

    if (docsError) {
      console.error("[Admin] Docs count error:", docsError);
    }

    // Build count maps
    const docCounts = new Map<string, { total: number; pending: number }>();
    for (const doc of docs ?? []) {
      const entry = docCounts.get(doc.provider_id) ?? { total: 0, pending: 0 };
      entry.total++;
      if (doc.status === "pending") entry.pending++;
      docCounts.set(doc.provider_id, entry);
    }

    // Map to queue items
    const data: VerificationQueueItem[] = reviews.map(
      ({ provider: p, status, submitted_at }) => {
        const profile = p.profile;
        const counts = docCounts.get(p.id) ?? { total: 0, pending: 0 };

        return {
          providerId: p.id,
          providerName:
            (profile as { full_name?: string })?.full_name ||
            p.business_name ||
            "Unknown",
          providerEmail: (profile as { email?: string })?.email || "",
          providerPhone:
            p.phone || (profile as { phone?: string })?.phone || null,
          businessType: p.business_type,
          reviewStatus: status,
          profilePhotoUrl: p.profile_photo_url,
          documentCount: counts.total,
          pendingCount: counts.pending,
          submittedAt: submitted_at,
          userId: p.user_id,
        };
      },
    );

    return {
      data,
      pagination: {
        page,
        pageSize,
        total,
        totalPages,
        hasMore: page < totalPages,
      },
    };
  } catch (err) {
    console.error("[Admin] getVerificationQueue unexpected:", err);
    return emptyResult;
  }
}

// =============================================================================
// GET VERIFICATION DETAIL
// =============================================================================

/**
 * Fetch full detail for a single provider's verification submission.
 * Includes all documents with their statuses.
 *
 * @param providerId The service_providers.id to review
 */
export async function getVerificationDetail(
  providerId: string,
): Promise<{ data: VerificationDetail | null; error: string | null }> {
  try {
    const { error: authError } = await requireAdmin();
    if (authError) {
      return { data: null, error: authError };
    }

    const admin = createAdminClient();

    // Fetch provider with profile
    const { data: provider, error: provError } = await admin
      .from("service_providers")
      .select(
        `
        id,
        user_id,
        business_name,
        business_type,
        phone,
        profile_photo_url,
        provider_verification_reviews(status, submitted_at),
        created_at,
        profiles!service_providers_user_id_fkey (
          full_name,
          email,
          phone,
          verification_level
        )
      `,
      )
      .eq("id", providerId)
      .single();

    if (provError || !provider) {
      return { data: null, error: "Provider not found." };
    }

    // Fetch all documents for this provider
    const { data: docs, error: docsError } = await admin
      .from("provider_documents")
      .select("*")
      .eq("provider_id", providerId)
      .neq("status", "draft")
      .order("created_at", { ascending: true });

    if (docsError) {
      console.error("[Admin] Detail docs error:", docsError);
    }

    const profile = Array.isArray(provider.profiles)
      ? provider.profiles[0]
      : provider.profiles;

    const detail: VerificationDetail = {
      providerId: provider.id,
      providerName:
        (profile as { full_name?: string })?.full_name ||
        provider.business_name ||
        "Unknown",
      providerEmail: (profile as { email?: string })?.email || "",
      providerPhone:
        provider.phone || (profile as { phone?: string })?.phone || null,
      businessType: provider.business_type,
      reviewStatus: provider.provider_verification_reviews?.status ?? null,
      submittedAt: provider.provider_verification_reviews?.submitted_at ?? null,
      profilePhotoUrl: provider.profile_photo_url,
      userId: provider.user_id,
      createdAt: provider.created_at ?? new Date().toISOString(),
      verificationLevel:
        (profile as { verification_level?: string })?.verification_level ||
        null,
      documents: await Promise.all(
        (docs ?? []).map(async (d) => ({
          id: d.id,
          documentType: d.document_type,
          // document_url holds a storage PATH for the private KYC bucket.
          // Signed at read time; null renders as a placeholder.
          documentUrl: await createSignedUrl(
            "provider-documents",
            d.document_url,
          ),
          status: d.status,
          rejectionReason: d.rejection_reason,
          reviewedAt: d.reviewed_at,
          reviewedBy: d.reviewed_by,
          createdAt: d.created_at,
        })),
      ),
    };

    return { data: detail, error: null };
  } catch (err) {
    console.error("[Admin] getVerificationDetail unexpected:", err);
    return { data: null, error: "Failed to load verification detail." };
  }
}

/**
 * Decide the submission shown to the operator. The RPC atomically writes the
 * review, provider approval and document decisions.
 */
async function decideVerification(
  providerId: string,
  submittedAt: string,
  reasons?: Record<string, string>,
): Promise<AdminActionResult> {
  try {
    const { userId: reviewerId, error: authError } = await requireAdmin();
    if (authError || !reviewerId) {
      return { success: false, error: authError || "Authentication required." };
    }

    const admin = createAdminClient();
    const { data: provider, error: lookupError } = await admin
      .from("service_providers")
      .select(
        "user_id, business_name, provider_verification_reviews(booking_id, submitted_at)",
      )
      .eq("id", providerId)
      .maybeSingle();

    if (lookupError || !provider) {
      return { success: false, error: "Couldn’t load this provider." };
    }

    const { data: decided, error } = await admin.rpc(
      "review_provider_verification",
      {
        p_provider_id: providerId,
        p_reviewer_id: reviewerId,
        p_submitted_at: submittedAt,
        p_reasons: reasons,
      },
    );
    if (error) {
      console.error("[Admin] Verification decision error:", error);
      return {
        success: false,
        error:
          "Couldn’t save the verification decision. Check the submission and try again.",
      };
    }
    if (!decided) {
      return {
        success: false,
        error: "This review has changed. Refresh to see the latest submission.",
      };
    }

    const review = provider.provider_verification_reviews;
    let bookingId: string | undefined;
    if (review?.booking_id && review.submitted_at === submittedAt) {
      const { data: booking } = await admin
        .from("bookings")
        .select("id")
        .eq("id", review.booking_id)
        .eq("provider_id", providerId)
        .in("status", [
          "submitted",
          "provider_viewed",
          "quote_accepted",
          "quote_pending",
          "quote_sent",
          "quote_rejected",
        ])
        .maybeSingle();
      bookingId = booking?.id;
    }

    const recipient = {
      providerId,
      providerUserId: provider.user_id,
      providerName: provider.business_name || "Provider",
      bookingId,
    };
    try {
      if (reasons) {
        await notifyProviderVerificationRejected(recipient);
      } else {
        await notifyProviderVerificationApproved(recipient);
      }
    } catch (notificationError) {
      console.error(
        "[Admin] Verification notification failed:",
        notificationError,
      );
    }

    revalidatePath("/admin");
    revalidatePath("/admin/verifications");
    revalidatePath(`/admin/verifications/${providerId}`);
    revalidatePath("/dashboard/verify-provider");
    revalidatePath("/dashboard/provider/jobs");
    if (bookingId) revalidatePath(`/dashboard/provider/jobs/${bookingId}`);
    return { success: true };
  } catch (error) {
    console.error("[Admin] Verification decision failed:", error);
    return { success: false, error: "Couldn’t save the decision. Try again." };
  }
}

export async function approveVerification(
  providerId: string,
  submittedAt: string,
): Promise<AdminActionResult> {
  return decideVerification(providerId, submittedAt);
}

export async function rejectVerification(
  providerId: string,
  submittedAt: string,
  reasons: Record<string, string>,
): Promise<AdminActionResult> {
  if (!reasons || Object.keys(reasons).length === 0) {
    return { success: false, error: "Provide at least one reason." };
  }
  return decideVerification(providerId, submittedAt, reasons);
}
