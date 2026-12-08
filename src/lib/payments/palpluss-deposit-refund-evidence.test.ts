/** @jest-environment node */

import { verifyPalplussDepositRefund } from "./palpluss-deposit-refund-evidence";

const authorizationId = "7cde4c40-7d9a-42c5-a030-5c3e54a1e1d2";
const transactionId = "e041bf7e-1221-4d67-919f-21e4526f79cd";
const merchantId = "793e164c-4031-4583-a1b5-79f3c2c24bb5";
const walletId = "63905f9a-b8e1-47f0-8e33-4f0645f7f286";
const apiKey = "mock-only-read-key-not-a-secret";
const keyDetails = {
  id: "59e3c64d-a7b6-426f-a758-5b3d9f7ececb",
  mode: "live",
  kind: "MCP",
  livemode: true,
  scopes: ["transactions:read", "wallets:read"],
};
const transaction = {
  transactionId,
  tenantId: merchantId,
  type: "B2C",
  status: "SUCCESS",
  reference: `DF-${authorizationId}`,
  amount: 4800.25,
  currency: "KES",
  phone: "254700000100",
  mpesaReceipt: "QG01DS7C44",
  updatedAt: "2026-12-08T19:02:00Z",
};
const entry = {
  id: walletId,
  wallet: "b2c",
  direction: "DEBIT",
  currency: "KES",
  amount: transaction.amount,
  entryType: "B2C_WITHDRAWAL",
  transactionId,
  createdAt: "2026-12-08T19:00:00Z",
};
const now = new Date("2026-12-08T19:15:00Z");
const fetcher = jest.fn();

function result(data: unknown, extra = {}) {
  return Response.json({ success: true, data, ...extra });
}

function verify(
  status: "SUCCESS" | "REVERSED" = "SUCCESS",
  originalReceipt?: string,
) {
  return verifyPalplussDepositRefund({
    apiKey,
    fetcher,
    evidenceRequest: {
      authorizationId,
      transactionId,
      merchantId,
      status,
      originalReceipt,
    },
  });
}

beforeEach(() => {
  jest.useFakeTimers({ now });
  fetcher.mockReset();
});
afterEach(() => jest.useRealTimers());

test("uses account-scoped GET only with the same read credential and pairs the exact principal debit", async () => {
  fetcher
    .mockResolvedValueOnce(result(keyDetails))
    .mockResolvedValueOnce(result(transaction))
    .mockResolvedValueOnce(result({ items: [], nextCursor: "next" }))
    .mockResolvedValueOnce(result({ items: [entry], nextCursor: null }))
    .mockResolvedValueOnce(result(keyDetails));

  expect(await verify()).toMatchObject({
    eventId: `palpluss:${transactionId}:SUCCESS`,
    authorizationId,
    transaction: {
      id: transactionId,
      merchantId,
      reference: transaction.reference,
      receipt: transaction.mpesaReceipt,
      livemode: true,
    },
    wallet: {
      id: walletId,
      transactionId,
      merchantId,
      amount: transaction.amount,
      entryType: "B2C_WITHDRAWAL",
      livemode: true,
    },
  });
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    "https://api.palpluss.com/v1/api-key",
    `https://api.palpluss.com/v1/transactions/${transactionId}`,
    "https://api.palpluss.com/v1/wallets/history?wallet=b2c&category=payout&limit=100",
    "https://api.palpluss.com/v1/wallets/history?wallet=b2c&category=payout&limit=100&cursor=next",
    "https://api.palpluss.com/v1/api-key",
  ]);
  for (const [, init] of fetcher.mock.calls) {
    expect(init).toMatchObject({
      method: "GET",
      redirect: "error",
      cache: "no-store",
      headers: {
        Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`,
      },
    });
    expect(init.body).toBeUndefined();
  }
});

test("requires a scoped wallet credit and keeps the original receipt when a reversed record omits it", async () => {
  fetcher
    .mockResolvedValueOnce(result(keyDetails))
    .mockResolvedValueOnce(
      result({
        ...transaction,
        status: "REVERSED",
        mpesaReceipt: null,
      }),
    )
    .mockResolvedValueOnce(
      result({
        items: [
          {
            ...entry,
            direction: "CREDIT",
            entryType: "B2C_WITHDRAWAL_REVERSAL",
          },
        ],
      }),
    )
    .mockResolvedValueOnce(result(keyDetails));
  expect(await verify("REVERSED", transaction.mpesaReceipt)).toMatchObject({
    transaction: { status: "REVERSED", receipt: transaction.mpesaReceipt },
    wallet: { entryType: "B2C_REVERSAL", direction: "CREDIT" },
  });
  expect(fetcher.mock.calls[2][0]).toContain("category=refund");
});

test.each([
  { kind: "STANDARD", scopes: "all" },
  { scopes: ["transactions:read", "wallets:read", "payouts:write"] },
  { mode: "test", livemode: false },
  { livemode: undefined },
])(
  "does not read transactions with an unverified scoped key (%j)",
  async (fields) => {
    fetcher.mockResolvedValueOnce(result({ ...keyDetails, ...fields }));
    expect(await verify()).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

test.each([
  { tenantId: authorizationId },
  { tenantId: undefined },
  { tenant_id: authorizationId },
  { livemode: false },
  { mpesaReceipt: "TEST000001" },
  { mpesaReceipt: undefined },
  { type: "STK" },
  { reference: "WRONG" },
])("rejects unsupported transaction evidence (%j)", async (fields) => {
  fetcher
    .mockResolvedValueOnce(result(keyDetails))
    .mockResolvedValueOnce(result({ ...transaction, ...fields }));
  expect(await verify()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test.each([
  { amount: 4800.24 },
  { entryType: "B2C_FEE" },
  { wallet: "service" },
  { transactionId: authorizationId },
])("does not substitute unrelated wallet evidence (%j)", async (fields) => {
  fetcher
    .mockResolvedValueOnce(result(keyDetails))
    .mockResolvedValueOnce(result(transaction))
    .mockResolvedValueOnce(
      result({ items: [{ ...entry, ...fields }], nextCursor: null }),
    );
  expect(await verify()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test("stops paging within a fixed bound and declines a changed key mode", async () => {
  fetcher
    .mockResolvedValueOnce(result(keyDetails))
    .mockResolvedValueOnce(result(transaction));
  for (let page = 1; page <= 5; page++) {
    fetcher.mockResolvedValueOnce(
      result({ items: [], nextCursor: String(page) }),
    );
  }
  expect(await verify()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(7);
  fetcher
    .mockReset()
    .mockResolvedValueOnce(result(keyDetails))
    .mockResolvedValueOnce(result(transaction))
    .mockResolvedValueOnce(result({ items: [entry] }))
    .mockResolvedValueOnce(
      result({ ...keyDetails, mode: "test", livemode: false }),
    );
  expect(await verify()).toBeNull();
});
