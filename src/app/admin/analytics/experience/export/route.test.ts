/** @jest-environment node */

import { requireAdmin } from "@/lib/identity/require-admin";
import { getAdminMarketplaceExperience } from "@/lib/services/admin-marketplace-experience";
import { GET } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/services/admin-marketplace-experience", () => ({
  ...jest.requireActual("@/lib/services/admin-marketplace-experience"),
  getAdminMarketplaceExperience: jest.fn(),
}));

const request = new Request(
  "https://localhost/admin/analytics/experience/export?days=7&device=phone",
);
const admin = "ee116dc0-6cf7-4b15-9a98-a5062da86149";

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: admin, error: null });
});

test("refuses to export data without admin permission", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  const result = await GET(request);
  expect(result.status).toBe(403);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(getAdminMarketplaceExperience).not.toHaveBeenCalled();
});

test("labels device-scoped details and all-device coverage distinctly in download", async () => {
  const counts = { baseline: 1, journey: 2, demand: 3, experience: 4 };
  jest.mocked(getAdminMarketplaceExperience).mockResolvedValue({
    from: "2026-12-01",
    to: "2026-12-07",
    device: "phone",
    coverage: counts,
    rows: [
      { surface: "service_browse", metric: "inp", bucket: "good", count: 1 },
    ],
    daily: [{ day: "2026-12-06", ...counts }],
  });
  const result = await GET(request);
  expect(getAdminMarketplaceExperience).toHaveBeenCalledWith(7, "phone");
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(result.headers.get("content-disposition")).toBe(
    'attachment; filename="mitasafi-experience-phone-2026-12-01-to-2026-12-07.csv"',
  );
  expect((await result.text()).trim().split("\r\n")).toEqual([
    "start_date_eat,end_date_eat,date_eat,section,device,page_group,metric,bucket,observations",
    "2026-12-01,2026-12-07,,experience,phone,service_browse,inp,good,1",
    "2026-12-01,2026-12-07,2026-12-06,coverage,all,,baseline,,1",
    "2026-12-01,2026-12-07,2026-12-06,coverage,all,,journey,,2",
    "2026-12-01,2026-12-07,2026-12-06,coverage,all,,demand,,3",
    "2026-12-01,2026-12-07,2026-12-06,coverage,all,,experience,,4",
  ]);
});

test("uses a private unavailable response if the report fails", async () => {
  jest.mocked(getAdminMarketplaceExperience).mockResolvedValue(null);
  const result = await GET(request);
  expect(result.status).toBe(503);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  expect(await result.text()).toBe("Site experience report unavailable.");
});
