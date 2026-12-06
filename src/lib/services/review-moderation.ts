"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { archivePublicReviewPhotos } from "@/lib/storage/review-photo-storage";
import {
  getReviewPhotoLinks,
  getReviewPhotoReferences,
  reviewEvidenceSchema,
} from "@/lib/storage/review-photos";
import { createAdminClient } from "@/lib/supabase/admin";

const outcomes = z.enum(["kept", "hidden", "warned", "restored"]);
const statuses = z.enum(["pending", ...outcomes.options]);
const warningTargets = z.enum(["reviewer", "provider"]);
const filterSchema = z.enum(["pending", "reviewed"]);
const pageSize = 12;

export type ReviewModerationItem = {
  id: string;
  reviewId: string;
  reason: string;
  status: z.infer<typeof statuses>;
  reportedAt: string;
  updatedAt: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  warningTarget: z.infer<typeof warningTargets> | null;
  restoredAt: string | null;
  restoreReason: string | null;
  additionalReports: { reason: string; reportedAt: string }[];
  photos: string[];
  providerName: string;
  rating: number;
  title: string | null;
  text: string | null;
  providerReply: string | null;
};

type ModerationPage = {
  items: ReviewModerationItem[];
  page: number;
  total: number;
  totalPages: number;
  error?: true;
};

export async function getReviewModerationQueue(
  requestedPage: number,
  requestedFilter: z.infer<typeof filterSchema>,
): Promise<ModerationPage> {
  const failed: ModerationPage = {
    items: [],
    page: 1,
    total: 0,
    totalPages: 0,
    error: true,
  };
  const input = z
    .object({
      page: z.number().int().min(1).max(10_000_000),
      filter: filterSchema,
    })
    .safeParse({ page: requestedPage, filter: requestedFilter });
  if (!input.success) return failed;

  try {
    const { error: authError } = await requireAdmin();
    if (authError) return failed;

    const admin = createAdminClient();
    const { page, filter } = input.data;
    const pending = filter === "pending";
    const visibleStatuses = pending ? ["pending"] : outcomes.options;
    const offset = (page - 1) * pageSize;
    let query = admin.from("review_reports").select(
      `id, review_id, reason, status, reported_at, decided_at, decision_reason,
      warning_target, restored_at, restore_reason, reviewed_evidence,
      review_report_submissions(reason, reported_at),
      review:reviews!inner (rating, title, review_text, review_photos, provider_response,
        reviewer_id, updated_at, provider:service_providers!inner(business_name))`,
      { count: "exact" },
    );
    query = pending
      ? query.eq("status", "pending")
      : query.in("status", visibleStatuses);
    const { data, count, error } = await query
      .order(pending ? "reported_at" : "decided_at", { ascending: pending })
      .order("id", { ascending: true })
      .order("reported_at", { referencedTable: "review_report_submissions" })
      .order("id", { referencedTable: "review_report_submissions" })
      .range(offset, offset + pageSize - 1);

    if (error) {
      if (page > 1 && error.code === "PGRST103") {
        const result = await admin
          .from("review_reports")
          .select("id", { count: "exact", head: true })
          .in("status", visibleStatuses);
        if (!result.error && result.count !== null) {
          return {
            items: [],
            page,
            total: result.count,
            totalPages: Math.ceil(result.count / pageSize),
          };
        }
      }
      console.error("[Admin reviews] Queue query failed:", error.code);
      return { ...failed, page };
    }

    const items: ReviewModerationItem[] = [];
    for (const row of data ?? []) {
      const status = statuses.safeParse(row.status);
      if (!status.success) continue;
      const snapshot = reviewEvidenceSchema.safeParse(row.reviewed_evidence);
      const evidence = snapshot.success ? snapshot.data : row.review;
      const warningTarget = warningTargets.safeParse(row.warning_target);
      items.push({
        id: row.id,
        reviewId: row.review_id,
        reason: row.reason,
        status: status.data,
        reportedAt: row.reported_at,
        updatedAt: row.review.updated_at,
        decidedAt: row.decided_at,
        decisionReason: row.decision_reason,
        warningTarget: warningTarget.success ? warningTarget.data : null,
        restoredAt: row.restored_at,
        restoreReason: row.restore_reason,
        additionalReports: row.review_report_submissions.map((submission) => ({
          reason: submission.reason,
          reportedAt: submission.reported_at,
        })),
        photos: getReviewPhotoLinks(
          row.review_id,
          evidence.review_photos,
          row.review.reviewer_id,
          row.id,
        ),
        providerName:
          row.review.provider.business_name?.trim() || "Unnamed provider",
        rating: Number(evidence.rating),
        title: evidence.title,
        text: evidence.review_text,
        providerReply: evidence.provider_response,
      });
    }
    const total = count ?? 0;
    return { items, page, total, totalPages: Math.ceil(total / pageSize) };
  } catch {
    return { ...failed, page: input.data.page };
  }
}

export async function getPendingReviewReportCount(): Promise<number | null> {
  try {
    const { error: authError } = await requireAdmin();
    if (authError) return null;

    const { count, error } = await createAdminClient()
      .from("review_reports")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending");
    return error ? null : count;
  } catch {
    return null;
  }
}

export async function decideReviewModeration(
  id: string,
  outcome: z.infer<typeof outcomes>,
  reason?: string,
  warningTarget?: z.infer<typeof warningTargets>,
  expectedUpdatedAt?: string | null,
): Promise<{ success: boolean; error?: string; stale?: true }> {
  const input = z
    .object({
      id: z.string().uuid(),
      outcome: outcomes,
      reason: z.string().trim().max(500).optional(),
      warningTarget: warningTargets.optional(),
      expectedUpdatedAt: z.string().datetime({ offset: true }).nullish(),
    })
    .safeParse({ id, outcome, reason, warningTarget, expectedUpdatedAt });
  if (!input.success)
    return { success: false, error: "Check the decision and try again." };

  const decision = input.data;
  const reasonErrors = {
    hidden: "Enter a reason for hiding this review.",
    warned: "Enter the warning message.",
    restored: "Enter a reason for restoring this review.",
    kept: null,
  };
  const reasonError = reasonErrors[decision.outcome];
  if (reasonError && !decision.reason)
    return { success: false, error: reasonError };
  if (decision.outcome === "warned" && !decision.warningTarget)
    return { success: false, error: "Choose who receives the warning." };

  const stale = {
    success: false,
    stale: true,
    error: "This report has changed. Refresh to see the current decision.",
  } as const;

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId)
      return { success: false, error: "Admin access required." };

    const admin = createAdminClient();
    const { data: report, error: lookupError } = await admin
      .from("review_reports")
      .select(
        "status, review:reviews!inner(provider_id, booking_id, review_photos, reviewer_id, updated_at)",
      )
      .eq("id", decision.id)
      .maybeSingle();
    if (lookupError)
      return { success: false, error: "Couldn’t load this report. Try again." };
    const expectedStatus =
      decision.outcome === "restored" ? "hidden" : "pending";
    if (!report || report.status !== expectedStatus) return stale;
    const expectedUpdatedAt =
      decision.expectedUpdatedAt || report.review.updated_at;
    if (
      decision.expectedUpdatedAt &&
      Date.parse(decision.expectedUpdatedAt) !==
        Date.parse(report.review.updated_at ?? "")
    )
      return stale;

    if (decision.outcome === "hidden") {
      try {
        await archivePublicReviewPhotos(
          getReviewPhotoReferences(
            report.review.review_photos,
            report.review.reviewer_id,
          ),
        );
      } catch {
        return {
          success: false,
          error: "Couldn’t secure the review photos. Try again.",
        };
      }
    }

    const { data: decided, error } = await admin.rpc(
      "decide_service_review_report",
      {
        p_report_id: decision.id,
        p_admin_id: userId,
        p_action: decision.outcome,
        p_reason: decision.reason || undefined,
        p_warning_target:
          decision.outcome === "warned" ? decision.warningTarget : undefined,
        p_expected_review_updated_at: expectedUpdatedAt || undefined,
      },
    );
    if (error) {
      if (error.message === "Admin access required.") {
        return { success: false, error: error.message };
      }
      if (error.message === "This warning recipient is no longer available.") {
        return { success: false, error: error.message };
      }
      if (
        error.message === "This review has no provider response to warn about."
      ) {
        return { ...stale, error: error.message };
      }

      console.error("[Admin reviews] Decision failed:", error.code);
      return {
        success: false,
        error: "Couldn’t save the decision. Try again.",
      };
    }
    if (!decided) return stale;

    revalidatePath("/admin");
    revalidatePath("/admin/reviews");
    if (decision.outcome === "hidden" || decision.outcome === "restored") {
      const { provider_id: providerId, booking_id: bookingId } = report.review;
      revalidatePath(`/services/provider/${providerId}`);
      revalidatePath("/services/provider/[id]/service/[serviceId]", "page");
      revalidatePath("/services/browse");
      revalidatePath("/dashboard/provider");
      revalidatePath("/dashboard/provider/analytics");
      revalidatePath("/dashboard/provider/reviews");
      revalidatePath("/dashboard/reviews");
      revalidatePath(`/dashboard/bookings/${bookingId}`);
    }
    if (decision.outcome === "warned") {
      revalidatePath("/dashboard/notifications");
    }

    return { success: true };
  } catch {
    return { success: false, error: "Couldn’t save the decision. Try again." };
  }
}
