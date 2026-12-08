/** @jest-environment node */

import { getPalplussCollectionConfig } from "@/lib/payments/palpluss";
import { recoverPalplussRent } from "@/lib/payments/palpluss-rent";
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
const billId = "3f92bd4a-46e3-42d0-8646-3f31ac45ef98";
const planId = "512d166e-4cd7-4934-9285-7349a44b6f3e";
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
const successResponse = {
  transactionId: providerId,
  channelId,
  phone,
  amount,
  currency: "KES",
  accountReference: reference,
  type: "STK",
  status: "SUCCESS",
  mpesaReceipt: "A1B2C3D4E5",
};

function paymentRequest(
  browserOrigin = origin,
  fields: Record<string, unknown> = {},
) {
  return new Request(endpoint, {
    method: "POST",
    headers: { origin: browserOrigin, "content-type": "application/json" },
    body: JSON.stringify({ ...payload, ...fields }),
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

function liveConfig() {
  process.env.PALPLUSS_MODE = "live";
  process.env.PALPLUSS_API_KEY = "pp_live_fixture";
  return getPalplussCollectionConfig()!;
}

test("does not bind simulated success returned from a live payment start", async () => {
  liveConfig();
  mockRpc
    .mockResolvedValueOnce({ data: { ...quote, outcome: "created", phone } })
    .mockResolvedValueOnce({
      data: { ...quote, outcome: "available", status: "initiating" },
    });
  jest.mocked(fetch).mockResolvedValueOnce(
    Response.json({
      success: true,
      livemode: true,
      data: { ...successResponse, mpesaReceipt: " testAB1234 " },
    }),
  );

  const response = await POST(paymentRequest());
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    attempt: { status: "starting", receipt: null },
  });
  expect(mockRpc.mock.calls.map(([name]) => name)).toEqual([
    "prepare_tenant_rent_payment",
    "get_tenant_rent_bill_checkout",
  ]);
});

test.each([
  ["simulated receipt", { mpesaReceipt: " testAB1234 " }],
  ["different amount", { amount: amount + 1 }],
])("does not reconcile a live lookup with a %s", async (_, overrides) => {
  const config = liveConfig();
  mockRpc.mockResolvedValueOnce({
    data: [{ ...quote, provider_transaction_id: providerId }],
  });
  jest.mocked(fetch).mockResolvedValueOnce(
    Response.json({
      success: true,
      livemode: true,
      data: { ...successResponse, ...overrides },
    }),
  );

  expect(await recoverPalplussRent(config)).toEqual({
    checked: 1,
    reconciled: 0,
  });
  expect(mockRpc).toHaveBeenCalledTimes(1);
});

test.each([
  ["mismatch", 0],
  ["unavailable", 0],
  ["posted", 1],
])(
  "counts a ledger outcome of %s as %i reconciled",
  async (outcome, reconciled) => {
    const config = liveConfig();
    mockRpc
      .mockResolvedValueOnce({
        data: [{ ...quote, provider_transaction_id: providerId }],
      })
      .mockReturnValueOnce({
        abortSignal: jest.fn().mockResolvedValue({ data: { outcome } }),
      });
    jest
      .mocked(fetch)
      .mockResolvedValueOnce(
        Response.json({ success: true, livemode: true, data: successResponse }),
      );

    expect(await recoverPalplussRent(config)).toEqual({
      checked: 1,
      reconciled,
    });
    expect(mockRpc).toHaveBeenNthCalledWith(
      2,
      "apply_tenant_rent_payment",
      expect.objectContaining({ p_provider_transaction_id: providerId }),
    );
  },
);

test.each([undefined, planId])(
  "charges only the reserved amount for plan %s",
  async (scheduleId) => {
    const chosen = 2_500.05;
    const scheduled = scheduleId && {
      id: scheduleId,
      amount: chosen,
      due_on: "2026-12-18",
    };
    mockRpc.mockResolvedValueOnce({
      data: {
        ...quote,
        bill_id: billId,
        outcome: "created",
        requested_amount: chosen,
        attempt_amount: chosen,
        phone,
      },
    });
    mockRpc.mockResolvedValueOnce({ data: { outcome: "bound" } });
    mockRpc.mockResolvedValueOnce({
      data: {
        ...quote,
        bill_id: billId,
        outcome: "available",
        attempt_amount: chosen,
        status: "pending",
        allow_partial_payment: !scheduleId,
        ...(scheduled && { plan: scheduled }),
      },
    });
    jest
      .mocked(fetch)
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          data: { mode: "test", livemode: false },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          livemode: false,
          data: {
            transactionId: providerId,
            channelId,
            phone,
            amount: chosen,
            currency: "KES",
            accountReference: reference,
            type: "STK",
            status: "PENDING",
          },
        }),
      );

    const response = await POST(
      paymentRequest(origin, {
        amount: chosen,
        billId,
        expectedBalance: amount,
        planId: scheduleId,
      }),
    );
    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenNthCalledWith(
      1,
      scheduleId
        ? "prepare_tenant_rent_plan_payment"
        : "prepare_tenant_rent_bill_payment",
      {
        p_actor_id: actor,
        p_bill_id: billId,
        p_lease_id: leaseId,
        p_period_year: 2026,
        p_period_month: 12,
        p_expected_balance: amount,
        p_amount: chosen,
        p_phone: phone,
        ...(scheduleId && { p_plan_id: scheduleId }),
      },
    );
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      JSON.parse(String(jest.mocked(fetch).mock.calls[1][1]?.body)),
    ).toMatchObject({ amount: chosen });
    expect(await response.json()).toMatchObject({
      quote: {
        amount,
        billId,
        allowPartialPayment: !scheduleId,
        ...(scheduleId && {
          plan: { id: scheduleId, amount: chosen, dueOn: "2026-12-18" },
        }),
      },
      attempt: { amount: chosen, status: "pending" },
    });
  },
);

test("rejects a partial request missing its bill or balance and never sends the prompt", async () => {
  expect((await POST(paymentRequest(origin, { billId }))).status).toBe(400);
  expect((await POST(paymentRequest(origin, { planId }))).status).toBe(400);
  expect(
    (await POST(paymentRequest(origin, { expectedBalance: amount }))).status,
  ).toBe(400);
  expect(mockRpc).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

test.each([
  "price_changed",
  "partial_not_allowed",
  "unsupported_amount",
  "plan_changed",
])(
  "treats %s as a quote rejection before sending a payment prompt",
  async (outcome) => {
    mockRpc.mockResolvedValueOnce({ data: { outcome } });
    expect(
      (
        await POST(
          paymentRequest(origin, {
            amount: 505.5,
            billId,
            expectedBalance: amount,
          }),
        )
      ).status,
    ).toBe(409);
    expect(fetch).not.toHaveBeenCalled();
  },
);

test("never sends a different amount from the one reserved in the database", async () => {
  mockRpc.mockResolvedValueOnce({
    data: {
      ...quote,
      outcome: "created",
      requested_amount: 700,
      attempt_amount: 700,
    },
  });
  expect(
    (
      await POST(
        paymentRequest(origin, {
          amount: 500,
          billId,
          expectedBalance: amount,
        }),
      )
    ).status,
  ).toBe(503);
  expect(fetch).not.toHaveBeenCalled();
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
  expect(mockRpc).toHaveBeenCalledWith("get_tenant_rent_bill_checkout", {
    p_actor_id: actor,
    p_lease_id: leaseId,
  });
  expect(fetch).not.toHaveBeenCalled();
});

test("reads an issued bill for the requested month and keeps a different in-progress month visible", async () => {
  mockRpc.mockResolvedValueOnce({
    data: {
      ...quote,
      outcome: "available",
      status: "review",
      attempt_period_year: 2026,
      attempt_period_month: 12,
      bill_id: billId,
      period_month: 11,
      billing_enabled: true,
      billing_starts_on: "2026-11-01",
      bills: [
        {
          id: billId,
          amount: 9000,
          paid: 599.75,
          balance: amount,
          period_year: 2026,
          period_month: 11,
          due_on: "2026-11-05",
          grace_ends_on: "2026-11-08",
          currency: "KES",
        },
      ],
    },
  });
  mockRpc.mockResolvedValueOnce({ data: { outcome: "unavailable" } });
  const response = await GET(
    new Request(`${endpoint}?leaseId=${leaseId}&period=2026-11`),
  );
  expect(response.status).toBe(200);
  expect(mockRpc).toHaveBeenCalledWith("get_tenant_rent_bill_checkout", {
    p_actor_id: actor,
    p_lease_id: leaseId,
    p_period_year: 2026,
    p_period_month: 11,
  });
  expect(await response.json()).toMatchObject({
    quote: { period: "2026-11", amount },
    attempt: { period: "2026-12", status: "review" },
    billing: {
      active: true,
      startsOn: "2026-11-01",
      selectedPeriod: "2026-11",
      bills: [{ id: billId, period: "2026-11", paid: 599.75, balance: amount }],
    },
  });
  expect(fetch).not.toHaveBeenCalled();
});

test("rejects invalid or repeated period filters without querying payment data", async () => {
  expect(
    (await GET(new Request(`${endpoint}?leaseId=${leaseId}&period=2026-13`)))
      .status,
  ).toBe(400);
  expect(
    (
      await GET(
        new Request(
          `${endpoint}?leaseId=${leaseId}&period=2026-12&period=2026-11`,
        ),
      )
    ).status,
  ).toBe(400);
  expect(mockRpc).not.toHaveBeenCalled();
});

test("reports a frozen bill whose lease dates changed without offering a payment quote", async () => {
  mockRpc.mockResolvedValueOnce({
    data: {
      outcome: "unavailable",
      unavailable_reason: "lease_dates_changed",
      billing_starts_on: "2026-11-01",
      billing_enabled: true,
      period_year: 2026,
      period_month: 11,
      bills: [],
    },
  });
  const response = await GET(
    new Request(`${endpoint}?leaseId=${leaseId}&period=2026-11`),
  );
  expect(await response.json()).toMatchObject({
    quote: null,
    unavailableReason:
      "The lease dates changed after this bill was issued. Ask your landlord to review it.",
  });
  expect(fetch).not.toHaveBeenCalled();
});
