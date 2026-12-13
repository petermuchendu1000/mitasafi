import "server-only";

import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { listAdminPrivacyRequests } from "./admin-privacy";
import {
  getVerificationQueue,
  type VerificationQueueItem,
} from "./admin-verification";
import { getPendingReviewReportCount } from "./review-moderation";

type Metric = { count: number | null; href: string };
type VerificationCase = Pick<
  VerificationQueueItem,
  | "providerId"
  | "providerName"
  | "businessType"
  | "pendingCount"
  | "submittedAt"
> & { href: string };

export type AdminOverview =
  | {
      kind: "authorized";
      verification: Metric & { cases: VerificationCase[] | null };
      reviews: Metric;
      disputes: Metric;
      privacy: Metric & { isMinimum?: true };
      payouts: Metric;
    }
  | { kind: "denied" };

const verificationHref = "/admin/verifications";
const previewSize = 5;
const countTimeout = 6_000;

async function getActiveDisputeCount() {
  // The default dispute queue includes an inner join to the linked booking.
  const { count, error } = await createAdminClient()
    .from("booking_disputes")
    .select("id,booking:bookings!booking_disputes_booking_id_fkey!inner(id)", {
      count: "exact",
      head: true,
    })
    .in("status", ["open", "investigating"])
    .abortSignal(AbortSignal.timeout(countTimeout));
  return error ? null : count;
}

async function getFlaggedPayoutCount() {
  const { count, error } = await createAdminClient()
    .from("provider_payouts")
    .select("id", { count: "exact", head: true })
    .eq("review_required", true)
    .abortSignal(AbortSignal.timeout(countTimeout));
  return error ? null : count;
}

function countOf(result: PromiseSettledResult<number | null>) {
  return result.status === "fulfilled" ? exactCount(result.value) : null;
}

function exactCount(value: number | null | undefined) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

export async function getAdminOverview(): Promise<AdminOverview> {
  try {
    const { userId, error } = await requireAdmin();
    if (error || !userId) return { kind: "denied" };
  } catch {
    return { kind: "denied" };
  }

  const [verification, reviews, disputes, privacy, payouts] =
    await Promise.allSettled([
      getVerificationQueue(1, previewSize, "pending"),
      getPendingReviewReportCount(),
      getActiveDisputeCount(),
      listAdminPrivacyRequests("pending"),
      getFlaggedPayoutCount(),
    ]);

  const verifiedQueue =
    verification.status === "fulfilled" && !verification.value.error
      ? verification.value
      : null;
  const privacyQueue =
    privacy.status === "fulfilled" && privacy.value.kind === "found"
      ? privacy.value
      : null;
  const privacyCount =
    privacyQueue &&
    (privacyQueue.next === null || privacyQueue.requests.length > 0)
      ? privacyQueue.requests.length
      : null;
  const isPrivacyMinimum = privacyCount !== null && privacyQueue?.next !== null;

  return {
    kind: "authorized",
    verification: {
      count: exactCount(verifiedQueue?.pagination.total),
      href: verificationHref,
      cases:
        verifiedQueue?.data
          .slice(0, previewSize)
          .map(
            ({
              providerId,
              providerName,
              businessType,
              pendingCount,
              submittedAt,
            }) => ({
              providerId,
              providerName,
              businessType,
              pendingCount,
              submittedAt,
              href: `${verificationHref}/${encodeURIComponent(providerId)}`,
            }),
          ) ?? null,
    },
    reviews: { count: countOf(reviews), href: "/admin/reviews" },
    disputes: { count: countOf(disputes), href: "/admin/disputes" },
    privacy: {
      count: privacyCount,
      href: "/admin/privacy",
      // Only the cases read on the first page are confirmed when there is a continuation.
      ...(isPrivacyMinimum ? { isMinimum: true } : {}),
    },
    payouts: { count: countOf(payouts), href: "/admin/payouts?status=review" },
  };
}
