/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { GET } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const invoiceId = "3f92bd4a-46e3-42d0-8646-3f31ac45ef98";
const actor = "e041bf7e-1221-4d67-919f-21e4526f79cd";
const proof = {
  invoice_id: invoiceId,
  lease_id: "c84abcc4-51c5-449c-bba3-6498386f43fb",
  unit_label: '<script>unit & "13"</script>',
  category: "electricity",
  period: "2026-11",
  amount: 2_475.75,
  currency: "KES",
  paid_on: "2026-12-01",
  receipt: "A12C3DEF45",
  phone: "fixture-private-phone",
};
const rpc = jest.fn();
const abortSignal = jest.fn();
const getUser = jest.fn();

function read(query = "", id = invoiceId) {
  const request = new Request(
    `https://example.invalid/api/payments/utilities/receipts/${id}${query}`,
  );
  return GET(request, { params: Promise.resolve({ invoiceId: id }) });
}

beforeEach(() => {
  jest.resetAllMocks();
  rpc.mockReturnValue({ abortSignal });
  abortSignal.mockResolvedValue({ data: proof, error: null });
  getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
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
});

test("shows a private utility receipt with exact amount, date and safe owned presentation", async () => {
  const response = await read();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("private, no-store");
  expect(response.headers.get("content-security-policy")).toContain(
    "default-src 'none'",
  );
  expect(rpc).toHaveBeenCalledWith("get_utility_receipt", {
    p_actor_id: actor,
    p_invoice_id: invoiceId,
  });
  const html = await response.text();
  expect(html).toContain("Utility payment receipt");
  expect(html).toContain("Electricity");
  expect(html).toContain("November 2026");
  expect(html).toContain("KES 2,475.75");
  expect(html).toContain("A12C3DEF45");
  expect(html).toContain(
    "&lt;script&gt;unit &amp; &quot;13&quot;&lt;/script&gt;",
  );
  expect(html).not.toContain("fixture-private-phone");
  expect(html).not.toContain("<script>");
  expect(html).toContain('href="?download=1"');
});

test("downloads the same document without an exposed raw reference in the filename", async () => {
  const response = await read("?download=1", invoiceId.toUpperCase());
  expect(response.status).toBe(200);
  expect(response.headers.get("content-disposition")).toBe(
    'attachment; filename="mitasafi-utility-receipt-3f92bd4a.html"',
  );
  expect(await response.text()).not.toContain('href="?download=1"');
});

test("requires authentication, exact scope and valid receipt evidence", async () => {
  getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  expect((await read()).status).toBe(401);
  expect((await read("", "bad-id")).status).toBe(404);
  expect(rpc).not.toHaveBeenCalled();
  abortSignal.mockResolvedValueOnce({ data: null, error: null });
  expect((await read()).status).toBe(404);
  abortSignal.mockResolvedValueOnce({
    data: { ...proof, invoice_id: actor },
    error: null,
  });
  expect((await read()).status).toBe(503);
  abortSignal.mockResolvedValueOnce({
    data: { ...proof, receipt: "missing" },
    error: null,
  });
  expect((await read()).status).toBe(503);
});
