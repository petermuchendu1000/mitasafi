/** @jest-environment node */

import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getAdminMarketplaceExperience,
  summarizeVital,
  type MarketplaceExperience,
} from "../admin-marketplace-experience";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const userId = "ee116dc0-6cf7-4b15-9a98-a5062da86149";
const now = new Date("2026-12-06T21:01:00Z");
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));
const sample = {
  rows: [
    { surface: "services", metric: "lcp", bucket: "good", count: 74 },
    {
      surface: "services",
      metric: "lcp",
      bucket: "needs_improvement",
      count: 1,
    },
    { surface: "rentals", metric: "lcp", bucket: "poor", count: 25 },
    {
      surface: "services",
      metric: "script_error",
      bucket: "observed",
      count: 8,
    },
  ],
  daily: [
    { day: "2026-12-01", baseline: 10, journey: 5, demand: 3, experience: 99 },
    { day: "2026-12-07", baseline: 0, journey: 1, demand: 0, experience: 9 },
  ],
} satisfies Pick<MarketplaceExperience, "rows" | "daily">;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  abortSignal.mockResolvedValue({ data: sample, error: null });
});

test("uses inclusive Nairobi days and reconciles all-device experience coverage", async () => {
  const report = await getAdminMarketplaceExperience(7, "all", now);
  expect(rpc).toHaveBeenCalledWith("get_admin_marketplace_experience", {
    p_admin_id: userId,
    p_start: "2026-12-01",
    p_end: "2026-12-07",
    p_device: null,
  });
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(report).toMatchObject({
    coverage: { baseline: 10, journey: 6, demand: 3, experience: 108 },
    rows: sample.rows,
  });
  expect(report?.daily).toHaveLength(7);
  expect(report?.daily[1]).toEqual({
    day: "2026-12-02",
    baseline: 0,
    journey: 0,
    demand: 0,
    experience: 0,
  });
});

test("passes the device filter and preserves coverage without device matches", async () => {
  abortSignal.mockResolvedValueOnce({
    data: { ...sample, rows: [] },
    error: null,
  });
  expect(await getAdminMarketplaceExperience(7, "phone", now)).toMatchObject({
    device: "phone",
    rows: [],
    coverage: { experience: 108 },
  });
  expect(rpc).toHaveBeenLastCalledWith(
    "get_admin_marketplace_experience",
    expect.objectContaining({ p_device: "phone" }),
  );
});

test("finds the nearest rank rating exactly at the 75% boundary and excludes different metrics", () => {
  expect(summarizeVital(sample.rows, "lcp")).toEqual({
    counts: { good: 74, needs_improvement: 1, poor: 25 },
    samples: 100,
    p75: "needs_improvement",
  });
  const goodBoundary = [{ ...sample.rows[0], count: 75 }, sample.rows[2]];
  expect(summarizeVital(goodBoundary, "lcp").p75).toBe("good");
  expect(summarizeVital(sample.rows, "inp").p75).toBeNull();
});

test.each([
  { rows: [sample.rows[0], sample.rows[0]] },
  { rows: [{ ...sample.rows[0], metric: "script_error", bucket: "good" }] },
  { rows: [{ ...sample.rows[0], bucket: "observed" }] },
  { rows: [{ ...sample.rows[0], surface: "private/path" }] },
  { rows: [{ ...sample.rows[0], duration: 42 }] },
  { rows: [] },
  {
    daily: [sample.daily[0], { ...sample.daily[1], day: sample.daily[0].day }],
  },
  { daily: [sample.daily[0], { ...sample.daily[1], day: "2026-12-08" }] },
  {
    daily: [
      ...sample.daily,
      { day: "2026-12-04", baseline: 0, journey: 0, demand: 0, experience: 0 },
    ],
  },
])(
  "rejects incompatible, unexpected, or duplicate records %#",
  async (fields) => {
    abortSignal.mockResolvedValueOnce({
      data: { ...sample, ...fields },
      error: null,
    });
    expect(await getAdminMarketplaceExperience(7, "all", now)).toBeNull();
  },
);

test("denies any device slice exceeding all-device observations", async () => {
  abortSignal.mockResolvedValueOnce({
    data: { ...sample, daily: [sample.daily[0]] },
    error: null,
  });
  expect(await getAdminMarketplaceExperience(7, "desktop", now)).toBeNull();
});

test("denies access before opening a service-role client", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  expect(await getAdminMarketplaceExperience(7, "all", now)).toBeNull();
  expect(createAdminClient).not.toHaveBeenCalled();
});
