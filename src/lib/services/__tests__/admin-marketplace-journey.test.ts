/** @jest-environment node */

import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAdminMarketplaceJourney } from "../admin-marketplace-journey";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const admin = "ee116dc0-6cf7-4b15-9a98-a5062da86149";
const now = new Date("2026-12-06T21:06:00Z");
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));
const page = {
  surface: "services",
  kind: "page",
  bucket: "browser",
  units: 15,
  samples: 15,
};
const active = {
  surface: "rentals",
  kind: "active",
  bucket: "installed_web",
  units: 75,
  samples: 5,
};
const rows = [
  page,
  active,
  {
    surface: "rentals",
    kind: "transition",
    bucket: "rentals",
    units: 9,
    samples: 9,
  },
  {
    surface: "sign_up",
    kind: "entry",
    bucket: "paid_search",
    units: 3,
    samples: 3,
  },
];
const daily = [
  { day: "2026-12-06", views: 0, active_seconds: 22 },
  { day: "2026-12-04", views: 15, active_seconds: 53 },
];
const data = { rows, daily };

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: admin, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  abortSignal.mockResolvedValue({ data, error: null });
});

test("uses inclusive Nairobi calendar days and reconciles page views with active time", async () => {
  const report = await getAdminMarketplaceJourney(7, now);
  expect(rpc).toHaveBeenCalledWith("get_admin_marketplace_journey", {
    p_admin_id: admin,
    p_start: "2026-12-01",
    p_end: "2026-12-07",
  });
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(report).toMatchObject({
    from: "2026-12-01",
    to: "2026-12-07",
    views: 15,
    activeSeconds: 75,
    rows,
  });
  expect(report?.daily).toHaveLength(7);
  expect(report?.daily[0]).toEqual({
    day: "2026-12-01",
    views: 0,
    active_seconds: 0,
  });
  expect(report?.daily[3]).toEqual(daily[1]);
  expect(report?.daily[5]).toEqual(daily[0]);
});

test("retains an empty report and covers the 90-day maximum", async () => {
  abortSignal.mockResolvedValue({ data: { rows: [], daily: [] }, error: null });
  const report = await getAdminMarketplaceJourney(90, now);
  expect(report?.from).toBe("2026-09-09");
  expect(report?.daily).toHaveLength(90);
  expect(report).toMatchObject({ views: 0, activeSeconds: 0, rows: [] });
});

test.each([
  { rows: [...rows, page] },
  { rows: [{ ...page, surface: "dashboard/users" }, active] },
  { rows: [{ ...page, bucket: "https://test.example" }, active] },
  { rows: [{ ...page, units: 14 }, active] },
  { rows: [page, { ...active, units: 151 }] },
  { rows: [page, { ...active, email: "redacted@example.test" }] },
  { daily: [daily[0], daily[0]] },
  { daily: [daily[0], { ...daily[1], day: "2026-12-08" }] },
  { daily: [daily[0], { ...daily[1], views: 2 }] },
])(
  "rejects unsafe, duplicate or incomplete aggregates %#",
  async (alteration) => {
    abortSignal.mockResolvedValueOnce({
      data: { ...data, ...alteration },
      error: null,
    });
    expect(await getAdminMarketplaceJourney(7, now)).toBeNull();
  },
);

test("fails closed when the report query fails", async () => {
  abortSignal.mockResolvedValue({ data, error: { code: "42501" } });
  expect(await getAdminMarketplaceJourney(7, now)).toBeNull();
});

test("checks authorization before querying service-role data", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  expect(await getAdminMarketplaceJourney(7, now)).toBeNull();
  expect(createAdminClient).not.toHaveBeenCalled();
});
