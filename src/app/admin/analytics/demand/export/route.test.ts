/** @jest-environment node */

import { requireAdmin } from "@/lib/identity/require-admin";
import { getAdminMarketplaceDemand } from "@/lib/services/admin-marketplace-demand";
import { GET } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/services/admin-marketplace-demand", () => ({
  ...jest.requireActual("@/lib/services/admin-marketplace-demand"),
  getAdminMarketplaceDemand: jest.fn(),
}));

const request = new Request(
  "https://localhost/admin/analytics/demand/export?days=7&market=rentals&axis=area_category",
);
const admin = "ee116dc0-6cf7-4b15-9a98-a5062da86149";

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: admin, error: null });
});

test("refuses to query or export data without admin permission", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  const result = await GET(request);
  expect(result.status).toBe(403);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(getAdminMarketplaceDemand).not.toHaveBeenCalled();
});

test("downloads every breakdown group and all three outcomes as private CSV", async () => {
  const counts = { matches: 1, no_matches: 2, unavailable: 3 };
  jest.mocked(getAdminMarketplaceDemand).mockResolvedValue({
    from: "2026-12-01",
    to: "2026-12-07",
    market: "rentals",
    axis: "area_category",
    totals: counts,
    rows: [{ bucket: "any:apartment", ...counts }],
    daily: [{ day: "2026-12-06", ...counts }],
  });
  const result = await GET(request);
  expect(getAdminMarketplaceDemand).toHaveBeenCalledWith(
    7,
    "rentals",
    "area_category",
  );
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(result.headers.get("x-content-type-options")).toBe("nosniff");
  expect(result.headers.get("content-disposition")).toBe(
    'attachment; filename="mitasafi-demand-rentals-area_category-2026-12-01-to-2026-12-07.csv"',
  );
  expect((await result.text()).trim().split("\r\n")).toEqual([
    "start_date_eat,end_date_eat,date_eat,market,axis,section,bucket,matches,no_matches,unavailable",
    "2026-12-01,2026-12-07,,rentals,area_category,total,,1,2,3",
    "2026-12-01,2026-12-07,,rentals,area_category,breakdown,any:apartment,1,2,3",
    "2026-12-01,2026-12-07,2026-12-06,rentals,area_category,daily,,1,2,3",
  ]);
});

test("uses a private unavailable response without exposing backend details", async () => {
  jest.mocked(getAdminMarketplaceDemand).mockResolvedValue(null);
  const result = await GET(request);
  expect(result.status).toBe(503);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(await result.text()).toBe("Search demand report unavailable.");
});
