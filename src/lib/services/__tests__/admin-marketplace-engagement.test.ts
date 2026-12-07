/** @jest-environment node */

import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAdminMarketplaceEngagement } from "../admin-marketplace-engagement";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const actor = "ee116dc0-6cf7-4b15-9a98-a5062da86149";
const now = new Date("2026-12-06T21:30:00Z");
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));
const snapshot = {
  hourly: [
    { weekday: 1, hour: 8, count: 5 },
    { weekday: 2, hour: 8, count: 4 },
    { weekday: 1, hour: 16, count: 9 },
  ],
  devices: [
    { device: "phone", count: 13 },
    { device: "desktop", count: 4 },
    { device: "unknown", count: 1 },
  ],
  active_days: 2,
  unsegmented: 6,
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: actor, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  abortSignal.mockResolvedValue({ data: snapshot, error: null });
});

test("uses inclusive Nairobi dates, strict filters, and reports tied peaks and coverage", async () => {
  const report = await getAdminMarketplaceEngagement(
    7,
    "intentional",
    "rentals",
    now,
  );

  expect(rpc).toHaveBeenCalledWith("get_admin_marketplace_engagement", {
    p_admin_id: actor,
    p_start: "2026-12-01",
    p_end: "2026-12-07",
    p_metric: "intentional",
    p_surface: "rentals",
  });
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(report).toMatchObject({
    total: 18,
    daysWithActivity: 2,
    unsegmented: 6,
    devices: { phone: 13, tablet: 0, desktop: 4, unknown: 1 },
    peakHour: { hour: 8, count: 9, ties: 2 },
  });
  expect(report?.week).toHaveLength(7);
  expect(report?.week[0]).toHaveLength(24);
  expect(report?.week[0][0]).toBe(0);
  expect(report?.week[0][8]).toBe(5);
});

test("distinguishes empty filters and historical daily-only coverage", async () => {
  for (const unsegmented of [0, 62]) {
    abortSignal.mockResolvedValueOnce({
      data: { hourly: [], devices: [], active_days: 0, unsegmented },
      error: null,
    });
    expect(
      await getAdminMarketplaceEngagement(30, "all", "all", now),
    ).toMatchObject({
      total: 0,
      peakHour: null,
      unsegmented,
    });
  }
  expect(rpc).toHaveBeenLastCalledWith(
    "get_admin_marketplace_engagement",
    expect.objectContaining({ p_surface: null }),
  );
});

test("denies access before opening a service-role client", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  expect(await getAdminMarketplaceEngagement(7, "all", "all", now)).toBeNull();
  expect(createAdminClient).not.toHaveBeenCalled();
});

test.each([
  { hourly: [...snapshot.hourly, snapshot.hourly[0]] },
  { devices: [...snapshot.devices, snapshot.devices[0]] },
  { devices: snapshot.devices.slice(0, 2) },
  { hourly: [{ ...snapshot.hourly[0], hour: 24 }] },
  { active_days: 8 },
  { raw_user_agent: "unexpected" },
])("rejects an invalid or inconsistent snapshot %#", async (fields) => {
  abortSignal.mockResolvedValueOnce({
    data: { ...snapshot, ...fields },
    error: null,
  });
  expect(await getAdminMarketplaceEngagement(7, "all", "all", now)).toBeNull();
});
