/** @jest-environment node */

import { getProviderAnalytics, getProviderAnalyticsActor } from "../actions";
import { GET } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("../actions", () => ({
  ...jest.requireActual("../actions"),
  getProviderAnalyticsActor: jest.fn(),
  getProviderAnalytics: jest.fn(),
}));

const request = new Request(
  "https://localhost/dashboard/provider/analytics/export?days=7&provider_id=another-provider",
);
const actor = "ee116dc0-6cf7-4b15-9a98-a5062da86149";
const serviceId = "1e116dc0-6cf7-4b15-9a98-a5062da86149";

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getProviderAnalyticsActor).mockResolvedValue(actor);
});

test("denies downloads without the active provider gate before reading analytics", async () => {
  jest.mocked(getProviderAnalyticsActor).mockResolvedValue(null);
  const response = await GET(request);
  expect(response.status).toBe(403);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(getProviderAnalytics).not.toHaveBeenCalled();
});

test("exports separate private aggregates and protects formula-like service titles", async () => {
  jest.mocked(getProviderAnalytics).mockResolvedValue({
    from: "2026-12-01",
    to: "2026-12-07",
    period: 7,
    totals: {
      requests: 4,
      responded: 2,
      response_samples: 0,
      response_p50_seconds: null,
      response_p90_seconds: null,
      cohort_completed: 0,
      cohort_current_completed: 0,
      cohort_open: 4,
      cohort_attention: 0,
      cohort_cancelled: 0,
      completed_jobs: 0,
      settled_payments: 0,
      gross_kes: 0,
      platform_fees_kes: 0,
      provider_credit_kes: 0,
      completed_payouts: 0,
      paid_out_kes: 0,
      social_clicks: 0,
    },
    reach: {
      profile_view: 2,
      service_view: 0,
      request_form_open: 0,
      call_intent: 0,
      whatsapp_intent: 0,
    },
    daily: [],
    services: [
      {
        service_id: serviceId,
        name: '\t=SUM(2,3) "Example"',
        requests: 4,
        responded: 2,
        cohort_completed: 0,
        completed_jobs: 0,
      },
    ],
    reviews: { count: 0, average: null, distribution: [], dimensions: [] },
    social: [],
  });
  const response = await GET(request);
  expect(getProviderAnalytics).toHaveBeenCalledWith(7);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("content-disposition")).toBe(
    'attachment; filename="mitasafi-provider-analytics-2026-12-01-to-2026-12-07.csv"',
  );
  const rows = (await response.text()).trim().split("\r\n");
  expect(rows[0]).toBe(
    "start_date_eat,end_date_eat,date_eat,section,group_key,group_label,metric,value,unit",
  );
  expect(rows).toContain(
    `2026-12-01,2026-12-07,,service,${serviceId},"' =SUM(2,3) ""Example""",requests,4,count`,
  );
  expect(rows).toContain(
    "2026-12-01,2026-12-07,,totals,,,response_p90_seconds,,seconds",
  );
  expect(rows).toContain("2026-12-01,2026-12-07,,reach,,,profile_view,2,count");
});

test("returns a private unavailable response on aggregation failure", async () => {
  jest.mocked(getProviderAnalytics).mockResolvedValue(null);
  const response = await GET(request);
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.text()).toBe("Analytics unavailable.");
});
