import { revalidatePath } from "next/cache";
import { getCachedProviderId, getCachedUser } from "@/lib/cache/queries";
import { requireAdmin } from "@/lib/identity/require-admin";
import {
  decideReviewModeration,
  getPendingReviewReportCount,
  getReviewModerationQueue,
} from "@/lib/services/review-moderation";
import { flagReview, submitProviderResponse } from "@/lib/services/reviews";
import { archivePublicReviewPhotos } from "@/lib/storage/review-photo-storage";
import {
  getReviewPhotoLinks,
  getReviewPhotoReferences,
} from "@/lib/storage/review-photos";
import { createAdminClient } from "@/lib/supabase/admin";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: jest.fn(),
  getCachedProviderId: jest.fn(),
}));
jest.mock("@/lib/identity/require-admin");
jest.mock("@/lib/notifications/triggers", () => ({}));
jest.mock("@/lib/storage/review-photo-storage", () => ({
  archivePublicReviewPhotos: jest.fn(),
}));
jest.mock("@/lib/supabase/admin");
jest.mock("@/lib/supabase/server");

const reviewId = "10000000-0000-4000-8000-000000000001";
const reportId = "10000000-0000-4000-8000-000000000002";
const reporterId = "10000000-0000-4000-8000-000000000003";
const adminId = "10000000-0000-4000-8000-000000000004";
const createAdmin = jest.mocked(createAdminClient);

function mockAdminDatabase() {
  const select = jest.fn();
  const eq = jest.fn();
  const order = jest.fn();
  const range = jest.fn();
  const maybeSingle = jest.fn();
  const single = jest.fn();
  const update = jest.fn();
  const inStatuses = jest.fn();
  const rpc = jest.fn();
  const query = {
    select,
    eq,
    order,
    range,
    maybeSingle,
    single,
    update,
    in: inStatuses,
  };
  const from = jest.fn().mockReturnValue(query);
  select.mockReturnValue(query);
  eq.mockReturnValue(query);
  inStatuses.mockReturnValue(query);
  order.mockReturnValue(query);
  update.mockReturnValue(query);
  createAdmin.mockReturnValue({
    from,
    rpc,
  } as unknown as ReturnType<typeof createAdminClient>);
  return {
    select,
    eq,
    order,
    range,
    maybeSingle,
    single,
    update,
    inStatuses,
    rpc,
    from,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: adminId, error: null });
  jest.mocked(getCachedUser).mockResolvedValue({
    user: { id: reporterId } as NonNullable<
      Awaited<ReturnType<typeof getCachedUser>>["user"]
    >,
    error: null,
  });
});

it("denies non-admin review queues, counts and decisions before database access", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Admin access required." });
  await expect(getReviewModerationQueue(1, "pending")).resolves.toMatchObject({
    error: true,
    items: [],
  });
  await expect(getPendingReviewReportCount()).resolves.toBeNull();
  await expect(decideReviewModeration(reportId, "kept")).resolves.toEqual({
    success: false,
    error: "Admin access required.",
  });
  expect(createAdmin).not.toHaveBeenCalled();
});

it("reports with the signed-in user and handles a repeated report idempotently", async () => {
  const { from, rpc } = mockAdminDatabase();
  rpc
    .mockResolvedValueOnce({ data: true, error: null })
    .mockResolvedValueOnce({ data: false, error: null });

  await expect(flagReview(reviewId, "  Spam links  ")).resolves.toEqual({
    success: true,
  });
  await expect(flagReview(reviewId, "Spam links")).resolves.toEqual({
    success: true,
    alreadyReported: true,
  });
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenNthCalledWith(1, "report_service_review", {
    p_review_id: reviewId,
    p_reporter_id: reporterId,
    p_reason: "Spam links",
  });
  expect(from).not.toHaveBeenCalled();
  expect(revalidatePath).toHaveBeenCalledTimes(2);
  expect(revalidatePath).toHaveBeenCalledWith("/admin/reviews");
});

it("blocks signed-out reports and whitespace-only reasons before database access", async () => {
  await expect(flagReview(reviewId, " ")).resolves.toMatchObject({
    success: false,
  });
  jest.mocked(getCachedUser).mockResolvedValue({
    user: null,
    error: "Authentication required.",
  });
  await expect(flagReview(reviewId, "Spam")).resolves.toEqual({
    success: false,
    error: "Sign in to report a review.",
  });
  expect(createAdmin).not.toHaveBeenCalled();
});

it("maps private reviewed reports into a paginated queue", async () => {
  const { from, select, inStatuses, order, range } = mockAdminDatabase();
  range.mockResolvedValue({
    count: 13,
    error: null,
    data: [
      {
        id: reportId,
        review_id: reviewId,
        reason: "Spam links",
        status: "hidden",
        reported_at: "2026-12-06T10:00:00Z",
        decided_at: "2026-12-06T10:01:00Z",
        decision_reason: "Included unrelated advertising.",
        warning_target: null,
        restored_at: null,
        restore_reason: null,
        review_report_submissions: [
          {
            reason: "The link leads elsewhere.",
            reported_at: "2026-12-06T10:00:30Z",
          },
        ],
        reviewed_evidence: {
          rating: "2",
          title: "Service review",
          review_text: "Review text",
          review_photos: null,
          provider_response: "Original reply",
        },
        review: {
          rating: "2",
          title: "Service review",
          review_text: "Review text",
          provider_response: "Changed reply",
          reviewer_id: reporterId,
          provider: { business_name: "Juja Home Care" },
        },
      },
    ],
  });

  await expect(getReviewModerationQueue(2, "reviewed")).resolves.toMatchObject({
    total: 13,
    page: 2,
    totalPages: 2,
    items: [
      {
        id: reportId,
        reviewId,
        rating: 2,
        providerName: "Juja Home Care",
        status: "hidden",
        decisionReason: "Included unrelated advertising.",
        providerReply: "Original reply",
        additionalReports: [
          {
            reason: "The link leads elsewhere.",
            reportedAt: "2026-12-06T10:00:30Z",
          },
        ],
      },
    ],
  });
  expect(from).toHaveBeenCalledWith("review_reports");
  expect(select).toHaveBeenCalledWith(
    expect.stringContaining("review:reviews!inner"),
    { count: "exact" },
  );
  expect(inStatuses).toHaveBeenCalledWith("status", [
    "kept",
    "hidden",
    "warned",
    "restored",
  ]);
  expect(order).toHaveBeenCalledWith("decided_at", { ascending: false });
  expect(range).toHaveBeenCalledWith(12, 23);
});

it("requires a hide reason and refreshes the provider after a saved decision", async () => {
  await expect(
    decideReviewModeration(reportId, "hidden", "  "),
  ).resolves.toEqual({
    success: false,
    error: "Enter a reason for hiding this review.",
  });
  expect(createAdmin).not.toHaveBeenCalled();

  const { maybeSingle, rpc } = mockAdminDatabase();
  maybeSingle.mockResolvedValue({
    data: {
      status: "pending",
      review: { provider_id: "provider-id", booking_id: "booking-id" },
    },
    error: null,
  });
  rpc.mockResolvedValue({ data: true, error: null });
  await expect(
    decideReviewModeration(reportId, "hidden", "  Unrelated advertising  "),
  ).resolves.toEqual({ success: true });
  expect(rpc).toHaveBeenCalledWith("decide_service_review_report", {
    p_report_id: reportId,
    p_admin_id: adminId,
    p_action: "hidden",
    p_reason: "Unrelated advertising",
    p_warning_target: undefined,
    p_expected_review_updated_at: undefined,
  });
  expect(revalidatePath).toHaveBeenCalledWith("/admin/reviews");
  expect(revalidatePath).toHaveBeenCalledWith("/services/provider/provider-id");
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/bookings/booking-id");
});

it("requires an explicit warning recipient and forwards only the warning message", async () => {
  await expect(
    decideReviewModeration(reportId, "warned", "Please edit your reply."),
  ).resolves.toMatchObject({
    success: false,
    error: "Choose who receives the warning.",
  });
  expect(createAdmin).not.toHaveBeenCalled();

  const { maybeSingle, rpc } = mockAdminDatabase();
  maybeSingle.mockResolvedValue({
    data: {
      status: "pending",
      review: { provider_id: "provider-id", booking_id: "booking-id" },
    },
    error: null,
  });
  rpc.mockResolvedValue({ data: true, error: null });
  await expect(
    decideReviewModeration(
      reportId,
      "warned",
      "Please edit your reply.",
      "provider",
    ),
  ).resolves.toEqual({ success: true });
  expect(rpc).toHaveBeenCalledWith("decide_service_review_report", {
    p_report_id: reportId,
    p_admin_id: adminId,
    p_action: "warned",
    p_reason: "Please edit your reply.",
    p_warning_target: "provider",
    p_expected_review_updated_at: undefined,
  });
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/notifications");
  expect(revalidatePath).not.toHaveBeenCalledWith(
    "/services/provider/provider-id",
  );
});

it("reports a stale restore without publishing the review or invalidating other pages", async () => {
  await expect(
    decideReviewModeration(reportId, "restored", " "),
  ).resolves.toMatchObject({
    success: false,
    error: "Enter a reason for restoring this review.",
  });
  expect(createAdmin).not.toHaveBeenCalled();

  const { maybeSingle, rpc } = mockAdminDatabase();
  maybeSingle.mockResolvedValue({
    data: {
      status: "hidden",
      review: { provider_id: "provider-id", booking_id: "booking-id" },
    },
    error: null,
  });
  rpc.mockResolvedValue({ data: false, error: null });
  await expect(
    decideReviewModeration(reportId, "restored", "Verified context."),
  ).resolves.toMatchObject({ success: false, stale: true });
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("refuses a provider reply if the review was hidden after the initial read", async () => {
  const { single, maybeSingle, eq } = mockAdminDatabase();
  jest.mocked(getCachedProviderId).mockResolvedValue({
    providerId: "provider-id",
    error: null,
  });
  single.mockResolvedValue({
    data: { id: reviewId, provider_id: "provider-id", is_hidden: false },
    error: null,
  });
  maybeSingle.mockResolvedValue({ data: null, error: null });
  await expect(
    submitProviderResponse(reviewId, "Thanks for letting us know."),
  ).resolves.toEqual({
    success: false,
    error: "This review is no longer available.",
  });
  expect(eq).toHaveBeenCalledWith("is_hidden", false);
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("only accepts review photos from the configured storage and authorized folder", () => {
  const origin = "https://storage.example.test";
  const previous = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = origin;
  const prefix = `${origin}/storage/v1/object/public/provider-public/review-photos`;
  const ownPhoto = `${prefix}/${reporterId}/example.webp`;
  const anotherPhoto = `${prefix}/${adminId}/example.webp`;
  try {
    expect(
      getReviewPhotoReferences(
        [
          ownPhoto,
          anotherPhoto,
          ownPhoto.replace(origin, "https://untrusted.example.test"),
          ownPhoto.replace("review-photos", "provider-photos"),
          `${ownPhoto}?token=private`,
          null,
        ],
        reporterId,
      ),
    ).toEqual([
      { path: `review-photos/${reporterId}/example.webp`, legacyPublic: true },
    ]);
    expect(
      getReviewPhotoLinks(reviewId, [ownPhoto], reporterId, reportId),
    ).toEqual([`/api/services/review-photos/${reviewId}/0?report=${reportId}`]);
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previous;
  }
});

it("leaves visibility and ratings unchanged when legacy photos cannot be removed from public storage", async () => {
  const { maybeSingle, rpc } = mockAdminDatabase();
  maybeSingle.mockResolvedValue({
    data: {
      status: "pending",
      review: {
        provider_id: "provider-id",
        booking_id: "booking-id",
        review_photos: [],
      },
    },
    error: null,
  });
  jest
    .mocked(archivePublicReviewPhotos)
    .mockRejectedValue(new Error("Storage unavailable"));
  await expect(
    decideReviewModeration(
      reportId,
      "hidden",
      "Contains personal information.",
    ),
  ).resolves.toEqual({
    success: false,
    error: "Couldn’t secure the review photos. Try again.",
  });
  expect(rpc).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});
