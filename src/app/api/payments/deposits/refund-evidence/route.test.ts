/** @jest-environment node */

import { createHmac } from "node:crypto";
import { deliverPalplussDepositRefundEvidence } from "@/lib/payments/palpluss-deposit-refund-evidence";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const api = "https://example.invalid/api/payments/deposits/refund-evidence";
const key = Buffer.alloc(32, 12);
const otherKey = Buffer.alloc(32, 21);
const now = new Date("2026-12-08T19:15:00Z");
const timestamp = Math.floor(now.getTime() / 1000);
const authorizationId = "7cde4c40-7d9a-42c5-a030-5c3e54a1e1d2";
const transactionId = "e041bf7e-1221-4d67-919f-21e4526f79cd";
const merchantId = "793e164c-4031-4583-a1b5-79f3c2c24bb5";
const evidence = {
  authorizationId,
  eventId: `palpluss:${transactionId}:SUCCESS`,
  transaction: {
    id: transactionId,
    merchantId,
    type: "B2C",
    status: "SUCCESS",
    reference: `DF-${authorizationId}`,
    amount: 4800.25,
    currency: "KES",
    phone: "+254700000100",
    receipt: "qg01ds7c44",
    occurredAt: "2026-12-08T19:02:00Z",
    livemode: true,
  },
  wallet: {
    id: "wallet:example-debit-1",
    transactionId,
    merchantId,
    wallet: "b2c",
    entryType: "B2C_WITHDRAWAL",
    direction: "DEBIT",
    amount: 4800.25,
    currency: "KES",
    occurredAt: "2026-12-08T19:00:00Z",
    livemode: true,
  },
};
const reversed = {
  ...evidence,
  eventId: `palpluss:${transactionId}:REVERSED`,
  transaction: {
    ...evidence.transaction,
    status: "REVERSED",
    occurredAt: "2026-12-08T19:10:00Z",
  },
  wallet: {
    ...evidence.wallet,
    id: "wallet:example-credit-1",
    direction: "CREDIT",
    entryType: "B2C_REVERSAL",
    occurredAt: "2026-12-08T19:10:20Z",
  },
};
const env = process.env;
const rpc = jest.fn();
const abortSignal = jest.fn();

function sign(
  body = JSON.stringify(evidence),
  secret = key,
  time = timestamp,
  url = api,
) {
  const signature = createHmac("sha256", secret)
    .update(`v1.${time}.`)
    .update(body)
    .digest("hex");
  return new Request(url, {
    method: "POST",
    body,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Deposit-Refund-Timestamp": String(time),
      "X-Deposit-Refund-Signature": `v1=${signature}`,
    },
  });
}

beforeEach(() => {
  jest.useFakeTimers({ now });
  process.env = {
    ...env,
    DEPOSIT_REFUND_EVIDENCE_SECRET: key.toString("base64"),
  };
  abortSignal
    .mockReset()
    .mockResolvedValue({ data: { outcome: "confirmed" }, error: null });
  rpc.mockReset().mockReturnValue({ abortSignal });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});
afterEach(() => {
  process.env = env;
  jest.useRealTimers();
});

test("validates the signed raw bytes and submits exact transaction and wallet identity privately", async () => {
  const response = await POST(sign(`\n${JSON.stringify(evidence, null, 2)}\n`));
  expect(response.status).toBe(204);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.text()).toBe("");
  expect(rpc).toHaveBeenCalledWith("apply_lease_deposit_refund_evidence", {
    p_authorization_id: authorizationId,
    p_event_id: evidence.eventId,
    p_merchant_id: merchantId,
    p_transaction_id: transactionId,
    p_reference: `DF-${authorizationId}`,
    p_amount: 4800.25,
    p_currency: "KES",
    p_phone: "254700000100",
    p_status: "SUCCESS",
    p_receipt: "QG01DS7C44",
    p_occurred_at: evidence.transaction.occurredAt,
    p_wallet_entry_id: evidence.wallet.id,
  });
});

test("requires matching B2C credit for reversal and preserves the original receipt", async () => {
  abortSignal.mockResolvedValue({
    data: { outcome: "review", id: "private" },
    error: null,
  });
  const response = await POST(sign(JSON.stringify(reversed)));
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ code: "evidence_under_review" });
  expect(rpc).toHaveBeenCalledWith(
    "apply_lease_deposit_refund_evidence",
    expect.objectContaining({
      p_status: "REVERSED",
      p_receipt: "QG01DS7C44",
      p_wallet_entry_id: reversed.wallet.id,
    }),
  );
  expect(
    (await POST(sign(JSON.stringify({ ...reversed, wallet: evidence.wallet }))))
      .status,
  ).toBe(400);
  expect(
    (await POST(sign(JSON.stringify({ ...reversed, wallet: undefined }))))
      .status,
  ).toBe(400);
  expect(rpc).toHaveBeenCalledTimes(1);
});

test("acknowledges immutable replays but exposes no conflicting receipt contents", async () => {
  abortSignal
    .mockResolvedValueOnce({ data: { outcome: "duplicate" }, error: null })
    .mockResolvedValueOnce({
      data: { outcome: "conflict", id: authorizationId },
      error: null,
    });
  expect((await POST(sign())).status).toBe(204);
  const conflict = await POST(
    sign(
      JSON.stringify({
        ...evidence,
        transaction: { ...evidence.transaction, receipt: "qg01ds7c45" },
      }),
    ),
  );
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toEqual({ code: "evidence_conflict" });
  expect(rpc.mock.calls[0][1].p_event_id).toBe(rpc.mock.calls[1][1].p_event_id);
});

test("rejects missing, mismatched, stale, future, duplicate and altered signatures without database reads", async () => {
  const ordinary = sign();
  const forged = new Request(api, {
    method: "POST",
    headers: ordinary.headers,
    body: "{}",
  });
  const duplicate = sign();
  duplicate.headers.append("X-Deposit-Refund-Timestamp", String(timestamp));
  ordinary.headers.delete("X-Deposit-Refund-Signature");
  for (const request of [
    ordinary,
    forged,
    duplicate,
    sign(undefined, otherKey),
    sign(undefined, key, timestamp - 301),
    sign(undefined, key, timestamp + 301),
  ]) {
    const response = await POST(request);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ code: "invalid_signature" });
  }
  expect(rpc).not.toHaveBeenCalled();
});

test.each([
  { reference: "DF-wrong" },
  { type: "STK" },
  { status: "PENDING" },
  { phone: "0700000100" },
  { receipt: "TEST000001" },
  { receipt: "1234567890" },
  { currency: "USD" },
  { amount: 4800.251 },
  { occurredAt: "2026-12-09T19:00:00Z" },
  { livemode: false },
  { livemode: undefined },
])("rejects inexact transaction values %j", async (changes) => {
  expect(
    (
      await POST(
        sign(
          JSON.stringify({
            ...evidence,
            transaction: { ...evidence.transaction, ...changes },
          }),
        ),
      )
    ).status,
  ).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});

test.each([
  { merchantId: authorizationId },
  { transactionId: authorizationId },
  { currency: "USD" },
  { amount: 4800.2 },
  { entryType: "B2C_FEE" },
  { direction: "CREDIT" },
  { wallet: "service" },
  { livemode: false },
  { livemode: undefined },
])("rejects mismatched wallet evidence %j", async (changes) => {
  expect(
    (
      await POST(
        sign(
          JSON.stringify({
            ...evidence,
            wallet: { ...evidence.wallet, ...changes },
          }),
        ),
      )
    ).status,
  ).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});

test("bounds the body, disallows extra data and query credentials, and fails closed when unconfigured", async () => {
  expect(
    (await POST(sign(JSON.stringify(evidence) + " ".repeat(4096)))).status,
  ).toBe(400);
  expect(
    (await POST(sign(JSON.stringify({ ...evidence, operator: "invalid" }))))
      .status,
  ).toBe(400);
  expect(
    (await POST(sign(undefined, key, timestamp, `${api}?token=invalid`)))
      .status,
  ).toBe(400);
  process.env.DEPOSIT_REFUND_EVIDENCE_SECRET = "invalid";
  expect((await POST(sign())).status).toBe(503);
  expect(rpc).not.toHaveBeenCalled();
});

test("keeps database errors and unknown authorizations private", async () => {
  abortSignal
    .mockRejectedValueOnce(new Error("private detail"))
    .mockResolvedValueOnce({ data: { outcome: "unavailable" }, error: null });
  const error = await POST(sign());
  expect(error.status).toBe(503);
  expect(await error.json()).toEqual({ code: "evidence_unavailable" });
  expect((await POST(sign())).status).toBe(404);
});

test("an isolated connector can verify fake provider reads and sign the exact normalized evidence for ingress", async () => {
  const providerKey = {
    id: "59e3c64d-a7b6-426f-a758-5b3d9f7ececb",
    kind: "MCP",
    mode: "live",
    livemode: true,
    scopes: ["transactions:read", "wallets:read"],
  };
  const walletId = "31613737-ef51-49cc-b153-43da32a87e37";
  const good = (data: unknown) => Response.json({ success: true, data });
  const fetcher = jest
    .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
    .mockResolvedValueOnce(good(providerKey))
    .mockResolvedValueOnce(
      good({
        transactionId,
        tenantId: merchantId,
        type: "B2C",
        status: "SUCCESS",
        reference: evidence.transaction.reference,
        amount: evidence.transaction.amount,
        currency: "KES",
        phone: evidence.transaction.phone,
        mpesaReceipt: evidence.transaction.receipt,
        updatedAt: evidence.transaction.occurredAt,
      }),
    )
    .mockResolvedValueOnce(
      good({
        items: [
          {
            id: walletId,
            transactionId,
            amount: evidence.wallet.amount,
            currency: "KES",
            direction: "DEBIT",
            wallet: "b2c",
            entryType: "B2C_WITHDRAWAL",
            createdAt: evidence.wallet.occurredAt,
          },
        ],
      }),
    )
    .mockResolvedValueOnce(good(providerKey))
    .mockImplementationOnce((requestUrl, init) =>
      POST(new Request(requestUrl, init)),
    );
  expect(
    await deliverPalplussDepositRefundEvidence({
      apiKey: "mock-only-read-key-not-a-secret",
      ingestUrl: api,
      signingSecret: key.toString("base64"),
      evidenceRequest: {
        authorizationId,
        merchantId,
        transactionId,
        status: "SUCCESS",
      },
      fetcher,
    }),
  ).toBe("delivered");
  expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual([
    "GET",
    "GET",
    "GET",
    "GET",
    "POST",
  ]);
  const last = fetcher.mock.calls[4];
  expect(last[0]).toBe(api);
  expect(new Headers(last[1]?.headers).has("authorization")).toBe(false);
  expect(rpc).toHaveBeenCalledWith(
    "apply_lease_deposit_refund_evidence",
    expect.objectContaining({
      p_merchant_id: merchantId,
      p_transaction_id: transactionId,
      p_wallet_entry_id: walletId,
    }),
  );
});

test.each([
  "http://example.invalid/api/payments/deposits/refund-evidence",
  "https://example.invalid/api/payments/deposits/refund-evidence?skip=permission",
  "https://example.invalid/api/payments/deposits/refund-evidence#fragment",
  "https://example.invalid/api/payments/deposits/refund-evidence/other",
  "https://user:password@example.invalid/api/payments/deposits/refund-evidence",
  "https://127.0.0.1/api/payments/deposits/refund-evidence",
  "https://api.palpluss.com/api/payments/deposits/refund-evidence",
])(
  "rejects the wrong connector destination before accessing records (%s)",
  async (ingestUrl) => {
    const fetcher = jest.fn();
    expect(
      await deliverPalplussDepositRefundEvidence({
        apiKey: "mock-only-read-key-not-a-secret",
        ingestUrl,
        signingSecret: key.toString("base64"),
        evidenceRequest: {
          authorizationId,
          merchantId,
          transactionId,
          status: "SUCCESS",
        },
        fetcher,
      }),
    ).toBe("blocked");
    expect(fetcher).not.toHaveBeenCalled();
  },
);
