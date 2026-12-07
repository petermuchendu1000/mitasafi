/** @jest-environment node */

import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getLandlordAnalytics,
  parseLandlordAnalyticsFilters,
  type LandlordAnalytics,
} from "./actions";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/cache/queries", () => ({
  getCachedRoles: jest.fn(),
  getCachedUser: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const userId = "ee116dc0-6cf7-4b15-9a98-a5062da86149";
const listingId = "1e116dc0-6cf7-4b15-9a98-a5062da86149";
const now = new Date("2026-12-06T21:01:00Z");
const abortSignal = jest.fn();
const rpc = jest.fn(() => ({ abortSignal }));
const reach = {
  listing_view: 16,
  save_intent: 5,
  share_intent: 6,
  inquiry_form_open: 3,
  application_form_open: 1,
};
const activity = {
  inquiries: 13,
  applications: 7,
  rent_payments: 4,
  rent_received_kes: 50000.27,
};
const snapshot = {
  totals: {
    ...activity,
    new: 1,
    reviewing: 1,
    shortlisted: 1,
    approved: 2,
    rejected: 1,
    withdrawn: 1,
    decision_samples: 2,
    decision_p50_seconds: 70,
    decision_p90_seconds: 138,
  },
  reach,
  portfolio: {
    buildings: 2,
    listings: 21,
    active_listings: 10,
    units: 5,
    occupied: 2,
    vacant: 2,
    other: 1,
    active_leases: 3,
    expiring_30_days: 1,
  },
  daily: [{ day: "2026-12-07", ...activity, reach }],
  listings: [
    {
      id: listingId,
      title: "Rental",
      status: "active",
      inquiries: 1,
      applications: 2,
      approved: 1,
      reach: { ...reach, listing_view: 5 },
    },
  ],
  listing_total: 21,
  page: 2,
} satisfies Omit<LandlordAnalytics, "from" | "to" | "period">;

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(getCachedRoles)
    .mockResolvedValue({
      roles: [{ role: "landlord", isVerified: false }],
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
  abortSignal.mockResolvedValue({ data: snapshot, error: null });
});

test("uses the authenticated landlord and a bounded page in the Nairobi date window", async () => {
  const report = await getLandlordAnalytics(7, 2, now);
  expect(rpc).toHaveBeenCalledWith("get_landlord_marketplace_analytics", {
    p_actor_id: userId,
    p_start: "2026-12-01",
    p_end: "2026-12-07",
    p_page: 2,
  });
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(report).toMatchObject({
    page: 2,
    listing_total: 21,
    portfolio: snapshot.portfolio,
    totals: snapshot.totals,
  });
  expect(report?.daily).toHaveLength(7);
  expect(report?.daily[0]).toMatchObject({
    day: "2026-12-01",
    inquiries: 0,
    rent_received_kes: 0,
    reach: { listing_view: 0 },
  });
});

test("keeps portfolio totals on an out-of-range listing page", async () => {
  abortSignal.mockResolvedValueOnce({
    data: { ...snapshot, page: 4, listings: [] },
    error: null,
  });
  expect(await getLandlordAnalytics(30, 4, now)).toMatchObject({
    page: 4,
    listings: [],
    totals: snapshot.totals,
  });
});

test("normalizes settings without accepting arbitrary integers or arrays", () => {
  expect(parseLandlordAnalyticsFilters("180", "1000000")).toEqual({
    period: 180,
    page: 1000000,
  });
  expect(parseLandlordAnalyticsFilters(["90"], "1000001")).toEqual({
    period: 30,
    page: 1,
  });
  expect(parseLandlordAnalyticsFilters("7", "020")).toEqual({
    period: 7,
    page: 1,
  });
});

test.each([
  { totals: { ...snapshot.totals, approved: 3 } },
  { totals: { ...snapshot.totals, decision_p50_seconds: 150 } },
  { totals: { ...snapshot.totals, rent_received_kes: 50000.271 } },
  { portfolio: { ...snapshot.portfolio, occupied: 5 } },
  { portfolio: { ...snapshot.portfolio, listings: 5 } },
  { reach: { ...snapshot.reach, listing_view: 1 } },
  { listings: [] },
  { listings: [{ ...snapshot.listings[0], status: "unexpected" }] },
  { listings: [{ ...snapshot.listings[0], tenant_name: "unexpected" }] },
  { listings: [{ ...snapshot.listings[0], inquiries: 20 }] },
  { daily: [snapshot.daily[0], snapshot.daily[0]] },
  { daily: [{ ...snapshot.daily[0], day: "2026-12-08" }] },
])("rejects unexpected fields or unreconciled counts %#", async (fields) => {
  abortSignal.mockResolvedValueOnce({
    data: { ...snapshot, ...fields },
    error: null,
  });
  expect(await getLandlordAnalytics(7, 2, now)).toBeNull();
});

test("denies a session without an active landlord role before opening the privileged client", async () => {
  jest
    .mocked(getCachedRoles)
    .mockResolvedValue({
      roles: [{ role: "service_provider", isVerified: true }],
      error: null,
    });
  expect(await getLandlordAnalytics(7, 1, now)).toBeNull();
  expect(createAdminClient).not.toHaveBeenCalled();
});
