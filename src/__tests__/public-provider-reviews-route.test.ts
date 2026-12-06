/** @jest-environment node */

import { NextRequest } from "next/server";
import { GET } from "@/app/api/services/providers/[id]/reviews/route";
import { getProviderReviewsWithVotes } from "@/lib/services/reviews";
import { createClient } from "@/lib/supabase/server";

jest.mock("@/lib/services/reviews");
jest.mock("@/lib/supabase/server");

const providerId = "563ad1a2-fa91-43ad-8a9a-5f544f10ca56";
const emptyPage = {
  data: [],
  pagination: {
    page: 1,
    pageSize: 10,
    total: 0,
    totalPages: 0,
    hasMore: false,
  },
};
const getReviews = jest.mocked(getProviderReviewsWithVotes);
const createSupabase = jest.mocked(createClient);

function request(query = "", id = providerId) {
  return GET(
    new NextRequest(`https://example.test/api/services/providers/${id}/reviews${query}`),
    { params: Promise.resolve({ id }) },
  );
}

function mockProviderLookup(data: { id: string } | null, error: unknown = null) {
  const lookup = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data, error }),
  };
  const from = jest.fn().mockReturnValue(lookup);
  createSupabase.mockResolvedValue({
    from,
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  return { from, ...lookup };
}

beforeEach(() => jest.resetAllMocks());

it.each([
  "?page=0",
  "?page=1.5",
  "?page=10001",
  "?pageSize=51",
  "?pageSize=2e1",
  "?rating=0",
  "?rating=6",
  "?rating=2.5",
  "?sortBy=invalid",
])("validates review parameters before reading data (%s)", async (query) => {
  expect((await request(query)).status).toBe(400);
  expect(createSupabase).not.toHaveBeenCalled();
  expect(getReviews).not.toHaveBeenCalled();
});

it("validates the provider UUID before reading data", async () => {
  expect((await request("", "invalid-provider")).status).toBe(400);
  expect(createSupabase).not.toHaveBeenCalled();
});

it("looks up an active provider and passes bounded parameters through", async () => {
  const { from, select, eq } = mockProviderLookup({ id: providerId });
  const listingPage = {
    ...emptyPage,
    pagination: { ...emptyPage.pagination, page: 2, pageSize: 50 },
  };
  getReviews.mockResolvedValue(listingPage);

  const response = await request("?page=2&pageSize=50&rating=5&sortBy=highest");

  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual(listingPage);
  expect(from).toHaveBeenCalledWith("service_providers");
  expect(select).toHaveBeenCalledWith("id");
  expect(eq.mock.calls).toEqual([
    ["id", providerId],
    ["account_status", "active"],
  ]);
  expect(getReviews).toHaveBeenCalledWith(
    { providerId, page: 2, pageSize: 50, ratingFilter: 5, sortBy: "highest" },
    true,
  );
});

it("returns 404 without querying reviews for a missing or nonpublic provider", async () => {
  mockProviderLookup(null);
  expect((await request()).status).toBe(404);
  expect(getReviews).not.toHaveBeenCalled();
});

it("reports a provider lookup outage", async () => {
  mockProviderLookup(null, { code: "08006" });
  expect((await request()).status).toBe(503);
  expect(getReviews).not.toHaveBeenCalled();
});

it.each([
  ["PGRST103", 416],
  ["08006", 503],
])("reports review load error %s instead of an empty result", async (errorCode, status) => {
  mockProviderLookup({ id: providerId });
  getReviews.mockResolvedValue({ ...emptyPage, errorCode });

  const response = await request("?page=3");
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error: expect.any(String) });
});
