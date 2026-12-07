/** @jest-environment node */

import { getLandlordAnalytics, getLandlordAnalyticsActor } from "../actions";
import { GET } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("../actions", () => ({
  ...jest.requireActual("../actions"),
  getLandlordAnalytics: jest.fn(),
  getLandlordAnalyticsActor: jest.fn(),
}));

const request = new Request(
  "https://localhost/dashboard/landlord/analytics/export?days=7&page=2&landlord_id=another-landlord",
);
const landlord = "ee116dc0-6cf7-4b15-9a98-a5062da86149";
const listing = "1e116dc0-6cf7-4b15-9a98-a5062da86149";
const reach = {
  listing_view: 21,
  save_intent: 4,
  share_intent: 4,
  inquiry_form_open: 6,
  application_form_open: 3,
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getLandlordAnalyticsActor).mockResolvedValue(landlord);
});

test("denies a caller without access before opening the report", async () => {
  jest.mocked(getLandlordAnalyticsActor).mockResolvedValue(null);
  const response = await GET(request);
  expect(response.status).toBe(403);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(getLandlordAnalytics).not.toHaveBeenCalled();
});

test("downloads private totals and scoped page with formula-safe listing labels", async () => {
  const activity = {
    inquiries: 5,
    applications: 4,
    rent_payments: 1,
    rent_received_kes: 5200.25,
  };
  jest.mocked(getLandlordAnalytics).mockResolvedValue({
    from: "2026-12-01",
    to: "2026-12-07",
    period: 7,
    page: 2,
    listing_total: 21,
    reach,
    totals: {
      ...activity,
      new: 1,
      reviewing: 1,
      shortlisted: 1,
      approved: 1,
      rejected: 0,
      withdrawn: 0,
      decision_samples: 0,
      decision_p50_seconds: null,
      decision_p90_seconds: null,
    },
    portfolio: {
      buildings: 1,
      listings: 21,
      active_listings: 4,
      units: 3,
      occupied: 2,
      vacant: 1,
      other: 0,
      active_leases: 2,
      expiring_30_days: 0,
    },
    daily: [{ day: "2026-12-07", ...activity, reach }],
    listings: [
      {
        id: listing,
        title: '\t＝SUM(2,3) "Rental"',
        status: "active",
        inquiries: 2,
        applications: 2,
        approved: 1,
        reach,
      },
    ],
  });
  const response = await GET(request);
  expect(response.status).toBe(200);
  expect(getLandlordAnalytics).toHaveBeenCalledWith(7, 2);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("content-disposition")).toBe(
    'attachment; filename="mitasafi-landlord-analytics-2026-12-01-to-2026-12-07-page-2.csv"',
  );
  const [heading, ...rows] = (await response.text()).trim().split("\r\n");
  expect(heading).toBe(
    "start_date_eat,end_date_eat,date_eat,section,listing_page,listing_id,listing_title,metric,value,unit",
  );
  expect(rows).toContain(
    `2026-12-01,2026-12-07,,listing,2,${listing},"' ＝SUM(2,3) ""Rental""",inquiries,2,count`,
  );
  expect(rows).toContain(
    "2026-12-01,2026-12-07,,portfolio,,,,live_leases_including_pending_signature,2,count",
  );
  expect(rows).toContain(
    "2026-12-01,2026-12-07,2026-12-07,daily,,,,rent_received_kes,5200.25,KES",
  );
  expect(rows).toContain(
    "2026-12-01,2026-12-07,2026-12-07,daily,,,,rent_payments_on_kes_units,1,count",
  );
});

test("returns unavailable without exposing private data", async () => {
  jest.mocked(getLandlordAnalytics).mockResolvedValue(null);
  const response = await GET(request);
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.text()).toBe("Analytics unavailable.");
});
