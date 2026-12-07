/** @jest-environment node */

import { requireAdmin } from "@/lib/identity/require-admin";
import {
  getAdminMarketplaceSignals,
  type MarketplaceSignals,
} from "@/lib/services/admin-marketplace-signals";
import { GET } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/services/admin-marketplace-signals", () => ({
  ...jest.requireActual("@/lib/services/admin-marketplace-signals"),
  getAdminMarketplaceSignals: jest.fn(),
}));

const request = new Request(
  "https://localhost/admin/analytics/collection/export?days=7",
);
const actor = "ee116dc0-6cf7-4b15-9a98-a5062da86149";

beforeEach(() => jest.clearAllMocks());

test("denies download before accessing reports without admin permission", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  expect((await GET(request)).status).toBe(403);
  expect(getAdminMarketplaceSignals).not.toHaveBeenCalled();
});

test("serves the selected period as private aggregate CSV", async () => {
  jest.mocked(requireAdmin).mockResolvedValue({ userId: actor, error: null });
  jest.mocked(getAdminMarketplaceSignals).mockResolvedValue({
    data: {
      from: "2026-12-01",
      to: "2026-12-07",
      days: [],
      interactionRows: [
        {
          day: "2026-12-07",
          surface: "rentals",
          event: "search_empty",
          count: 6,
        },
      ],
    } as unknown as MarketplaceSignals,
    error: null,
  });
  const response = await GET(request);
  expect(getAdminMarketplaceSignals).toHaveBeenCalledWith(7);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("content-disposition")).toMatch(/^attachment;/);
  expect(await response.text()).toBe(
    "date_eat,source,page_group,event,count\r\n2026-12-07,interaction,rentals,search_empty,6\r\n",
  );
});
