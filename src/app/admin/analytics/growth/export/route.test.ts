/** @jest-environment node */

import { requireAdmin } from "@/lib/identity/require-admin";
import { getAdminMarketplaceGrowth } from "@/lib/services/admin-marketplace-growth";
import { GET } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/services/admin-marketplace-growth", () => ({
  getAdminMarketplaceGrowth: jest.fn(),
}));

const request = new Request(
  "https://localhost/admin/analytics/growth/export?days=7",
);
const admin = "ee116dc0-6cf7-4b15-9a98-a5062da86149";

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: admin, error: null });
});

test("denies export access before reading any report", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  const response = await GET(request);
  expect(response.status).toBe(403);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(getAdminMarketplaceGrowth).not.toHaveBeenCalled();
});

test("exports separate growth counts and checked breakdowns in a private CSV", async () => {
  jest.mocked(getAdminMarketplaceGrowth).mockResolvedValue({
    from: "2026-12-01",
    to: "2026-12-07",
    totals: { entries: 0, campaigns: 0, onboarding: 6 },
    rows: [{ kind: "onboarding", bucket: "signin_code_sent", count: 6 }],
    daily: [{ day: "2026-12-07", entries: 0, campaigns: 0, onboarding: 6 }],
  });
  const response = await GET(request);
  expect(response.status).toBe(200);
  expect(getAdminMarketplaceGrowth).toHaveBeenCalledWith(7);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("content-disposition")).toBe(
    'attachment; filename="mitasafi-growth-2026-12-01-to-2026-12-07.csv"',
  );
  expect((await response.text()).trim().split("\r\n")).toEqual([
    "start_date_eat,end_date_eat,date_eat,section,kind,bucket,count",
    "2026-12-01,2026-12-07,,breakdown,onboarding,signin_code_sent,6",
    "2026-12-01,2026-12-07,2026-12-07,daily,entry,,0",
    "2026-12-01,2026-12-07,2026-12-07,daily,campaign,,0",
    "2026-12-01,2026-12-07,2026-12-07,daily,onboarding,,6",
  ]);
});

test("keeps an unavailable response private", async () => {
  jest.mocked(getAdminMarketplaceGrowth).mockResolvedValue(null);
  const response = await GET(request);
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.text()).toBe(
    "Acquisition and onboarding report unavailable.",
  );
});
