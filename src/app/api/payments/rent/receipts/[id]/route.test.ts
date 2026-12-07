/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { GET } from "./route";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const actor = "2eb4ac1c-9124-487f-8c1e-1f3cedf32cf1";
const attempt = "6c41e495-9652-4d2a-bfe2-47e0a6624a43";
const confirmed = {
  attempt_id: attempt,
  bill_id: "bf378247-e6f2-4536-b02b-165770d66433",
  period_year: 2026,
  period_month: 11,
  amount: 1250.5,
  currency: "KES",
  receipt: "TST22ABCDE",
  paid_on: "2026-12-04",
};
const rpc = jest.fn();
const getUser = jest.fn();

function request(query = "", id = attempt) {
  return GET(
    new Request(
      `https://example.invalid/api/payments/rent/receipts/${id}${query}`,
    ),
    {
      params: Promise.resolve({ id }),
    },
  );
}

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  jest
    .mocked(createClient)
    .mockResolvedValue({ auth: { getUser } } as unknown as Awaited<
      ReturnType<typeof createClient>
    >);
  getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  rpc.mockResolvedValue({ data: confirmed, error: null });
});

test("displays the verified rent month, exact amount and M-Pesa evidence for the session actor", async () => {
  const response = await request("?actor=somebody-else");
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("x-robots-tag")).toContain("noindex");
  expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(rpc).toHaveBeenCalledWith("get_tenant_rent_payment_receipt", {
    p_actor_id: actor,
    p_attempt_id: attempt,
  });
  const page = await response.text();
  expect(page).toContain("KES 1,250.50");
  expect(page).toContain("November 2026");
  expect(page).toContain('datetime="2026-12-04"');
  expect(page).toContain(confirmed.receipt);
  expect(page).toContain(`/dashboard/rent/issues/${attempt}`);
  expect(page).not.toContain(actor);
  expect(page).not.toContain(confirmed.bill_id);
});

test("offers a self-contained download with a fixed filename format", async () => {
  const response = await request("?download=1");
  expect(response.headers.get("content-disposition")).toBe(
    'attachment; filename="mitasafi-rent-receipt-TST22ABCDE.html"',
  );
  const document = await response.text();
  expect(document).not.toContain("Download receipt");
  expect(document).not.toContain("Payment issue");
});

test("requires a session and rejects invalid IDs without querying private records", async () => {
  expect((await request("", "bad-id")).status).toBe(404);
  getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  expect((await request()).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
});

test("a missing, unverified, or unauthorized receipt shares one response", async () => {
  rpc.mockResolvedValueOnce({ data: null, error: null });
  const response = await request();
  expect(response.status).toBe(404);
  expect(await response.text()).toBe("Receipt unavailable.");
});

test.each([
  { attempt_id: "8c41e495-9652-4d2a-bfe2-47e0a6624a43" },
  { receipt: '<script>alert("bad")</script>' },
  { paid_on: "2026-02-31" },
])("refuses malformed or mismatched private evidence", async (overrides) => {
  rpc.mockResolvedValueOnce({
    data: { ...confirmed, ...overrides },
    error: null,
  });
  expect((await request()).status).toBe(503);
});
