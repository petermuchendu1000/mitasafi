/** @jest-environment node */

import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getAdminMarketplaceDemand,
  parseDemandFilters,
} from "../admin-marketplace-demand";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const userId = "ee116dc0-6cf7-4b15-9a98-a5062da86149";
const now = new Date("2026-12-06T21:01:00Z");
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));
const snapshot = {
  totals: { matches: 15, no_matches: 5, unavailable: 31 },
  rows: [
    { bucket: "any:apartment", matches: 7, no_matches: 4, unavailable: 1 },
    { bucket: "any:studio", matches: 8, no_matches: 1, unavailable: 30 },
  ],
  daily: [
    { day: "2026-12-01", matches: 2, no_matches: 0, unavailable: 0 },
    { day: "2026-12-07", matches: 13, no_matches: 5, unavailable: 31 },
  ],
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  abortSignal.mockResolvedValue({ data: snapshot, error: null });
});

test("checks market-specific buckets and reconciles the selected Nairobi period", async () => {
  const report = await getAdminMarketplaceDemand(
    7,
    "rentals",
    "area_category",
    now,
  );
  expect(rpc).toHaveBeenCalledWith("get_admin_marketplace_demand", {
    p_admin_id: userId,
    p_start: "2026-12-01",
    p_end: "2026-12-07",
    p_market: "rentals",
    p_axis: "area_category",
  });
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(report).toMatchObject({
    market: "rentals",
    axis: "area_category",
    totals: snapshot.totals,
    rows: snapshot.rows,
  });
  expect(report?.daily).toHaveLength(7);
  expect(report?.daily[1]).toEqual({
    day: "2026-12-02",
    matches: 0,
    no_matches: 0,
    unavailable: 0,
  });
  expect(
    await getAdminMarketplaceDemand(7, "services", "area_category", now),
  ).toBeNull();
});

test("uses safe market and axis defaults for unsupported or duplicate query arguments", () => {
  expect(parseDemandFilters(["rentals"], "unknown")).toEqual({
    market: "services",
    axis: "area",
  });
  expect(parseDemandFilters("rentals", "budget")).toEqual({
    market: "rentals",
    axis: "budget",
  });
});

test("preserves an empty 90-day report", async () => {
  abortSignal.mockResolvedValue({
    data: {
      totals: { matches: 0, no_matches: 0, unavailable: 0 },
      rows: [],
      daily: [],
    },
    error: null,
  });
  const report = await getAdminMarketplaceDemand(90, "services", "budget", now);
  expect(report?.daily).toHaveLength(90);
  expect(report?.rows).toEqual([]);
  expect(report?.from).toBe("2026-09-09");
});

test.each([
  {
    rows: [
      snapshot.rows[0],
      { ...snapshot.rows[1], bucket: snapshot.rows[0].bucket },
    ],
  },
  {
    rows: [
      { ...snapshot.rows[0], bucket: "any:studio:suite" },
      snapshot.rows[1],
    ],
  },
  { rows: [{ ...snapshot.rows[0], ip: "192.0.2.1" }, snapshot.rows[1]] },
  {
    rows: [
      ...snapshot.rows,
      { bucket: "any:house", matches: 0, no_matches: 0, unavailable: 0 },
    ],
  },
  { rows: [{ ...snapshot.rows[0], matches: 8 }, snapshot.rows[1]] },
  { daily: [snapshot.daily[0], { ...snapshot.daily[1], day: "2026-12-09" }] },
  { daily: [snapshot.daily[0], { ...snapshot.daily[1], day: "2026-12-01" }] },
  { daily: [snapshot.daily[0], { ...snapshot.daily[1], unavailable: 0 }] },
])("rejects unexpected, duplicate or inconsistent rows %#", async (fields) => {
  abortSignal.mockResolvedValue({
    data: { ...snapshot, ...fields },
    error: null,
  });
  expect(
    await getAdminMarketplaceDemand(7, "rentals", "area_category", now),
  ).toBeNull();
});

test("rejects access before opening a service-role client", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  expect(
    await getAdminMarketplaceDemand(7, "rentals", "area_category", now),
  ).toBeNull();
  expect(createAdminClient).not.toHaveBeenCalled();
});
