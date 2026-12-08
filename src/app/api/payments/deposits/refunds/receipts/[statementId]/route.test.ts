/** @jest-environment node */

import { getCachedRoles } from "@/lib/cache/queries";
import { readDepositRefundPayment } from "@/lib/landlord/lease-deposit-refund-payment";
import { createClient } from "@/lib/supabase/server";
import { GET } from "./route";

jest.mock("@/lib/cache/queries", () => ({ getCachedRoles: jest.fn() }));
jest.mock("@/lib/landlord/lease-deposit-refund-payment", () => ({
  readDepositRefundPayment: jest.fn(),
}));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const actor = "9cd08e74-dc95-4134-8bc8-ead9c38e9a55";
const statement = "46817203-830a-4198-bc9f-11a05336b604";
const authorization = "40dd22cf-7dd5-4f3b-8dd1-ba91d57740e4";
const payment = {
  status: "confirmed" as const,
  statement_id: statement,
  lease_id: actor,
  authorization_id: authorization,
  unit_label: "Maple & <Court>",
  amount: 12325.25,
  currency: "KES" as const,
  receipt: "RF3456789Z",
  paid_on: "2026-12-08",
  reference: `DF-${authorization}`,
};
const request = (download = false) =>
  new Request(
    `https://example.test/api/payments/deposits/refunds/receipts/${statement}${download ? "?download=1" : ""}`,
  );
const context = { params: Promise.resolve({ statementId: statement }) };

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(createClient)
    .mockResolvedValue({
      auth: {
        getUser: async () => ({ data: { user: { id: actor } }, error: null }),
      },
    } as unknown as Awaited<ReturnType<typeof createClient>>);
  jest.mocked(getCachedRoles).mockResolvedValue({ roles: [], error: null });
});

test("a scoped recipient sees private escaped evidence and download headers", async () => {
  jest
    .mocked(readDepositRefundPayment)
    .mockResolvedValueOnce({ state: "ready", data: payment });
  const response = await GET(request(true), context);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("content-disposition")).toContain(
    "deposit-refund-46817203.html",
  );
  expect(response.headers.get("x-robots-tag")).toContain("noindex");
  expect(await response.text()).toContain("Maple &amp; &lt;Court&gt;");
  expect(readDepositRefundPayment).toHaveBeenCalledWith({
    actor,
    side: "tenant",
    statementId: statement,
  });
});

test("the related landlord can view original proof with the reversal warning", async () => {
  jest
    .mocked(getCachedRoles)
    .mockResolvedValue({
      roles: [{ role: "landlord", isVerified: true }],
      error: null,
    });
  jest
    .mocked(readDepositRefundPayment)
    .mockResolvedValueOnce({ state: "missing" })
    .mockResolvedValueOnce({
      state: "ready",
      data: { ...payment, status: "review" },
    });
  const response = await GET(request(), context);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain(
    "Historical receipt. A later payment update requires review.",
  );
  expect(readDepositRefundPayment).toHaveBeenLastCalledWith({
    actor,
    side: "landlord",
    statementId: statement,
  });
});

test("foreign and unconfirmed evidence have no receipt and database errors stay retryable", async () => {
  jest
    .mocked(readDepositRefundPayment)
    .mockResolvedValueOnce({ state: "missing" })
    .mockResolvedValueOnce({
      state: "ready",
      data: { ...payment, status: "review", receipt: null, paid_on: null },
    })
    .mockResolvedValueOnce({ state: "unavailable" });
  expect((await GET(request(), context)).status).toBe(404);
  expect((await GET(request(), context)).status).toBe(404);
  expect((await GET(request(), context)).status).toBe(503);
});
