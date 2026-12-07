/** @jest-environment node */

import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";
import {
  type AdminAnalytics,
  getAdminAnalytics,
  readAdminAnalyticsFilters,
} from "../admin-analytics";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const adminId = "250fd5e5-bc26-4d28-9991-4f12c00e2044";
const now = new Date("2026-12-06T21:05:01.000Z");
const from = "2026-12-06";
const to = "2026-12-07";
const custom = readAdminAnalyticsFilters(
  { period: "custom", from, to },
  now,
).filters;
const fixture: AdminAnalytics = {
  from,
  to,
  granularity: "day",
  totals: {
    requests: 4,
    completed: 2,
    currentActiveProviders: 12,
    settledPayments: 3,
    grossKes: 1200.12,
  },
  series: [
    {
      start: from,
      end: from,
      requests: 0,
      completed: 1,
      settledPayments: 1,
      grossKes: 420.11,
    },
    {
      start: to,
      end: to,
      requests: 4,
      completed: 1,
      settledPayments: 2,
      grossKes: 780.01,
    },
  ],
  statusMix: { inProgress: 2, completed: 0, cancelled: 1, needsAttention: 1 },
  categories: [
    {
      id: "89ce0afe-d030-4dc3-953b-6da43451a742",
      name: "Cleaning",
      requests: 3,
    },
  ],
  otherCategoryRequests: 0,
  unknownCategoryRequests: 1,
};

function stubPostgrest(response: Response) {
  const calls: { url: URL; method: string | undefined; body: object }[] = [];
  jest.mocked(createAdminClient).mockReturnValue(
    createClient<Database>("https://example.test", "test-service-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (url, init) => {
          calls.push({
            url: new URL(String(url)),
            method: init?.method,
            body: JSON.parse(String(init?.body)),
          });
          return response;
        },
      },
    }),
  );
  return calls;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: adminId, error: null });
});

afterEach(() => jest.restoreAllMocks());

test("prefers the Nairobi calendar at its midnight boundary for all presets", () => {
  expect(readAdminAnalyticsFilters({}, now)).toEqual({
    filters: { period: "30", from: "2026-11-08", to },
    issues: {},
  });
  expect(readAdminAnalyticsFilters({ period: "7" }, now).filters).toEqual({
    period: "7",
    from: "2026-12-01",
    to,
  });
  expect(readAdminAnalyticsFilters({ period: "90" }, now).filters).toEqual({
    period: "90",
    from: "2026-09-09",
    to,
  });
  expect(
    readAdminAnalyticsFilters({}, new Date("2026-12-06T20:59:59.999Z")).filters
      .to,
  ).toBe("2026-12-06");
});

test("validates custom endpoints as inclusive calendar days", () => {
  expect(
    readAdminAnalyticsFilters({ from: "2024-01-01", to: "2024-12-31" }, now),
  ).toEqual({
    filters: { period: "custom", from: "2024-01-01", to: "2024-12-31" },
    issues: {},
  });
  expect(
    readAdminAnalyticsFilters({ period: "custom", from: to, to }, now).issues,
  ).toEqual({});
  expect(
    readAdminAnalyticsFilters(
      { period: "custom", from: "2024-01-01", to: "2025-01-01" },
      now,
    ).issues.to,
  ).toMatch(/366 days/);
  expect(
    readAdminAnalyticsFilters({ period: "custom", from: to, to: from }, now)
      .issues.to,
  ).toMatch(/start date/);
  expect(
    readAdminAnalyticsFilters({ period: "custom", from, to: "2026-12-08" }, now)
      .issues.to,
  ).toMatch(/earlier date/);
});

test("rejects ambiguous query parameters and keeps arbitrary input out of the response", () => {
  expect(
    readAdminAnalyticsFilters({ period: ["30", "90"] }, now).issues.period,
  ).toBeTruthy();
  expect(
    readAdminAnalyticsFilters({ period: "90", from }, now).issues.period,
  ).toBeTruthy();
  const invalid = readAdminAnalyticsFilters(
    { period: "custom", from: [from, to], to: "owner@example.test" },
    now,
  );
  expect(invalid).toMatchObject({
    filters: { from: "", to: "" },
    issues: { from: expect.any(String), to: expect.any(String) },
  });
  expect(JSON.stringify(invalid)).not.toMatch(/owner@example.test/);
  expect(
    readAdminAnalyticsFilters({ from: "2026-02-29", to }, now).issues.from,
  ).toBeTruthy();
});

test("uses one authorized aggregate request with the requested EAT dates", async () => {
  const calls = stubPostgrest(Response.json(fixture));
  expect(await getAdminAnalytics(custom, now)).toEqual({
    data: fixture,
    error: null,
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].url.pathname).toBe(
    "/rest/v1/rpc/get_admin_platform_analytics",
  );
  expect(calls[0].method).toBe("POST");
  expect(calls[0].body).toEqual({
    p_admin_id: adminId,
    p_from: from,
    p_to: to,
  });
});

test("blocks a non-admin before creating the metrics client", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Admin access required." });
  expect(await getAdminAnalytics(custom, now)).toEqual({
    data: null,
    error: expect.any(String),
  });
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("blocks invalid ranges even if the read helper was bypassed", async () => {
  expect(
    (await getAdminAnalytics({ ...custom, period: "7" }, now)).error,
  ).toBeTruthy();
  expect(
    (await getAdminAnalytics({ ...custom, to: "2026-12-10" }, now)).error,
  ).toBeTruthy();
  expect(
    (await getAdminAnalytics({ ...custom, to: "1900-01-01" }, now)).error,
  ).toBeTruthy();
  expect(requireAdmin).not.toHaveBeenCalled();
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("exposes only aggregate metric fields, dropping unexpected private values", async () => {
  const hidden = {
    privateEmail: "owner@example.test",
    payerId: "should never leak",
  };
  stubPostgrest(
    Response.json({
      ...hidden,
      ...fixture,
      totals: { ...fixture.totals, ...hidden },
      categories: fixture.categories.map((category) => ({
        ...category,
        ...hidden,
      })),
      series: fixture.series.map((point) => ({ ...point, ...hidden })),
    }),
  );
  expect((await getAdminAnalytics(custom, now)).data).toEqual(fixture);
});

test("preserves zero-activity periods, including an incomplete final weekly bucket", async () => {
  const dateRange = readAdminAnalyticsFilters(
    { from: "2026-10-29", to },
    now,
  ).filters;
  const bins = [
    "2026-10-29",
    "2026-11-05",
    "2026-11-12",
    "2026-11-19",
    "2026-11-26",
    "2026-12-03",
  ];
  const ends = [
    "2026-11-04",
    "2026-11-11",
    "2026-11-18",
    "2026-11-25",
    "2026-12-02",
    to,
  ];
  const zero = { requests: 0, completed: 0, settledPayments: 0, grossKes: 0 };
  stubPostgrest(
    Response.json({
      ...fixture,
      from: dateRange.from,
      granularity: "week",
      totals: { ...zero, currentActiveProviders: 12 },
      series: bins.map((start, index) => ({
        start,
        end: ends[index],
        ...zero,
      })),
      statusMix: {
        inProgress: 0,
        completed: 0,
        cancelled: 0,
        needsAttention: 0,
      },
      categories: [],
      unknownCategoryRequests: 0,
    }),
  );
  const result = await getAdminAnalytics(dateRange, now);
  expect(result.error).toBeNull();
  expect(result.data?.series.at(-1)).toEqual({
    start: "2026-12-03",
    end: to,
    ...zero,
  });
  expect(result.data?.totals).toEqual({ ...zero, currentActiveProviders: 12 });
});

test.each([
  { ...fixture, from: "2026-12-01" },
  {
    ...fixture,
    series: [fixture.series[0], { ...fixture.series[1], start: from }],
  },
  { ...fixture, totals: { ...fixture.totals, grossKes: 1200.11 } },
  { ...fixture, statusMix: { ...fixture.statusMix, needsAttention: 0 } },
  {
    ...fixture,
    categories: [
      ...fixture.categories,
      { ...fixture.categories[0], requests: 1 },
    ],
    unknownCategoryRequests: 0,
  },
])("rejects a mismatched or incomplete metrics snapshot", async (response) => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  stubPostgrest(Response.json(response));
  expect((await getAdminAnalytics(custom, now)).data).toBeNull();
});

test("returns a retryable error and avoids exposing raw database messages", async () => {
  const log = jest.spyOn(console, "error").mockImplementation(() => {});
  stubPostgrest(
    Response.json(
      { code: "XX000", message: "private server detail" },
      { status: 500 },
    ),
  );
  expect(await getAdminAnalytics(custom, now)).toEqual({
    data: null,
    error: "Couldn’t load platform analytics.",
  });
  expect(log).toHaveBeenCalledWith(
    "[Admin analytics] Metrics query failed",
    "XX000",
  );
});
