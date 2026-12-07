/** @jest-environment node */

import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { getProviderAnalytics, parseAnalyticsPeriod } from "./actions";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: jest.fn(),
  getCachedRoles: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const userId = "ee116dc0-6cf7-4b15-9a98-a5062da86149";
const serviceId = "1e116dc0-6cf7-4b15-9a98-a5062da86149";
const now = new Date("2026-12-06T21:01:00Z");
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));
const periodAmounts = {
  requests: 4,
  completed_jobs: 6,
  settled_payments: 2,
  gross_kes: 100.01,
  platform_fees_kes: 9.99,
  provider_credit_kes: 90.02,
  completed_payouts: 1,
  paid_out_kes: 70.12,
  social_clicks: 4,
};
const totals = {
  ...periodAmounts,
  responded: 2,
  response_samples: 1,
  response_p50_seconds: 65,
  response_p90_seconds: 65,
  cohort_completed: 2,
  cohort_current_completed: 1,
  cohort_open: 1,
  cohort_attention: 1,
  cohort_cancelled: 1,
};
const reach = {
  profile_view: 10,
  service_view: 6,
  request_form_open: 5,
  call_intent: 2,
  whatsapp_intent: 2,
};
const sample = {
  totals,
  reach,
  daily: [{ day: "2026-12-07", ...periodAmounts, reach }],
  services: [
    {
      service_id: serviceId,
      name: "Cleaning",
      requests: 2,
      responded: 1,
      cohort_completed: 1,
      completed_jobs: 4,
    },
  ],
  reviews: {
    count: 2,
    average: 4.5,
    distribution: [1, 2, 3, 4, 5].map((rating) => ({
      rating,
      count: rating >= 4 ? 1 : 0,
    })),
    dimensions: [{ dimension: "quality", count: 1, average: 4 }],
  },
  social: [{ platform: "website", count: 4 }],
};

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(getCachedRoles)
    .mockResolvedValue({
      roles: [{ role: "service_provider", isVerified: false }],
      error: null,
    });
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({
      user: { id: userId } as NonNullable<
        Awaited<ReturnType<typeof getCachedUser>>["user"]
      >,
      error: null,
    });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  abortSignal.mockResolvedValue({ data: sample, error: null });
});

test("loads only the signed-in provider report with inclusive Nairobi calendar dates", async () => {
  const report = await getProviderAnalytics(7, now);
  expect(rpc).toHaveBeenCalledWith("get_provider_marketplace_analytics", {
    p_actor_id: userId,
    p_start: "2026-12-01",
    p_end: "2026-12-07",
  });
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(report).toMatchObject({ totals, reach, services: sample.services });
  expect(report?.daily).toHaveLength(7);
  expect(report?.daily[0]).toMatchObject({
    day: "2026-12-01",
    requests: 0,
    provider_credit_kes: 0,
    reach: { profile_view: 0 },
  });
});

test("maps last months old links to bounded reports", () => {
  expect(parseAnalyticsPeriod(undefined, "3")).toBe(90);
  expect(parseAnalyticsPeriod(undefined, "6")).toBe(180);
  expect(parseAnalyticsPeriod("7", "6")).toBe(7);
  expect(parseAnalyticsPeriod(["90"], "9")).toBe(30);
});

test.each([
  { totals: { ...totals, cohort_completed: 5 } },
  { totals: { ...totals, cohort_current_completed: 2 } },
  { totals: { ...totals, response_p50_seconds: 90 } },
  { totals: { ...totals, gross_kes: 100 } },
  { totals: { ...totals, gross_kes: 100.001 } },
  { reach: { ...reach, profile_view: 1 } },
  { reach: { ...reach, person_id: "unexpected" } },
  { social: [{ platform: "other", count: 4 }] },
  { daily: [sample.daily[0], sample.daily[0]] },
  { daily: [{ ...sample.daily[0], day: "2026-12-08" }] },
  { services: [sample.services[0], sample.services[0]] },
  { reviews: { ...sample.reviews, count: 1 } },
])("rejects malformed or inconsistent aggregates %#", async (fields) => {
  abortSignal.mockResolvedValueOnce({
    data: { ...sample, ...fields },
    error: null,
  });
  expect(await getProviderAnalytics(7, now)).toBeNull();
});

test("does not look up any scoped report for actors without a provider role", async () => {
  jest
    .mocked(getCachedRoles)
    .mockResolvedValue({
      roles: [{ role: "landlord", isVerified: true }],
      error: null,
    });
  expect(await getProviderAnalytics(7, now)).toBeNull();
  expect(createAdminClient).not.toHaveBeenCalled();
});
