/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { GET } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const leaseId = "3f92bd4a-46e3-42d0-8646-3f31ac45ef98";
const payer = "e041bf7e-1221-4d67-919f-21e4526f79cd";
const evidence = {
  lease_id: leaseId,
  unit_label: '<script>Unit & "13"</script>',
  amount: 25_000.55,
  currency: "KES",
  paid_on: "2026-12-08",
  receipt: "A12C3DEF45",
  phone: "fixture-private-phone",
};
const getUser = jest.fn();
const rpc = jest.fn();
const abortSignal = jest.fn();

function read(download = false, id = leaseId) {
  const url = `https://example.invalid/api/payments/deposits/receipts/${id}${download ? "?download=1" : ""}`;
  return GET(new Request(url), { params: Promise.resolve({ leaseId: id }) });
}

beforeEach(() => {
  jest.resetAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: payer } }, error: null });
  rpc.mockReturnValue({ abortSignal });
  abortSignal.mockResolvedValue({ data: evidence, error: null });
  jest
    .mocked(createClient)
    .mockResolvedValue({ auth: { getUser } } as unknown as Awaited<
      ReturnType<typeof createClient>
    >);
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

test("serves the verified private security deposit receipt and safely escapes the unit label", async () => {
  const response = await read();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("private, no-store");
  expect(response.headers.get("content-security-policy")).toContain(
    "default-src 'none'",
  );
  expect(rpc).toHaveBeenCalledWith("get_lease_deposit_receipt", {
    p_actor_id: payer,
    p_lease_id: leaseId,
  });
  const html = await response.text();
  expect(html).toContain("Security deposit receipt");
  expect(html).toContain("KES 25,000.55");
  expect(html).toContain("A12C3DEF45");
  expect(html).toContain('datetime="2026-12-08"');
  expect(html).toContain(
    "&lt;script&gt;Unit &amp; &quot;13&quot;&lt;/script&gt;",
  );
  expect(html).not.toMatch(/<script>|fixture-private-phone|Billing month/);
});

test("requires valid entitlement and emits a private printable attachment when requested", async () => {
  getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  expect((await read()).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
  abortSignal.mockResolvedValueOnce({ data: null, error: null });
  expect((await read()).status).toBe(404);
  abortSignal.mockResolvedValueOnce({
    data: { ...evidence, lease_id: payer },
    error: null,
  });
  expect((await read()).status).toBe(503);
  const download = await read(true, leaseId.toUpperCase());
  expect(download.headers.get("content-disposition")).toBe(
    'attachment; filename="mitasafi-deposit-receipt-3f92bd4a.html"',
  );
  expect(await download.text()).not.toContain('href="?download=1"');
});
