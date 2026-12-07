/** @jest-environment node */

import { GET, POST } from "./route";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/server", () => ({
  createClient: () => ({ auth: { getUser: mockGetUser } }),
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: mockRpc }),
}));

const mockGetUser = jest.fn();
const mockRpc = jest.fn();
const actor = "8e99eaa7-dee5-4ba4-bd54-d38febe5685c";
const leaseId = "db71f7ec-91d1-4688-99e3-b134b13f518c";
const attemptId = "757e763a-e043-42a4-9f3e-74e842653ef3";
const providerId = "b55e17b3-fa32-4d80-ae98-2452e532da49";
const channelId = "55eb6c91-2042-48e3-aa9b-6d63cf71559b";
const reference = "RB23456789AB";
const phone = "254712340987";
const amount = 8400.25;
const origin = "https://app.example.invalid";
const endpoint = `${origin}/api/payments/rent`;
const payload = {
  leaseId,
  period: "2026-12",
  amount,
  phoneNumber: "0712340987",
};
const env = process.env;
const quote = {
  amount,
  attempt_id: attemptId,
  attempt_amount: amount,
  channel_id: channelId,
  merchant_reference: reference,
  currency: "KES",
  period_year: 2026,
  period_month: 12,
};

function paymentRequest(browserOrigin = origin) {
  return new Request(endpoint, {
    method: "POST",
    headers: { origin: browserOrigin, "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

beforeEach(() => {
  mockGetUser.mockReset().mockResolvedValue({ data: { user: { id: actor } } });
  mockRpc.mockReset();
  process.env = {
    ...env,
    PALPLUSS_MODE: "test",
    PALPLUSS_API_KEY: "pp_test_fixture",
    PALPLUSS_WEBHOOK_SECRET: `whsec_${Buffer.alloc(32, 1).toString("base64")}`,
    PALPLUSS_CALLBACK_URL: `${origin}/api/payments/palpluss/webhook`,
  };
  jest
    .spyOn(global, "fetch")
    .mockRejectedValue(new Error("Unmocked provider call"));
});

afterEach(() => {
  process.env = env;
  jest.restoreAllMocks();
});

test("the verified tenant can initiate one prompt on the reserved landlord channel", async () => {
  mockRpc
    .mockResolvedValueOnce({ data: { ...quote, outcome: "created", phone } })
    .mockResolvedValueOnce({ data: { outcome: "bound" } })
    .mockResolvedValueOnce({
      data: { ...quote, outcome: "available", status: "pending" },
    })
    .mockResolvedValueOnce({ data: { ...quote, outcome: "existing" } })
    .mockResolvedValueOnce({
      data: { ...quote, outcome: "available", status: "pending" },
    });
  jest
    .mocked(fetch)
    .mockResolvedValueOnce(
      Response.json({ success: true, data: { mode: "test", livemode: false } }),
    )
    .mockResolvedValueOnce(
      Response.json({
        success: true,
        livemode: false,
        data: {
          transactionId: providerId,
          channelId,
          phone,
          amount,
          currency: "KES",
          accountReference: reference,
          type: "STK",
          status: "PENDING",
        },
      }),
    );

  const first = await POST(paymentRequest());
  const retry = await POST(paymentRequest());
  expect(first.status).toBe(200);
  expect(retry.status).toBe(200);
  expect(first.headers.get("cache-control")).toBe("private, no-store");
  expect(await first.json()).toEqual({
    success: true,
    quote: { leaseId, period: "2026-12", amount, currency: "KES" },
    attempt: {
      id: attemptId,
      status: "pending",
      period: "2026-12",
      amount,
      receipt: null,
    },
  });
  expect(mockRpc).toHaveBeenNthCalledWith(1, "prepare_tenant_rent_payment", {
    p_actor_id: actor,
    p_lease_id: leaseId,
    p_period_year: 2026,
    p_period_month: 12,
    p_expected_amount: amount,
    p_phone: phone,
  });
  expect(mockRpc).toHaveBeenNthCalledWith(2, "bind_tenant_rent_payment", {
    p_attempt_id: attemptId,
    p_provider_transaction_id: providerId,
    p_merchant_reference: reference,
    p_channel_id: channelId,
    p_amount: amount,
    p_currency: "KES",
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  const [, options] = jest.mocked(fetch).mock.calls[1];
  expect(options?.method).toBe("POST");
  expect(JSON.parse(String(options?.body))).toMatchObject({
    channelId,
    amount,
    phone,
  });
});

test("a cross-origin request or missing session cannot reach the payment ledger", async () => {
  expect(
    (await POST(paymentRequest("https://other.example.invalid"))).status,
  ).toBe(403);
  mockGetUser.mockResolvedValueOnce({ data: { user: null } });
  expect((await POST(paymentRequest())).status).toBe(401);
  expect(mockRpc).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

test("a stale payment quote stops before Palpluss sends a prompt", async () => {
  mockRpc.mockResolvedValueOnce({ data: { outcome: "price_changed" } });
  expect((await POST(paymentRequest())).status).toBe(409);
  expect(fetch).not.toHaveBeenCalled();
});

test("a confirmed receipt comes from the signed-in tenant’s private ledger", async () => {
  mockRpc.mockResolvedValueOnce({
    data: {
      ...quote,
      outcome: "already_paid",
      amount: 0,
      status: "paid",
      receipt: "TESTAB1234",
    },
  });
  const response = await GET(new Request(`${endpoint}?leaseId=${leaseId}`));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    quote: null,
    attempt: { amount, status: "confirmed", receipt: "TESTAB1234" },
  });
  expect(mockRpc).toHaveBeenCalledWith("get_tenant_rent_checkout", {
    p_actor_id: actor,
    p_lease_id: leaseId,
  });
  expect(fetch).not.toHaveBeenCalled();
});
