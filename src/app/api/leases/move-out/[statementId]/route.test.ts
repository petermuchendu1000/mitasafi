/** @jest-environment node */

import { readMoveOutSettlements } from "@/lib/landlord/lease-move-out-report";
import { createClient } from "@/lib/supabase/server";
import { GET } from "./route";

jest.mock("@/lib/landlord/lease-move-out-report", () => ({
  readMoveOutSettlements: jest.fn(),
}));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const actor = "f01ff072-12e7-4481-9210-8f15e73dbf6e";
const lease = "859d0f2e-24b6-4564-8e96-624ba6030794";
const statementId = "98b7f501-d63d-485f-af48-e8d7a29f0dca";
const statement = {
  id: statementId,
  lease_id: lease,
  unit_label: "Snapshot & Court",
  ended_on: "2026-12-01",
  version: 2,
  status: "agreed" as const,
  held: 8500,
  currency: "KES",
  deductions: 500,
  return_amount: 8000,
  items: [
    {
      category: "repairs" as const,
      description: "<img src=test onerror=alert(1)>",
      amount: 500,
    },
  ],
  note: "<script>test note</script>",
  request_reason: null,
  published_at: "2026-12-08T22:10:00Z",
  decided_at: "2026-12-09T12:00:00+03:00",
};
const ready = {
  state: "ready" as const,
  data: {
    count: 1,
    rows: [
      {
        lease_id: lease,
        unit_label: "Current unit",
        ended_on: "2026-12-03",
        held: 8500,
        currency: "KES",
        can_publish: false,
        latest: statement,
      },
    ],
    history: [statement],
  },
};
const params = { params: Promise.resolve({ statementId }) };
const makeRequest = (suffix = "") =>
  new Request(
    `https://example.test/api/leases/move-out/${statementId}?lease=${lease}${suffix}`,
  );

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user: { id: actor } }, error: null }),
    },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
});

test("returns the authorized frozen statement with escaped notes and an exact standard download path", async () => {
  jest.mocked(readMoveOutSettlements).mockResolvedValueOnce(ready);
  const response = await GET(makeRequest(), params);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("content-security-policy")).toContain(
    "default-src 'none'",
  );
  const body = await response.text();
  expect(body).toContain("Snapshot &amp; Court");
  expect(body).not.toContain("Current unit");
  expect(body).toContain("9 December 2026");
  expect(body).toContain("KES 8,000");
  expect(body).toContain("Agreed refund");
  expect(body).toContain("&lt;script&gt;test note&lt;/script&gt;");
  expect(body).not.toContain("<img");
  expect(body).toContain(`?lease=${lease}&amp;download=1`);
});

test("allows the related landlord to download and denies unrelated actor and wrong version", async () => {
  jest
    .mocked(readMoveOutSettlements)
    .mockResolvedValueOnce({ state: "lease" })
    .mockResolvedValueOnce(ready);
  const good = await GET(makeRequest("&download=1"), params);
  expect(good.headers.get("content-disposition")).toContain(
    'attachment; filename="mitasafi-move-out-859d0f2e-v2.html"',
  );
  expect(readMoveOutSettlements).toHaveBeenLastCalledWith({
    actor,
    side: "landlord",
    leaseId: lease,
    page: 1,
  });

  jest.mocked(readMoveOutSettlements).mockResolvedValueOnce(ready);
  const wrong = await GET(makeRequest(), {
    params: Promise.resolve({ statementId: actor }),
  });
  expect(wrong.status).toBe(404);
  jest.mocked(readMoveOutSettlements).mockResolvedValue({ state: "lease" });
  const unrelated = await GET(makeRequest(), params);
  expect(unrelated.status).toBe(404);
  expect(await unrelated.text()).toBe("Statement unavailable.");
});
