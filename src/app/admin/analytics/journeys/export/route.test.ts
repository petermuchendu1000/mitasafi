/** @jest-environment node */

import { requireAdmin } from "@/lib/identity/require-admin";
import { getAdminMarketplaceJourney } from "@/lib/services/admin-marketplace-journey";
import { GET } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/services/admin-marketplace-journey", () => ({
  getAdminMarketplaceJourney: jest.fn(),
}));

const request = new Request(
  "https://localhost/admin/analytics/journeys/export?days=7",
);
const admin = "ee116dc0-6cf7-4b15-9a98-a5062da86149";

beforeEach(() => jest.clearAllMocks());

test("denies export before reading report data", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  const response = await GET(request);
  expect(response.status).toBe(403);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(getAdminMarketplaceJourney).not.toHaveBeenCalled();
});

test("downloads only approved dimensions and counts with private headers", async () => {
  jest.mocked(requireAdmin).mockResolvedValue({ userId: admin, error: null });
  jest.mocked(getAdminMarketplaceJourney).mockResolvedValue({
    from: "2026-12-01",
    to: "2026-12-07",
    views: 0,
    activeSeconds: 30,
    rows: [
      {
        surface: "services",
        kind: "active",
        bucket: "browser",
        samples: 1,
        units: 30,
      },
    ],
    daily: [{ day: "2026-12-07", views: 0, active_seconds: 30 }],
  });

  const response = await GET(request);
  expect(getAdminMarketplaceJourney).toHaveBeenCalledWith(7);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
  expect(response.headers.get("content-disposition")).toBe(
    'attachment; filename="mitasafi-journeys-2026-12-01-to-2026-12-07.csv"',
  );
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect((await response.text()).trim().split("\r\n")).toEqual([
    "start_date_eat,end_date_eat,date_eat,record_type,page_group,kind,bucket,samples,units",
    "2026-12-01,2026-12-07,,breakdown,services,active,browser,1,30",
    "2026-12-01,2026-12-07,2026-12-07,daily,,page_views,,0,0",
    "2026-12-01,2026-12-07,2026-12-07,daily,,active_seconds,,,30",
  ]);
});

test("handles unavailable data without exposing details", async () => {
  jest.mocked(requireAdmin).mockResolvedValue({ userId: admin, error: null });
  jest.mocked(getAdminMarketplaceJourney).mockResolvedValue(null);
  const response = await GET(request);
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.text()).toBe("Journey report unavailable.");
});
