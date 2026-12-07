/** @jest-environment node */

import { requireAdmin } from "@/lib/identity/require-admin";
import { getAdminMarketplaceEngagement } from "@/lib/services/admin-marketplace-engagement";
import {
  getAdminMarketplaceSignals,
  type MarketplaceSignals,
} from "@/lib/services/admin-marketplace-signals";
import { GET } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/services/admin-marketplace-engagement", () => ({
  getAdminMarketplaceEngagement: jest.fn(),
}));
jest.mock("@/lib/services/admin-marketplace-signals", () => ({
  ...jest.requireActual("@/lib/services/admin-marketplace-signals"),
  getAdminMarketplaceSignals: jest.fn(),
}));

const request = new Request(
  "https://localhost/admin/analytics/collection/export?days=7",
);
const engagementRequest = new Request(
  `${request.url}&report=engagement&metric=intentional&surface=rentals`,
);
const actor = "ee116dc0-6cf7-4b15-9a98-a5062da86149";

beforeEach(() => jest.clearAllMocks());

test("denies download before accessing reports without admin permission", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Denied" });
  expect((await GET(request)).status).toBe(403);
  expect((await GET(engagementRequest)).status).toBe(403);
  expect(getAdminMarketplaceSignals).not.toHaveBeenCalled();
  expect(getAdminMarketplaceEngagement).not.toHaveBeenCalled();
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

test("downloads both device and weekday-hour aggregates without adding their totals", async () => {
  jest.mocked(requireAdmin).mockResolvedValue({ userId: actor, error: null });
  const week = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  week[4][20] = 6;
  jest.mocked(getAdminMarketplaceEngagement).mockResolvedValue({
    from: "2026-12-01",
    to: "2026-12-07",
    total: 6,
    unsegmented: 2,
    daysWithActivity: 1,
    peakHour: { hour: 20, count: 6, ties: 1 },
    devices: { phone: 5, tablet: 0, desktop: 0, unknown: 1 },
    week,
  });

  const response = await GET(engagementRequest);
  expect(getAdminMarketplaceEngagement).toHaveBeenCalledWith(
    7,
    "intentional",
    "rentals",
  );
  expect(getAdminMarketplaceSignals).not.toHaveBeenCalled();
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("content-disposition")).toBe(
    'attachment; filename="mitasafi-engagement-2026-12-01-to-2026-12-07.csv"',
  );

  const [header, ...rows] = (await response.text()).trimEnd().split("\r\n");
  expect(header.split(",")).toHaveLength(9);
  expect(rows).toHaveLength(173);
  expect(rows.every((row) => row.split(",").length === 9)).toBe(true);
  expect(rows).toContain(
    "2026-12-01,2026-12-07,intentional,rentals,hour,5,20,,6",
  );
  expect(rows).toContain(
    "2026-12-01,2026-12-07,intentional,rentals,device,,,phone,5",
  );
  expect(rows).toContain(
    "2026-12-01,2026-12-07,intentional,rentals,daily_only,,,,2",
  );
});
