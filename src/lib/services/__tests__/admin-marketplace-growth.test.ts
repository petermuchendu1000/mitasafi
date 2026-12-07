/** @jest-environment node */

import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAdminMarketplaceGrowth } from "../admin-marketplace-growth";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const userId = "ee116dc0-6cf7-4b15-9a98-a5062da86149";
const now = new Date("2026-12-06T21:01:00Z");
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));
const sample = {
  rows: [
    { kind: "entry", bucket: "first_observed", count: 5 },
    { kind: "entry", bucket: "returning_browser", count: 3 },
    { kind: "campaign", bucket: "other_tagged", count: 2 },
    { kind: "onboarding", bucket: "signin_google_handoff", count: 5 },
    { kind: "onboarding", bucket: "signup_code_sent", count: 7 },
  ],
  daily: [
    { day: "2026-12-01", entries: 6, campaigns: 1, onboarding: 10 },
    { day: "2026-12-07", entries: 2, campaigns: 1, onboarding: 2 },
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
  abortSignal.mockResolvedValue({ data: sample, error: null });
});

test("reconciles daily summaries independently and fills gaps with Nairobi dates", async () => {
  const report = await getAdminMarketplaceGrowth(7, now);
  expect(rpc).toHaveBeenCalledWith("get_admin_marketplace_growth", {
    p_admin_id: userId,
    p_start: "2026-12-01",
    p_end: "2026-12-07",
  });
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(report).toMatchObject({
    totals: { entries: 8, campaigns: 2, onboarding: 12 },
    rows: sample.rows,
  });
  expect(report?.daily).toHaveLength(7);
  expect(report?.daily[1]).toEqual({
    day: "2026-12-02",
    entries: 0,
    campaigns: 0,
    onboarding: 0,
  });
});

test("supports empty periods and onboarding signals without browser entries", async () => {
  abortSignal.mockResolvedValueOnce({
    data: { rows: [], daily: [] },
    error: null,
  });
  expect((await getAdminMarketplaceGrowth(90, now))?.daily).toHaveLength(90);
  const partial = {
    rows: [sample.rows[3]],
    daily: [{ day: "2026-12-01", entries: 0, campaigns: 0, onboarding: 5 }],
  };
  abortSignal.mockResolvedValueOnce({ data: partial, error: null });
  expect(await getAdminMarketplaceGrowth(7, now)).toMatchObject({
    totals: { entries: 0, campaigns: 0, onboarding: 5 },
  });
});

test.each([
  { rows: [...sample.rows, sample.rows[0]] },
  {
    rows: [
      ...sample.rows,
      { kind: "campaign", bucket: "raw_tag_example", count: 1 },
    ],
  },
  {
    rows: [
      ...sample.rows,
      { kind: "entry", bucket: "signup_submit", count: 1 },
    ],
  },
  { rows: [...sample.rows, { ...sample.rows[0], device_id: "example" }] },
  { rows: [sample.rows[0]] },
  { daily: [sample.daily[0], { ...sample.daily[1], day: "2026-12-08" }] },
  { daily: [sample.daily[0], { ...sample.daily[1], day: "2026-12-01" }] },
  { daily: [sample.daily[0], { ...sample.daily[1], onboarding: 0 }] },
])("rejects invalid or inconsistent snapshots %#", async (fields) => {
  abortSignal.mockResolvedValueOnce({
    data: { ...sample, ...fields },
    error: null,
  });
  expect(await getAdminMarketplaceGrowth(7, now)).toBeNull();
});

test("denies report reads before creating a service-role client", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  expect(await getAdminMarketplaceGrowth(7, now)).toBeNull();
  expect(createAdminClient).not.toHaveBeenCalled();
});
