/** @jest-environment node */

import { NextRequest } from "next/server";
import { GET } from "@/app/api/services/review-photos/[id]/[index]/route";
import { requireAdmin } from "@/lib/identity/require-admin";
import { downloadReviewPhoto } from "@/lib/storage/review-photo-storage";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

jest.mock("@/lib/identity/require-admin");
jest.mock("@/lib/storage/review-photo-storage");
jest.mock("@/lib/supabase/admin");
jest.mock("@/lib/supabase/server");

const reviewId = "563ad1a2-fa91-43ad-8a9a-5f544f10ca56";
const reviewerId = "f4b7a99a-7d0a-43e9-97dc-38653a2408f9";
const providerId = "c6627fee-6fa8-4012-b758-853a5478b003";
const reportId = "de90a6d3-ad01-45b5-8268-0e2d0b8a30ea";
const projectUrl = "https://fixture.example.test";
const existingPhotoPath = `review-photos/${reviewerId}/current.png`;
const snapshotPhotoPath = `review-photos/${reviewerId}/captured.png`;
const review = {
  reviewer_id: reviewerId,
  provider_id: providerId,
  review_photos: [
    "https://other.example.test/image.png",
    publicUrl(existingPhotoPath),
  ],
};
const pngBytes = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const photo = jest.mocked(downloadReviewPhoto);
const originalProjectUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

function publicUrl(path: string) {
  return `${projectUrl}/storage/v1/object/public/provider-public/${path}`;
}

function request(index = "0", query = "", id = reviewId) {
  return GET(
    new NextRequest(
      `https://example.test/api/services/review-photos/${id}/${index}${query}`,
    ),
    { params: Promise.resolve({ id, index }) },
  );
}

function query(data: object | null, error: object | null = null) {
  return {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data, error }),
  };
}

function mockPublicData(
  reviews = query(review),
  providers = query({ id: providerId }),
) {
  const from = jest.fn((table) => (table === "reviews" ? reviews : providers));
  jest.mocked(createClient).mockResolvedValue({
    from,
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  return { from, reviews, providers };
}

function mockReportData(reviewedEvidence: unknown, reportFound = true) {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: reviewerId, error: null });
  const reports = query(
    reportFound ? { review, reviewed_evidence: reviewedEvidence } : null,
  );
  jest.mocked(createAdminClient).mockReturnValue({
    from: jest.fn().mockReturnValue(reports),
  } as unknown as ReturnType<typeof createAdminClient>);
  return reports;
}

function bytes(values: number[], type = "application/octet-stream") {
  return new Blob([Uint8Array.from(values)], { type });
}

beforeEach(() => {
  jest.resetAllMocks();
  process.env.NEXT_PUBLIC_SUPABASE_URL = projectUrl;
  photo.mockResolvedValue(bytes(pngBytes));
});

afterAll(() => {
  if (originalProjectUrl === undefined)
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = originalProjectUrl;
});

it("streams the first sanitized public photo and prevents caching and sniffing", async () => {
  const { reviews, providers } = mockPublicData();
  const response = await request();

  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe("image/png");
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(response.headers.get("Content-Disposition")).toBe("inline");
  expect(response.headers.get("Location")).toBeNull();
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual(pngBytes);
  expect(reviews.eq.mock.calls).toEqual([
    ["id", reviewId],
    ["is_hidden", false],
  ]);
  expect(providers.eq.mock.calls).toEqual([
    ["id", providerId],
    ["account_status", "active"],
  ]);
  expect(photo).toHaveBeenCalledWith({
    path: existingPhotoPath,
    legacyPublic: true,
  });
  expect(createAdminClient).not.toHaveBeenCalled();
});

it.each(["5", "-1", "1.5", "01", "x"])(
  "rejects the invalid photo position %s before any lookup",
  async (index) => {
    expect((await request(index)).status).toBe(404);
    expect(createClient).not.toHaveBeenCalled();
    expect(photo).not.toHaveBeenCalled();
  },
);

it("rejects invalid review and report IDs and ambiguous report parameters", async () => {
  expect((await request("0", "", "invalid")).status).toBe(404);
  expect((await request("0", "?report=invalid")).status).toBe(404);
  expect(
    (await request("0", `?report=${reportId}&report=${reportId}`)).status,
  ).toBe(404);
  expect(createClient).not.toHaveBeenCalled();
  expect(requireAdmin).not.toHaveBeenCalled();
});

it("returns 404 for a hidden review before accessing storage", async () => {
  const { from } = mockPublicData(query(null));
  expect((await request()).status).toBe(404);
  expect(from).toHaveBeenCalledTimes(1);
  expect(photo).not.toHaveBeenCalled();
});

it("returns 404 when the provider's account is nonpublic", async () => {
  mockPublicData(query(review), query(null));
  expect((await request()).status).toBe(404);
  expect(photo).not.toHaveBeenCalled();
});

it("checks the administrator before a report evidence lookup", async () => {
  jest.mocked(requireAdmin).mockResolvedValue({
    userId: null,
    error: "Admin access required.",
  });
  expect((await request("0", `?report=${reportId}`)).status).toBe(404);
  expect(createAdminClient).not.toHaveBeenCalled();
  expect(photo).not.toHaveBeenCalled();
});

it("uses captured report evidence for an admin even without public access", async () => {
  const reports = mockReportData({
    rating: "5",
    title: null,
    review_text: "Captured review text.",
    provider_response: null,
    review_photos: [publicUrl(snapshotPhotoPath)],
  });
  expect((await request("0", `?report=${reportId}`)).status).toBe(200);
  expect(reports.eq.mock.calls).toEqual([
    ["id", reportId],
    ["review_id", reviewId],
  ]);
  expect(photo).toHaveBeenCalledWith({
    path: snapshotPhotoPath,
    legacyPublic: true,
  });
  expect(createClient).not.toHaveBeenCalled();
});

it("honors an empty snapshot and falls back to the current review only when there is no snapshot", async () => {
  mockReportData({
    rating: "5",
    title: null,
    review_text: null,
    provider_response: null,
    review_photos: null,
  });
  expect((await request("0", `?report=${reportId}`)).status).toBe(404);
  expect(photo).not.toHaveBeenCalled();

  mockReportData(null);
  expect((await request("0", `?report=${reportId}`)).status).toBe(200);
  expect(photo).toHaveBeenCalledWith({
    path: existingPhotoPath,
    legacyPublic: true,
  });
});

it("does not read photos for a report that does not match the review", async () => {
  mockReportData(null, false);
  expect((await request("0", `?report=${reportId}`)).status).toBe(404);
  expect(photo).not.toHaveBeenCalled();
});

it("ignores a stored content type and rejects unsupported bytes", async () => {
  mockPublicData();
  photo.mockResolvedValue(new Blob(["<svg>"], { type: "image/png" }));
  expect((await request()).status).toBe(404);
});

it.each([
  ["image/jpeg", [0xff, 0xd8, 0xff]],
  ["image/webp", [0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]],
] as const)(
  "streams a supported %s without trusting stored MIME",
  async (mime, signature) => {
    mockPublicData();
    photo.mockResolvedValue(bytes([...signature], "text/plain"));
    const response = await request();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(mime);
  },
);

it("rejects foreign-owner storage and handles an indexed private upload", async () => {
  const newPhotoPath = `review-photos/${reviewerId}/private.webp`;
  mockPublicData(
    query({
      ...review,
      review_photos: [
        publicUrl(`review-photos/${reportId}/wrong-owner.png`),
        newPhotoPath,
      ],
    }),
  );
  expect((await request("1")).status).toBe(404);
  expect(photo).not.toHaveBeenCalled();
  expect((await request("0")).status).toBe(200);
  expect(photo).toHaveBeenCalledWith({
    path: newPhotoPath,
    legacyPublic: false,
  });
});

it("uses 404 for a missing asset and 503 for storage and database outages", async () => {
  mockPublicData();
  photo
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error("fixture outage"));
  expect((await request()).status).toBe(404);
  expect((await request()).status).toBe(503);
  mockPublicData(query(null, { code: "08006" }));
  expect((await request()).status).toBe(503);
});
