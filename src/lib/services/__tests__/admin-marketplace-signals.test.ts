/** @jest-environment node */

import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";
import {
  getAdminMarketplaceSignals,
  parseMarketplaceSignalsPeriod,
} from "../admin-marketplace-signals";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const adminId = "250fd5e5-bc26-4d28-9991-4f12c00e2044";
const now = new Date("2026-12-06T21:00:00.000Z");
const today = "2026-12-07";
const before = "2026-12-04";
const fixture = {
  daily: [
    { day: today, surface: "service_browse", event: "page_view", count: 16 },
    { day: today, surface: "rentals", event: "page_view", count: 10 },
    {
      day: today,
      surface: "service_browse",
      event: "search_results",
      count: 6,
    },
    { day: today, surface: "service_browse", event: "search_empty", count: 2 },
    { day: today, surface: "rentals", event: "listing_open", count: 3 },
    { day: today, surface: "service_browse", event: "filter_use", count: 4 },
    {
      day: before,
      surface: "service_request",
      event: "request_open",
      count: 2,
    },
  ],
  operations: [
    { day: before, event: "rental_application", count: 2 },
    { day: today, event: "booking_requested", count: 4 },
  ],
};

function stubPostgrest(response: Response) {
  const requests: { path: string; body: object }[] = [];
  jest.mocked(createAdminClient).mockReturnValue(
    createClient<Database>("https://example.test", "test-service-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (url, init) => {
          requests.push({
            path: new URL(String(url)).pathname,
            body: JSON.parse(String(init?.body)),
          });
          return response;
        },
      },
    }),
  );
  return requests;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: adminId, error: null });
});

test("combines anonymous interactions and durable event counts without assigning conversions", async () => {
  const calls = stubPostgrest(Response.json(fixture));
  const result = await getAdminMarketplaceSignals(7, now);

  expect(calls).toEqual([
    {
      path: "/rest/v1/rpc/get_admin_marketplace_signals",
      body: { p_admin_id: adminId, p_days: 7 },
    },
  ]);
  expect(result.error).toBeNull();
  expect(result.data).toMatchObject({
    from: "2026-12-01",
    to: today,
    totals: {
      pageViews: 26,
      searches: 8,
      emptySearches: 2,
      intentActions: 5,
      operations: 6,
    },
    events: { filter_use: 4, request_open: 2, provider_open: 0 },
    operations: {
      booking_requested: 4,
      rental_application: 2,
      account_created: 0,
    },
  });
  expect(result.data?.days).toHaveLength(7);
  expect(result.data?.interactionRows).toEqual(fixture.daily);
  expect(result.data?.days[1]).toMatchObject({
    date: "2026-12-02",
    pageViews: 0,
    searches: 0,
    intentActions: 0,
    operations: 0,
  });
  expect(result.data?.days[3]).toMatchObject({
    date: before,
    intentActions: 2,
    operations: 2,
    operationCounts: { rental_application: 2 },
  });
  expect(result.data?.days[6]).toMatchObject({
    date: today,
    pageViews: 26,
    searches: 8,
    emptySearches: 2,
    intentActions: 3,
    operations: 4,
  });
  expect(result.data?.surfaces).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        surface: "service_browse",
        pageViews: 16,
        searches: 8,
        emptySearches: 2,
        intentActions: 0,
      }),
      expect.objectContaining({
        surface: "rentals",
        pageViews: 10,
        searches: 0,
        intentActions: 3,
      }),
      expect.objectContaining({
        surface: "provider_detail",
        pageViews: 0,
        searches: 0,
        intentActions: 0,
      }),
    ]),
  );
});

test("rejects an unavailable role before creating a service client", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Private account detail" });
  expect(await getAdminMarketplaceSignals(30, now)).toEqual({
    data: null,
    error: "Couldn’t load marketplace activity.",
  });
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("fills all available days for a real empty period", async () => {
  stubPostgrest(Response.json({ daily: [], operations: [] }));
  const result = await getAdminMarketplaceSignals(90, now);

  expect(result.error).toBeNull();
  expect(result.data?.days).toHaveLength(90);
  expect(result.data).toMatchObject({
    from: "2026-09-09",
    to: today,
    totals: {
      pageViews: 0,
      searches: 0,
      emptySearches: 0,
      intentActions: 0,
      operations: 0,
    },
  });
});

test.each([
  {
    daily: [...fixture.daily, fixture.daily[0]],
    operations: fixture.operations,
  },
  {
    daily: [
      { day: "2026-11-30", surface: "rentals", event: "page_view", count: 1 },
    ],
    operations: [],
  },
  {
    daily: [
      { day: today, surface: "rentals", event: "compare_open", count: 1 },
    ],
    operations: [],
  },
  {
    daily: [{ ...fixture.daily[0], email: "owner@example.test" }],
    operations: [],
  },
  { daily: [], operations: [{ day: today, event: "other", count: 1 }] },
  {
    daily: [],
    operations: [{ day: today, event: "account_created", count: 0 }],
  },
  {
    daily: [],
    operations: [
      { day: today, event: "account_created", count: Number.MAX_SAFE_INTEGER },
      { day: today, event: "payout_requested", count: 1 },
    ],
  },
])(
  "rejects malformed aggregate payloads without exposing them",
  async (payload) => {
    stubPostgrest(Response.json(payload));
    const result = await getAdminMarketplaceSignals(7, now);
    expect(result).toEqual({
      data: null,
      error: "Couldn’t load marketplace activity.",
    });
    expect(JSON.stringify(result)).not.toContain("owner@example.test");
  },
);

test("accepts only the defined period options", () => {
  expect(["7", "30", "90"].map(parseMarketplaceSignalsPeriod)).toEqual([
    7, 30, 90,
  ]);
  expect(
    [undefined, "1", ["7", "90"]].map(parseMarketplaceSignalsPeriod),
  ).toEqual([30, 30, 30]);
});
