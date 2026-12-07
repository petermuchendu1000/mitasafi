/** @jest-environment node */

import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAdminMarketplaceProgression } from "../admin-marketplace-progression";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const admin = "ee116dc0-6cf7-4b15-9a98-a5062da86149";
const now = new Date("2026-12-06T21:01:00Z");
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));
const services = {
  requested: 9,
  opened: 4,
  responded: 3,
  quoted: 2,
  quote_accepted: 1,
  started: 5,
  completed: 5,
  settled: 4,
  current_open: 2,
  current_completed: 4,
  current_cancelled: 2,
  current_attention: 1,
  response_samples: 2,
  response_p50_seconds: 80,
  response_p90_seconds: 130,
};
const rentals = {
  applied: 6,
  new: 1,
  reviewing: 1,
  shortlisted: 1,
  approved: 2,
  rejected: 1,
  withdrawn: 0,
  decision_samples: 0,
  decision_p50_seconds: null,
  decision_p90_seconds: null,
};
const daily = [
  { day: "2026-12-02", requested: 6, completed: 4, applied: 6, approved: 2 },
  { day: "2026-12-07", requested: 3, completed: 1, applied: 0, approved: 0 },
];
const data = { services, rentals, daily };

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

test("reconciles independent milestones, current statuses and Nairobi date cohorts", async () => {
  const report = await getAdminMarketplaceProgression(7, now);
  expect(rpc).toHaveBeenCalledWith("get_admin_marketplace_progression", {
    p_admin_id: admin,
    p_start: "2026-12-01",
    p_end: "2026-12-07",
  });
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(report).toMatchObject({
    from: "2026-12-01",
    to: "2026-12-07",
    services,
    rentals,
  });
  expect(report?.daily).toHaveLength(7);
  expect(report?.daily[0]).toEqual({
    day: "2026-12-01",
    requested: 0,
    completed: 0,
    applied: 0,
    approved: 0,
  });
  expect(report?.daily[1]).toEqual(daily[0]);
  expect(report?.daily[6]).toEqual(daily[1]);
});

test.each([
  { services: { ...services, completed: 10 } },
  { services: { ...services, current_completed: 3 } },
  { services: { ...services, response_samples: 4 } },
  { services: { ...services, response_p90_seconds: 42 } },
  { rentals: { ...rentals, approved: 1 } },
  { rentals: { ...rentals, decision_p50_seconds: 90 } },
  { rentals: { ...rentals, decision_samples: 1 } },
  { rentals: { ...rentals, tenant_name: "Example" } },
  { daily: [daily[0], { ...daily[1], day: daily[0].day }] },
  { daily: [daily[0], { ...daily[1], day: "2026-12-08" }] },
  { daily: [daily[0], { ...daily[1], completed: 2 }] },
  {
    daily: [
      ...daily,
      {
        day: "2026-12-04",
        requested: 0,
        completed: 0,
        applied: 0,
        approved: 0,
      },
    ],
  },
])(
  "rejects inconsistent and unexpected aggregate fields %#",
  async (alteration) => {
    abortSignal.mockResolvedValueOnce({
      data: { ...data, ...alteration },
      error: null,
    });
    expect(await getAdminMarketplaceProgression(7, now)).toBeNull();
  },
);

test("handles valid empty 90-day windows", async () => {
  const zero = (fields: Record<string, number | null>) =>
    Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [
        key,
        key.endsWith("_seconds") ? null : value === null ? null : 0,
      ]),
    );
  abortSignal.mockResolvedValueOnce({
    data: { services: zero(services), rentals: zero(rentals), daily: [] },
    error: null,
  });
  const report = await getAdminMarketplaceProgression(90, now);
  expect(report?.daily).toHaveLength(90);
  expect(report?.services.requested).toBe(0);
  expect(report?.rentals.applied).toBe(0);
  expect(report?.services.response_p50_seconds).toBeNull();
});

test("checks authorization before opening a service-role client", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  expect(await getAdminMarketplaceProgression(7, now)).toBeNull();
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("returns unavailable when the report query fails", async () => {
  abortSignal.mockResolvedValueOnce({ data, error: { code: "42501" } });
  expect(await getAdminMarketplaceProgression(7, now)).toBeNull();
});
