/** @jest-environment node */

import {
  palplussRefundHasExplicitNullReceipt,
  verifyPalplussDepositRefundReturn,
} from "./palpluss-deposit-refund-return";

const authorizationId = "7cde4c40-7d9a-42c5-a030-5c3e54a1e1d2";
const transactionId = "e041bf7e-1221-4d67-919f-21e4526f79cd";
const merchantId = "793e164c-4031-4583-a1b5-79f3c2c24bb5";
const debitId = "63905f9a-b8e1-47f0-8e33-4f0645f7f286";
const creditId = "31613737-ef51-49cc-b153-43da32a87e37";
const otherId = "59e3c64d-a7b6-426f-a758-5b3d9f7ececb";
const authorization = {
  authorizationId,
  transactionId,
  merchantId,
  reference: `DF-${authorizationId}`,
  amount: 4800.25,
  authorizedAt: "2026-12-08T18:59:00.000017+00:00",
};
const record = {
  transactionId,
  tenantId: merchantId,
  reference: authorization.reference,
  amount: authorization.amount,
  currency: "KES",
  status: "REVERSED",
  type: "B2C",
  phone: "+254700000100",
  mpesaReceipt: null,
  createdAt: "2026-12-08T19:00:00.000023Z",
  updatedAt: "2026-12-08T19:05:00.000023Z",
};
const debit = {
  id: debitId,
  transactionId,
  wallet: "b2c",
  entryType: "B2C_WITHDRAWAL",
  direction: "DEBIT",
  amount: authorization.amount,
  currency: "KES",
  createdAt: "2026-12-08T19:00:01.000029Z",
};
const credit = {
  ...debit,
  id: creditId,
  direction: "CREDIT",
  entryType: "B2C_WITHDRAWAL_REVERSAL",
  createdAt: "2026-12-08T19:04:59.000030Z",
};
const key = {
  id: otherId,
  kind: "MCP",
  mode: "live",
  livemode: true,
  scopes: ["transactions:read", "wallets:read"],
};
const apiKey = "mock-only-read-key-not-a-secret";
const now = new Date("2026-12-08T19:15:00Z");
const fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();

function envelope(data: unknown) {
  return Response.json({ success: true, data });
}
function run(overrides: Partial<typeof authorization> = {}) {
  return verifyPalplussDepositRefundReturn({
    ...authorization,
    ...overrides,
    apiKey,
    fetcher,
  });
}
type MockProvider = {
  detail?: unknown;
  wallets?: (category: string, cursor: string | null) => unknown;
  credentials?: (ordinal: number) => unknown;
};

function provider({
  detail = record,
  wallets,
  credentials,
}: MockProvider = {}) {
  let keys = 0;
  fetcher.mockImplementation(async (resource) => {
    const url = new URL(String(resource));
    if (url.pathname === "/v1/api-key")
      return envelope(credentials?.(++keys) ?? key);
    if (url.pathname === `/v1/transactions/${transactionId}`)
      return envelope(detail);
    if (url.pathname === "/v1/wallets/history") {
      const category = url.searchParams.get("category")!;
      return envelope(
        wallets?.(category, url.searchParams.get("cursor")) ?? {
          items: [category === "payout" ? debit : credit],
          nextCursor: null,
        },
      );
    }
    throw new Error("Unexpected request");
  });
}

beforeEach(() => {
  jest.useFakeTimers({ now });
  fetcher.mockReset();
});
afterEach(() => jest.useRealTimers());

test("pairs distinct principal debit and return on the verified merchant, exhausts both cursors, and uses GET only", async () => {
  provider({
    wallets: (category, cursor) =>
      cursor
        ? { items: [], nextCursor: null }
        : {
            items: [category === "payout" ? debit : credit],
            nextCursor: `${category}+opaque/1`,
          },
  });
  expect(await run()).toEqual({
    authorizationId,
    merchantId,
    transactionId,
    reference: authorization.reference,
    amount: authorization.amount,
    currency: "KES",
    phone: "254700000100",
    debitId,
    debitAt: debit.createdAt,
    creditId,
    creditAt: credit.createdAt,
    createdAt: record.createdAt,
    reversedAt: record.updatedAt,
  });
  expect(fetcher).toHaveBeenCalledTimes(7);
  const urls = fetcher.mock.calls.map(
    ([resource]) => new URL(String(resource)),
  );
  expect(urls.map((url) => url.origin)).toEqual(
    Array(7).fill("https://api.palpluss.com"),
  );
  expect(urls[0].pathname).toBe("/v1/api-key");
  expect(urls[1].pathname).toBe(`/v1/transactions/${transactionId}`);
  expect(urls.at(-1)?.pathname).toBe("/v1/api-key");
  expect(
    urls.slice(2, -1).map((url) => Object.fromEntries(url.searchParams)),
  ).toEqual(
    expect.arrayContaining([
      { wallet: "b2c", category: "payout", limit: "100" },
      { wallet: "b2c", category: "refund", limit: "100" },
      {
        wallet: "b2c",
        category: "payout",
        limit: "100",
        cursor: "payout+opaque/1",
      },
      {
        wallet: "b2c",
        category: "refund",
        limit: "100",
        cursor: "refund+opaque/1",
      },
    ]),
  );
  for (const [, init] of fetcher.mock.calls) {
    expect(init).toMatchObject({
      method: "GET",
      cache: "no-store",
      redirect: "error",
      headers: {
        Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`,
      },
    });
    expect(init?.body).toBeUndefined();
  }
  expect(new Set(fetcher.mock.calls.map(([, init]) => init?.signal)).size).toBe(
    1,
  );
});

test("accepts explicit snake_case null and keeps the provider update and wallet credit times separate", async () => {
  provider({
    detail: {
      transaction_id: transactionId,
      tenant_id: merchantId,
      external_reference: authorization.reference,
      phone_number: record.phone,
      created_at: record.createdAt,
      updated_at: "2026-12-08T19:00:00.000025Z",
      mpesa_receipt: null,
      type: "B2C",
      status: "REVERSED",
      amount: authorization.amount,
      currency: "KES",
    },
  });
  expect(await run()).toMatchObject({
    reversedAt: "2026-12-08T19:00:00.000025Z",
    creditAt: credit.createdAt,
  });
});

test("receipt guard requires a literal null and rejects every contradictory alias", () => {
  expect(palplussRefundHasExplicitNullReceipt({})).toBe(false);
  expect(palplussRefundHasExplicitNullReceipt({ mpesa_receipt: null })).toBe(
    true,
  );
  expect(
    palplussRefundHasExplicitNullReceipt({
      mpesaReceipt: null,
      mpesa_receipt: null,
    }),
  ).toBe(true);
  expect(
    palplussRefundHasExplicitNullReceipt({
      mpesaReceipt: null,
      mpesa_receipt: "",
    }),
  ).toBe(false);
  expect(
    palplussRefundHasExplicitNullReceipt({
      mpesaReceipt: null,
      mpesa_receipt: "QG01DS7C44",
    }),
  ).toBe(false);
});

test.each([
  { mpesaReceipt: undefined },
  { mpesaReceipt: "QG01DS7C44" },
  { mpesa_receipt: "TEST000001" },
  { status: "FAILED" },
  { status: "CANCELLED" },
  { status: "SUCCESS" },
  { livemode: false },
  { tenantId: otherId },
  { tenantId: undefined },
  { tenant_id: otherId },
  { type: "STK" },
  { reference: "DF-invalid" },
  { transactionId: otherId },
  { amount: 4800.24 },
  { currency: "USD" },
  { phone: undefined },
  { phone_number: "254700000101" },
  { createdAt: "2026-12-08T18:59:00.000016Z" },
  { updatedAt: "2026-12-08T19:00:00.000022Z" },
  { updatedAt: "2026-12-08T19:16:00Z" },
])(
  "refuses inexact provider authorization/return fields %j",
  async (change) => {
    provider({ detail: { ...record, ...change } });
    expect(await run()).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);

test.each([
  { id: debitId },
  { direction: "DEBIT" },
  { entryType: "B2C_WITHDRAWAL" },
  { entryType: "B2C_FEE_REVERSAL" },
  { entryType: "STK_REVERSAL" },
  { wallet: "service" },
  { transactionId: otherId },
  { currency: "USD" },
  { amount: authorization.amount - 1 },
  { tenantId: otherId },
  { createdAt: "2026-12-08T19:00:01.000028Z" },
  { livemode: false },
])("refuses inexact closed-wallet evidence %j", async (change) => {
  provider({
    wallets: (category) => ({
      items: [category === "payout" ? debit : { ...credit, ...change }],
      nextCursor: null,
    }),
  });
  expect(await run()).toBeNull();
});

test("holds duplicate legs discovered on later pages and missing legs", async () => {
  provider({
    wallets: (category, cursor) =>
      category === "payout"
        ? {
            items: [cursor ? { ...debit, id: otherId } : debit],
            nextCursor: cursor ? null : "more",
          }
        : { items: [credit], nextCursor: null },
  });
  expect(await run()).toBeNull();
  fetcher.mockReset();
  provider({
    wallets: (category) => ({
      items: category === "payout" ? [] : [credit],
      nextCursor: null,
    }),
  });
  expect(await run()).toBeNull();
});

test("fails closed when a scan hits its page limit or a cursor repeats", async () => {
  provider({
    wallets: (category, cursor) =>
      category === "refund"
        ? {
            items: [credit],
            nextCursor: null,
          }
        : {
            items: cursor ? [] : [debit],
            nextCursor: String(Number(cursor ?? "0") + 1),
          },
  });
  expect(await run()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(8);
  fetcher.mockReset();
  provider({
    wallets: (category, cursor) =>
      category === "refund"
        ? {
            items: [credit],
            nextCursor: null,
          }
        : { items: cursor ? [] : [debit], nextCursor: "cycle" },
  });
  expect(await run()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(5);
});

test("requires the same scoped live credential before and after financial reads", async () => {
  provider({
    credentials: () => ({
      ...key,
      scopes: ["transactions:read", "wallets:read", "payouts:write"],
    }),
  });
  expect(await run()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
  fetcher.mockReset();
  provider({
    credentials: (ordinal) => (ordinal === 1 ? key : { ...key, id: debitId }),
  });
  expect(await run()).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(5);
});
