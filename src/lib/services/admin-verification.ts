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
import { providerDocumentPath } from "@/lib/storage/provider-verification";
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

export type VerificationQueueFilter = "pending" | "rejected" | "all";

export interface VerificationQueueItem {
  providerId: string;
  providerName: string;
  businessType: string | null;
  reviewStatus: string;
  pendingCount: number | null;
  submittedAt: string;
}

export interface VerificationQueueResult {
  data: VerificationQueueItem[];
  error?: true;
  pagination: { total: number; totalPages: number };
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
  submittedAt: string | null;
  reviewUpdatedAt: string | null;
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

/** Return the admin queue in a stable order across pages. */
export async function getVerificationQueue(
  page = 1,
  pageSize = 20,
  filter: VerificationQueueFilter = "pending",
): Promise<VerificationQueueResult> {
  const failed: VerificationQueueResult = {
    data: [],
    error: true,
    pagination: { total: 0, totalPages: 0 },
  };

  try {
    const { error: authError } = await requireAdmin();
    if (authError) {
      console.error("[Admin] getVerificationQueue auth:", authError);
      return failed;
    }

    const admin = createAdminClient();
    const reviewStatuses =
      filter === "all" ? ["pending", "rejected", "approved"] : [filter];
    const offset = (page - 1) * pageSize;
    const {
      data: reviews,
      count,
      error,
    } = await admin
      .from("provider_verification_reviews")
      .select(
        `
        status,
        submitted_at,
        provider:service_providers!inner (
          id, business_name, business_type,
          profile:profiles!service_providers_user_id_fkey (full_name)
        )
        `,
        { count: "exact" },
      )
      .in("status", reviewStatuses)
      .order("submitted_at", { ascending: filter === "pending" })
      .order("provider_id", { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) {
      // PostgREST omits the count in client results when the requested page
      // has disappeared. Fetch the new count before correcting the URL.
      if (page > 1 && error.code === "PGRST103") {
        const { count: remaining, error: countError } = await admin
          .from("provider_verification_reviews")
          .select("provider_id", { count: "exact", head: true })
          .in("status", reviewStatuses);
        if (!countError && remaining !== null) {
          return {
            data: [],
            pagination: {
              total: remaining,
              totalPages: Math.ceil(remaining / pageSize),
            },
          };
        }
      }
      console.error("[Admin] Queue fetch error:", error);
      return failed;
    }

    if (count === null) return failed;

    const total = count;
    const pagination = { total, totalPages: Math.ceil(total / pageSize) };
    if (!reviews?.length) return { data: [], pagination };

    const pendingIds = reviews
      .filter(({ status }) => status === "pending")
      .map(({ provider }) => provider.id);
    const docCounts = new Map<string, number>();
    let countsAvailable = true;

    if (pendingIds.length > 0) {
      const { data: docs, error: countError } = await admin
        .from("provider_documents")
        .select("provider_id")
        .in("provider_id", pendingIds)
        .eq("status", "pending");

      if (countError) {
        console.error("[Admin] Queue document count error:", countError);
        countsAvailable = false;
      }
      for (const { provider_id } of docs ?? []) {
        docCounts.set(provider_id, (docCounts.get(provider_id) ?? 0) + 1);
      }
    }

    return {
      data: reviews.map(({ provider, status, submitted_at }) => ({
        providerId: provider.id,
        providerName:
          provider.business_name?.trim() ||
          provider.profile?.full_name?.trim() ||
          "Unnamed provider",
        businessType: provider.business_type,
        reviewStatus: status,
        pendingCount:
          status === "pending" && countsAvailable
            ? (docCounts.get(provider.id) ?? 0)
            : null,
        submittedAt: submitted_at,
      })),
      pagination,
    };
  } catch (error) {
    console.error("[Admin] Queue read failed:", error);
    return failed;
  }
}

function signProviderDocument(pathOrUrl: string, userId: string) {
  const path = providerDocumentPath(
    pathOrUrl,
    userId,
    process.env.NEXT_PUBLIC_SUPABASE_URL,
  );
  return createSignedUrl("provider-documents", path);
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
): Promise<
  | { data: VerificationDetail; error: null }
  | { data: null; error: "not-found" | "load-failed" }
> {
  try {
    const { error: authError } = await requireAdmin();
    if (authError) {
      return { data: null, error: "not-found" };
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
        provider_verification_reviews(status, submitted_at, updated_at),
        profiles!service_providers_user_id_fkey (full_name, email, phone)
      `,
      )
      .eq("id", providerId)
      .maybeSingle();

    if (provError) {
      if (provError.code === "22P02") return { data: null, error: "not-found" };
      console.error("[Admin] Detail provider error:", provError);
      return { data: null, error: "load-failed" };
    }
    if (!provider) return { data: null, error: "not-found" };

    // Fetch all documents for this provider
    const { data: docs, error: docsError } = await admin
      .from("provider_documents")
      .select(
        "id, document_type, document_url, status, rejection_reason, reviewed_at, reviewed_by, created_at",
      )
      .eq("provider_id", providerId)
      .neq("status", "draft")
      .order("created_at", { ascending: true });

    if (docsError) {
      console.error("[Admin] Detail docs error:", docsError);
      return { data: null, error: "load-failed" };
    }

    const profile = Array.isArray(provider.profiles)
      ? provider.profiles[0]
      : provider.profiles;

    const detail: VerificationDetail = {
      providerId: provider.id,
      providerName:
        provider.business_name?.trim() ||
        profile?.full_name?.trim() ||
        "Unnamed provider",
      providerEmail: (profile as { email?: string })?.email || "",
      providerPhone:
        provider.phone || (profile as { phone?: string })?.phone || null,
      businessType: provider.business_type,
      reviewStatus: provider.provider_verification_reviews?.status ?? null,
      submittedAt: provider.provider_verification_reviews?.submitted_at ?? null,
      reviewUpdatedAt:
        provider.provider_verification_reviews?.updated_at ?? null,
      documents: await Promise.all(
        (docs ?? []).map(async (d) => ({
          id: d.id,
          documentType: d.document_type,
          // document_url holds a storage PATH for the private KYC bucket.
          // Signed at read time; null renders as a placeholder.
          documentUrl: await signProviderDocument(
            d.document_url,
            provider.user_id,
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
    return { data: null, error: "load-failed" };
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
        "user_id, business_name, provider_verification_reviews(booking_id, submitted_at, status)",
      )
      .eq("id", providerId)
      .maybeSingle();

    if (lookupError || !provider) {
      return { success: false, error: "Couldn’t load this provider." };
    }

    const review = provider.provider_verification_reviews;
    if (review?.status !== "pending" || review.submitted_at !== submittedAt) {
      return {
        success: false,
        error: "This review has changed. Refresh to see the latest submission.",
      };
    }

    if (!reasons) {
      const { data: files, error: filesError } = await admin
        .from("provider_documents")
        .select("document_url")
        .eq("provider_id", providerId)
        .eq("status", "pending");

      if (filesError || !files?.length) {
        return {
          success: false,
          error:
            "Couldn’t load the submitted documents. Reload the review and try again.",
        };
      }

      const previews = await Promise.all(
        files.map(({ document_url }) =>
          signProviderDocument(document_url, provider.user_id),
        ),
      );
      if (previews.some((preview) => !preview)) {
        return {
          success: false,
          error:
            "A submitted document is unavailable. Reload the documents or request a correction.",
        };
      }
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

    let bookingId: string | undefined;
    if (review.booking_id) {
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
