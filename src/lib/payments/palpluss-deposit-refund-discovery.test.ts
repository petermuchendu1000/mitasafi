/** @jest-environment node */

import { discoverPalplussDepositRefund } from "./palpluss-deposit-refund-discovery";

const id = "e041bf7e-1221-4d67-919f-21e4526f79cd";
const merchantId = "793e164c-4031-4583-a1b5-79f3c2c24bb5";
const otherId = "59e3c64d-a7b6-426f-a758-5b3d9f7ececb";
const reference = "DF-7cde4c40-7d9a-42c5-a030-5c3e54a1e1d2";
const amount = 4800.25;
const apiKey = "mock-only-read-key-not-a-secret";
const readerKey = {
  id: otherId,
  kind: "MCP",
  mode: "live",
  livemode: true,
  scopes: ["transactions:read", "wallets:read"],
};
const listRow = {
  transactionId: id,
  type: "B2C",
  accountReference: reference,
  amount,
  currency: "KES",
};
const detail = { ...listRow, tenantId: merchantId, status: "SUCCESS" };
const fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();

function envelope(data: unknown, extra = {}) {
  return Response.json({ success: true, data, ...extra });
}

function run(
  options: {
    transactionId?: string;
    merchantId?: string;
    amount?: number;
    reference?: string;
  } = {},
) {
  return discoverPalplussDepositRefund({
    apiKey,
    merchantId,
    reference,
    amount,
    fetcher,
    ...options,
  });
}

beforeEach(() => fetcher.mockReset());

test("completes the documented cursor scan and reads an exact match by ID to prove merchant ownership", async () => {
  fetcher
    .mockResolvedValueOnce(envelope(readerKey))
    .mockResolvedValueOnce(
      envelope({
        items: [listRow],
        nextCursor: "opaque +/=",
        overview: { total: 2 },
      }),
    )
    .mockResolvedValueOnce(
      envelope({
        items: [
          {
            ...listRow,
            transactionId: otherId,
            accountReference: `${reference}-suffix`,
          },
        ],
        nextCursor: null,
        overview: { total: 2 },
      }),
    )
    .mockResolvedValueOnce(envelope(detail))
    .mockResolvedValueOnce(envelope(readerKey));

  expect(await run()).toEqual({
    state: "terminal",
    transactionId: id,
    status: "SUCCESS",
  });
  const calls = fetcher.mock.calls.map(
    ([resource]) => new URL(String(resource)),
  );
  expect(calls.map((url) => url.origin)).toEqual(
    Array(5).fill("https://api.palpluss.com"),
  );
  expect(calls.map((url) => url.pathname)).toEqual([
    "/v1/api-key",
    "/v1/transactions",
    "/v1/transactions",
    `/v1/transactions/${id}`,
    "/v1/api-key",
  ]);
  expect(Object.fromEntries(calls[1].searchParams)).toEqual({
    type: "B2C",
    limit: "100",
  });
  expect(Object.fromEntries(calls[2].searchParams)).toEqual({
    type: "B2C",
    limit: "100",
    cursor: "opaque +/=",
  });
  for (const [, request] of fetcher.mock.calls) {
    expect(request).toMatchObject({
      method: "GET",
      cache: "no-store",
      redirect: "error",
      headers: {
        Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`,
      },
    });
    expect(request?.body).toBeUndefined();
  }
  expect(
    new Set(fetcher.mock.calls.map(([, request]) => request?.signal)).size,
  ).toBe(1);
});

test("checks a previously matched transaction directly and accepts SDK snake_case fields", async () => {
  fetcher
    .mockResolvedValueOnce(envelope(readerKey))
    .mockResolvedValueOnce(
      envelope({
        transaction_id: id,
        tenant_id: merchantId,
        external_reference: reference,
        type: "B2C",
        currency: "KES",
        amount,
        status: "REVERSED",
      }),
    )
    .mockResolvedValueOnce(envelope(readerKey));
  expect(await run({ transactionId: id })).toEqual({
    state: "terminal",
    transactionId: id,
    status: "REVERSED",
  });
  expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
    "https://api.palpluss.com/v1/api-key",
    `https://api.palpluss.com/v1/transactions/${id}`,
    "https://api.palpluss.com/v1/api-key",
  ]);
});

test("returns not found only once the last provider page and live read key are confirmed", async () => {
  fetcher
    .mockResolvedValueOnce(envelope(readerKey))
    .mockResolvedValueOnce(
      envelope({
        items: [{ ...listRow, accountReference: reference.toLowerCase() }],
        next_cursor: null,
      }),
    )
    .mockResolvedValueOnce(envelope(readerKey));
  expect(await run()).toEqual({ state: "not_found" });
});

test.each<{ receipt: Record<string, string | null>; candidate: boolean }>([
  { receipt: { mpesaReceipt: null }, candidate: true },
  { receipt: { mpesa_receipt: null }, candidate: true },
  {
    receipt: { mpesaReceipt: null, mpesa_receipt: "RF3456789Z" },
    candidate: false,
  },
  { receipt: {}, candidate: false },
])(
  "flags a return candidate only for an explicitly null receipt ($receipt)",
  async ({ receipt, candidate }) => {
    fetcher
      .mockResolvedValueOnce(envelope(readerKey))
      .mockResolvedValueOnce(
        envelope({ ...detail, ...receipt, status: "REVERSED" }),
      )
      .mockResolvedValueOnce(envelope(readerKey));

    const discovered = await run({ transactionId: id });
    expect(discovered).toEqual({
      state: "terminal",
      transactionId: id,
      status: "REVERSED",
      ...(candidate && { returnCandidate: true }),
    });
  },
);

test("does not hide duplicate reference transactions with an amount filter", async () => {
  fetcher
    .mockResolvedValueOnce(envelope(readerKey))
    .mockResolvedValueOnce(envelope({ items: [listRow], nextCursor: "page2" }))
    .mockResolvedValueOnce(
      envelope({
        items: [{ ...listRow, transactionId: otherId, amount: amount + 1 }],
        nextCursor: null,
      }),
    );
  expect(await run()).toEqual({ state: "review" });
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test.each([
  { accountReference: null, reference, external_reference: "DIFFERENT" },
  { tenantId: otherId },
  { amount: amount + 1 },
  { currency: "USD" },
  { transactionId: undefined },
])(
  "keeps a wrong exact-reference candidate in review (%j)",
  async (changes) => {
    fetcher
      .mockResolvedValueOnce(envelope(readerKey))
      .mockResolvedValueOnce(
        envelope({ items: [{ ...listRow, ...changes }], nextCursor: null }),
      );
    expect(await run()).toEqual({ state: "review" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);

test.each([
  { tenantId: undefined },
  { tenantId: otherId },
  { tenant_id: otherId },
  { amount: amount + 1 },
  { currency: "USD" },
  { accountReference: "OTHER" },
  { transactionId: otherId },
  { type: "STK" },
  { status: "FAILED" },
  { status: "CANCELLED" },
  { status: "ANOTHER_STATUS" },
])(
  "does not pass incomplete, mismatched or unsuccessful provider detail as terminal (%j)",
  async (changes) => {
    fetcher
      .mockResolvedValueOnce(envelope(readerKey))
      .mockResolvedValueOnce(envelope({ ...detail, ...changes }))
      .mockResolvedValueOnce(envelope(readerKey));
    expect(await run({ transactionId: id })).toEqual({ state: "review" });
  },
);

test.each(["PENDING", "PROCESSING", "PENDING_APPROVAL"])(
  "preserves nonfinal provider status %s",
  async (status) => {
    fetcher
      .mockResolvedValueOnce(envelope(readerKey))
      .mockResolvedValueOnce(envelope({ ...detail, status }))
      .mockResolvedValueOnce(envelope(readerKey));
    expect(await run({ transactionId: id })).toEqual({ state: "pending" });
  },
);

test.each([
  { items: [] },
  { items: [], nextCursor: "one", next_cursor: "two" },
  { items: [], nextCursor: null, overview: { total: 1 } },
  { items: [{ ...listRow, accountReference: undefined }], nextCursor: null },
  { items: [{ ...listRow, livemode: false }], nextCursor: null },
  { items: [], nextCursor: null, livemode: false },
])("cannot certify an incomplete or simulated list (%j)", async (page) => {
  fetcher
    .mockResolvedValueOnce(envelope(readerKey))
    .mockResolvedValueOnce(envelope(page));
  expect(await run()).toEqual({ state: "unavailable" });
});

test("rejects cyclic cursors or a bounded scan with an exact match but unseen later pages", async () => {
  fetcher
    .mockResolvedValueOnce(envelope(readerKey))
    .mockResolvedValueOnce(envelope({ items: [], nextCursor: "cycle" }))
    .mockResolvedValueOnce(envelope({ items: [], nextCursor: "cycle" }));
  expect(await run()).toEqual({ state: "unavailable" });
  expect(fetcher).toHaveBeenCalledTimes(3);

  fetcher.mockReset().mockResolvedValueOnce(envelope(readerKey));
  for (let page = 0; page < 5; page++) {
    fetcher.mockResolvedValueOnce(
      envelope({
        items: page === 0 ? [listRow] : [],
        nextCursor: `page-${page}`,
      }),
    );
  }
  expect(await run()).toEqual({ state: "unavailable" });
  expect(fetcher).toHaveBeenCalledTimes(6);
});

test("blocks a changed or overprivileged key and any test-mode response", async () => {
  fetcher.mockResolvedValueOnce(
    envelope({
      ...readerKey,
      scopes: ["transactions:read", "wallets:read", "payouts:write"],
    }),
  );
  expect(await run()).toEqual({ state: "unavailable" });
  expect(fetcher).toHaveBeenCalledTimes(1);

  fetcher
    .mockReset()
    .mockResolvedValueOnce(envelope(readerKey))
    .mockResolvedValueOnce(envelope(detail))
    .mockResolvedValueOnce(envelope({ ...readerKey, id }));
  expect(await run({ transactionId: id })).toEqual({ state: "unavailable" });

  fetcher
    .mockReset()
    .mockResolvedValueOnce(envelope(readerKey))
    .mockResolvedValueOnce(envelope(detail, { livemode: false }));
  expect(await run({ transactionId: id })).toEqual({ state: "unavailable" });
});

test("does not query an invalid reference, amount, or transaction path", async () => {
  expect(await run({ reference: "DF-untrusted" })).toEqual({
    state: "unavailable",
  });
  expect(await run({ amount: 4800.251 })).toEqual({ state: "unavailable" });
  expect(await run({ transactionId: "../../payments" })).toEqual({
    state: "unavailable",
  });
  expect(fetcher).not.toHaveBeenCalled();
});
