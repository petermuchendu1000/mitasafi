/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/site/urls", () => ({ SITE_URL: "https://app.example.test/" }));

const merchantId = "01000000-0000-4000-8000-000000000001";
const channelId = "01000000-0000-4000-8000-000000000002";
const readKeyId = "01000000-0000-4000-8000-000000000003";
const dispatchKeyId = "01000000-0000-4000-8000-000000000004";
const payoutId = "01000000-0000-4000-8000-000000000005";
const claimToken = "01000000-0000-4000-8000-000000000006";
const dispatchId = "01000000-0000-4000-8000-000000000007";
const approvalId = "01000000-0000-4000-8000-000000000008";
const transactionId = "01000000-0000-4000-8000-000000000009";
const debitId = "01000000-0000-4000-8000-000000000010";
const creditId = "01000000-0000-4000-8000-000000000011";
const account = {
  merchantId,
  channelId,
  readKeyId,
  dispatchKeyId,
  readApiKey: "pp_live_unit_fixture_read_only",
  dispatchApiKey: "pp_live_unit_fixture_dispatch_only",
};
const secret = "provider-cron-fixture-only";
const reference = `PW-${dispatchId}`;
const phone = "254712345678";
const amount = 82.75;
const startedAt = "2026-01-01T00:00:01.000100Z";
const createdAt = "2026-01-01T00:00:01.000200Z";
const debitAt = "2026-01-01T00:00:01.000300Z";
const occurredAt = "2026-01-01T00:00:01.000400Z";
const creditAt = "2026-01-01T00:00:01.000500Z";
const receipt = "SDF123A4B5";
const claim = {
  kind: "dispatch",
  payout_id: payoutId,
  claim_token: claimToken,
  reference,
  amount,
  currency: "KES",
  started_at: null,
  queued_at: "2026-01-01T00:00:00.000000Z",
  approval_id: null,
  transaction_id: null,
};
const transaction = {
  transactionId,
  tenantId: merchantId,
  channelId: null,
  type: "B2C",
  status: "SUCCESS",
  amount,
  currency: "KES",
  reference,
  phone,
  mpesaReceipt: receipt,
  createdAt,
  updatedAt: occurredAt,
};
const debit = {
  id: debitId,
  transactionId,
  wallet: "b2c",
  direction: "DEBIT",
  entryType: "B2C_WITHDRAWAL",
  currency: "KES",
  amount,
  createdAt: debitAt,
};
const credit = {
  ...debit,
  id: creditId,
  direction: "CREDIT",
  entryType: "B2C_REVERSAL",
  createdAt: creditAt,
};

const actualEnv = process.env;
const actualFetch = global.fetch;
const wire = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
const db = jest.fn();
type Claim = Omit<
  typeof claim,
  "started_at" | "approval_id" | "transaction_id"
> & {
  started_at: string | null;
  approval_id: string | null;
  transaction_id: string | null;
};
let job: Claim;
let begin: Record<string, unknown>;
let approval: Record<string, unknown>;
let transactionState: Record<string, unknown>;
let payments: object[];
let paymentCursor: string | null;
let laterPayments: Record<
  string,
  { items: object[]; nextCursor: string | null }
>;
let credits: object[];
let discovered: object[];
let discoveryCursor: string | null;
let nextDiscovery: Record<string, unknown>;
let signedReceipt: unknown;
let proofRejection: "evidence_mismatch" | "conflict" | null;
let payoutResult: () => Response;
let dispatchIdentity = dispatchKeyId;
let readIdentity = readKeyId;
let merchantIdentity = merchantId;
let requireApproval = true;

function request(token = secret) {
  return new Request("https://example.test/api/cron/provider-payouts", {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

function json(data: unknown, status = 200) {
  return Response.json({ success: true, data }, { status });
}

const sends = () =>
  wire.mock.calls.filter(([, init]) => init?.method === "POST");
const settlements = () =>
  db.mock.calls
    .filter(([name]) => name === "finish_provider_payout_dispatch")
    .map(([, args]) => args);
const useEvidence = (discardTransactionId = false) => {
  job = {
    ...claim,
    kind: "evidence",
    started_at: startedAt,
    transaction_id: discardTransactionId ? null : transactionId,
  };
};
const useApproval = () => {
  job = {
    ...claim,
    kind: "approval",
    approval_id: approvalId,
    started_at: startedAt,
  };
};

beforeEach(() => {
  process.env = {
    ...actualEnv,
    CRON_SECRET: secret,
    PROVIDER_PAYOUT_ACCOUNT: JSON.stringify(account),
    PROVIDER_PAYOUT_MONITORING_ENABLED: "true",
    PROVIDER_PAYOUT_DISPATCH_ENABLED: "true",
    PROVIDER_PAYOUT_WEBHOOK_SECRET:
      "whsec_" + Buffer.alloc(32, 11).toString("base64"),
  };
  delete process.env.PALPLUSS_API_KEY;
  delete process.env.PALPLUSS_WEBHOOK_SECRET;
  delete process.env.DEPOSIT_REFUND_DISPATCH_ACCOUNTS;
  delete process.env.DEPOSIT_REFUND_MONITORING_ACCOUNTS;

  job = claim;
  begin = {
    outcome: "sending",
    phone,
    reference,
    amount,
    currency: "KES",
    started_at: startedAt,
    claim_until: new Date(Date.now() + 60_000).toISOString(),
  };
  approval = {
    id: approvalId,
    action: "PAYOUT",
    status: "PENDING_APPROVAL",
    amount,
  };
  transactionState = { ...transaction };
  payments = [debit];
  paymentCursor = null;
  laterPayments = {};
  credits = [credit];
  discovered = [];
  discoveryCursor = null;
  nextDiscovery = {};
  signedReceipt = { receipt: null, conflict: false };
  proofRejection = null;
  payoutResult = () =>
    json({ action: "PAYOUT", status: "PENDING_APPROVAL", approvalId }, 202);
  dispatchIdentity = dispatchKeyId;
  readIdentity = readKeyId;
  merchantIdentity = merchantId;
  requireApproval = true;

  global.fetch = wire;
  wire.mockReset();
  db.mockReset();
  db.mockImplementation(async (name: string, args: { p_proof?: unknown }) => {
    switch (name) {
      case "claim_provider_payout_dispatch":
        return { data: { jobs: [job] }, error: null };
      case "begin_provider_payout_dispatch":
        return { data: begin, error: null };
      case "get_provider_payout_receipt":
        return { data: signedReceipt, error: null };
      case "finish_provider_payout_dispatch":
        return {
          data: {
            outcome:
              args.p_proof && proofRejection ? proofRejection : "finished",
          },
          error: null,
        };
      default:
        throw new Error("Unexpected database operation");
    }
  });
  jest.mocked(createAdminClient).mockReturnValue({
    rpc: (name: string, args: object) => ({
      abortSignal: () => db(name, args),
    }),
  } as unknown as ReturnType<typeof createAdminClient>);

  wire.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const isReader =
      headers.get("Authorization") ===
      `Basic ${Buffer.from(`${account.readApiKey}:`).toString("base64")}`;
    switch (url.pathname) {
      case "/v1/api-key":
        return json({
          id: isReader ? readIdentity : dispatchIdentity,
          kind: "MCP",
          mode: "live",
          livemode: true,
          scopes: isReader
            ? ["transactions:read", "wallets:read"]
            : ["channels:read", "transactions:read", "payouts:write"],
          policy: { approvals: { payouts: requireApproval } },
        });
      case `/v1/payment-wallet/channels/${channelId}`:
        return json({ id: channelId, tenantId: merchantIdentity });
      case "/v1/transactions":
        return json(
          url.searchParams.has("cursor")
            ? nextDiscovery
            : { items: discovered, nextCursor: discoveryCursor },
        );
      case `/v1/transactions/${transactionId}`:
        return json(transactionState);
      case "/v1/wallets/history": {
        if (url.searchParams.get("category") !== "payout")
          return json({ items: credits, nextCursor: null });
        const next = url.searchParams.get("cursor");
        return json(
          next
            ? laterPayments[next]
            : { items: payments, nextCursor: paymentCursor },
        );
      }
      case `/v1/approvals/${approvalId}`:
        return json(approval);
      case "/v1/b2c/payouts":
        return payoutResult();
      default:
        throw new Error("Unexpected provider request");
    }
  });
});

afterEach(() => {
  process.env = actualEnv;
  global.fetch = actualFetch;
});

test("requires cron authentication and a dedicated account before claiming jobs", async () => {
  expect((await POST(request(""))).status).toBe(401);
  process.env.PROVIDER_PAYOUT_MONITORING_ENABLED = "false";
  expect((await POST(request())).status).toBe(503);
  process.env.PROVIDER_PAYOUT_MONITORING_ENABLED = "true";
  process.env.PALPLUSS_API_KEY = account.dispatchApiKey;
  expect((await POST(request())).status).toBe(503);
  delete process.env.PALPLUSS_API_KEY;
  delete process.env.PALPLUSS_WEBHOOK_SECRET;
  process.env.DEPOSIT_REFUND_MONITORING_ACCOUNTS = JSON.stringify([
    { merchantId, apiKey: "different-fixture-key" },
  ]);
  expect((await POST(request())).status).toBe(503);
  expect(db).not.toHaveBeenCalled();
  expect(wire).not.toHaveBeenCalled();
});

test("claims by all four identifiers, saves the attempt first, and binds the verified channel to the only send", async () => {
  const result = await POST(request());
  expect(result.status).toBe(200);
  expect(result.headers.get("Cache-Control")).toBe("no-store");
  const payload = await result.json();
  expect(payload.outcomes.pending_approval).toBe(1);
  expect(JSON.stringify(payload)).not.toContain(phone);
  expect(db).toHaveBeenNthCalledWith(1, "claim_provider_payout_dispatch", {
    p_merchant_id: merchantId,
    p_channel_id: channelId,
    p_dispatch_key_id: dispatchKeyId,
    p_read_key_id: readKeyId,
    p_allow_dispatch: true,
    p_limit: 2,
  });
  const postIndex = wire.mock.calls.findIndex(
    ([, init]) => init?.method === "POST",
  );
  expect(db.mock.invocationCallOrder[1]).toBeLessThan(
    wire.mock.invocationCallOrder[postIndex],
  );
  expect(sends()).toHaveLength(1);
  const [, send] = sends()[0];
  expect(new Headers(send?.headers).get("Idempotency-Key")).toBe(dispatchId);
  expect(JSON.parse(String(send?.body))).toMatchObject({
    channelId,
    callbackUrl:
      "https://app.example.test/api/payments/palpluss/provider-payout-webhook",
    phone,
    amount,
    currency: "KES",
    reference,
  });
  expect(settlements()).toEqual([
    expect.objectContaining({
      p_outcome: "pending_approval",
      p_provider_id: approvalId,
    }),
  ]);
});

test.each([
  "merchant",
  "dispatch key",
  "read key",
  "required approval",
] as const)(
  "never starts sending when the authenticated %s cannot be verified",
  async (mismatch) => {
    if (mismatch === "merchant") merchantIdentity = payoutId;
    if (mismatch === "dispatch key") dispatchIdentity = payoutId;
    if (mismatch === "read key") readIdentity = payoutId;
    if (mismatch === "required approval") requireApproval = false;
    await POST(request());
    expect(sends()).toEqual([]);
    expect(db.mock.calls.map(([name]) => name)).not.toContain(
      "begin_provider_payout_dispatch",
    );
    expect(settlements()).toEqual([
      expect.objectContaining({ p_outcome: "deferred" }),
    ]);
  },
);

test("leaves already observed references and expired or stale begins unsent", async () => {
  discovered = [transaction];
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
  expect(sends()).toEqual([]);
  discovered = [];
  begin = { outcome: "stale" };
  expect((await (await POST(request())).json()).outcomes.stale).toBe(1);
  expect(sends()).toEqual([]);
  begin = {
    outcome: "sending",
    phone,
    reference,
    amount,
    currency: "KES",
    started_at: startedAt,
    claim_until: startedAt,
  };
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
  expect(sends()).toEqual([]);
});

test("after a lost POST acknowledgement, recovery is read-only and requires exact evidence", async () => {
  payoutResult = () => {
    throw new Error("Lost response");
  };
  await POST(request());
  expect(sends()).toHaveLength(1);
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
  useEvidence(true);
  await POST(request());
  expect(sends()).toHaveLength(1);
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "deferred" });
  discovered = [transaction];
  await POST(request());
  expect(sends()).toHaveLength(1);
  expect(settlements().at(-1)).toMatchObject({
    p_outcome: "completed",
    p_proof: {
      merchant_id: merchantId,
      transaction_id: transactionId,
      reference,
      amount,
      currency: "KES",
      phone,
      status: "SUCCESS",
      receipt,
      created_at: createdAt,
      debit_id: debitId,
      debit_at: debitAt,
    },
  });
});

test("monitoring works when sending is paused", async () => {
  process.env.PROVIDER_PAYOUT_DISPATCH_ENABLED = "false";
  useEvidence();
  await POST(request());
  expect(sends()).toEqual([]);
  expect(db.mock.calls[0][1].p_allow_dispatch).toBe(false);
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "completed" });
});

test.each(["REJECTED", "EXPIRED"])(
  "only releases a known %s approval with explicit no-execution evidence",
  async (status) => {
    useApproval();
    approval = { ...approval, status };
    await POST(request());
    expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });

    approval = { ...approval, executedAt: null, result: null };
    await POST(request());
    expect(sends()).toEqual([]);
    expect(settlements().at(-1)).toMatchObject({
      p_outcome: "not_sent",
      p_proof: {
        merchant_id: merchantId,
        approval_id: approvalId,
        action: "PAYOUT",
        amount,
        status,
        executed_at: null,
        result: null,
      },
    });

    approval = { ...approval, executedAt: occurredAt };
    await POST(request());
    expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
  },
);

test("only binds an executed approval with a matching transaction and channel", async () => {
  useApproval();
  approval = {
    ...approval,
    status: "EXECUTED",
    executedAt: occurredAt,
    result: { success: true, data: { ...transaction, channelId: payoutId } },
  };
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
  approval.result = { success: true, data: transaction };
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({
    p_outcome: "submitted",
    p_provider_id: transactionId,
  });
  expect(sends()).toEqual([]);
});

test.each(["REVERSED", "FAILED", "TIMEOUT"])(
  "releases a %s transfer only after matched debit and return principal",
  async (status) => {
    useEvidence();
    transactionState = { ...transaction, status, mpesaReceipt: null };
    credits = [];
    await POST(request());
    expect(settlements().at(-1)).toMatchObject({ p_outcome: "deferred" });
    credits = [{ ...credit, amount: amount - 1 }];
    await POST(request());
    expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
    credits = [credit];
    await POST(request());
    expect(settlements().at(-1)).toMatchObject({
      p_outcome: "returned",
      p_proof: {
        status,
        receipt: null,
        credit_id: creditId,
        debit_id: debitId,
        credit_at: creditAt,
      },
    });
    expect(sends()).toEqual([]);
  },
);

test("refuses to settle disputed merchant, read key, channel, amount, receipt, or timestamps", async () => {
  useEvidence();
  readIdentity = debitId;
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "deferred" });
  readIdentity = readKeyId;
  for (const changed of [
    { tenantId: payoutId },
    { channelId: payoutId },
    { amount: amount + 1 },
    { mpesaReceipt: null },
    { createdAt: "2026-01-01T00:00:01.000000Z" },
  ]) {
    transactionState = { ...transaction, ...changed };
    await POST(request());
    expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
  }
  expect(sends()).toEqual([]);
});

test("stops reading descending history after crossing the transaction's creation time", async () => {
  useEvidence();
  paymentCursor = "unneeded-old-history";
  payments = [
    debit,
    { ...debit, id: creditId, transactionId: payoutId, createdAt: startedAt },
  ];
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "completed" });
  expect(
    wire.mock.calls.filter(([url]) => String(url).includes("/wallets/history")),
  ).toHaveLength(1);
});

test("continues across equal timestamp pages and rejects duplicate movements and broken ordering", async () => {
  useEvidence();
  paymentCursor = "same-time";
  const sameTime = { ...debit, createdAt };
  payments = [sameTime];
  laterPayments = {
    "same-time": { items: [{ ...sameTime, id: creditId }], nextCursor: null },
  };
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
  laterPayments["same-time"].items = [
    { ...sameTime, id: creditId, transactionId: payoutId },
  ];
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "completed" });
  laterPayments["same-time"].items = [
    { ...sameTime, id: creditId, transactionId: payoutId, createdAt: debitAt },
  ];
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
});

test("pauses outbound sends when the callback signing key is missing or shared, while keeping monitoring available", async () => {
  const webhookSecret = process.env.PROVIDER_PAYOUT_WEBHOOK_SECRET;
  delete process.env.PROVIDER_PAYOUT_WEBHOOK_SECRET;
  await POST(request());
  expect(db.mock.calls[0][1].p_allow_dispatch).toBe(false);
  expect(sends()).toEqual([]);
  process.env.PROVIDER_PAYOUT_WEBHOOK_SECRET = webhookSecret;
  process.env.PALPLUSS_WEBHOOK_SECRET = webhookSecret?.replace(/=+$/, "");
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "deferred" });
  expect(sends()).toEqual([]);
  useEvidence();
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "completed" });
});

test("accepts terminal proof after the approval result is ambiguous, without another send", async () => {
  useApproval();
  approval = { ...approval, status: "FAILED" };
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
  discovered = [transaction];
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "completed" });
  expect(sends()).toEqual([]);
});

test("bounds reference preflight by queue age and still inspects within the clock tolerance", async () => {
  discovered = [{ ...transaction, reference: "other-reference" }];
  discoveryCursor = "second-page";
  nextDiscovery = {
    items: [
      {
        ...transaction,
        reference: "older-reference",
        createdAt: "2025-12-31T23:57:59.999999Z",
      },
    ],
    nextCursor: "previous-history",
    overview: { total: 1000 },
  };
  await POST(request());
  expect(sends()).toHaveLength(1);
  expect(
    wire.mock.calls.filter(([url]) => String(url).includes("/transactions?")),
  ).toHaveLength(2);

  nextDiscovery = {
    items: [{ ...transaction, createdAt: "2025-12-31T23:58:30.000000Z" }],
    nextCursor: null,
  };
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
  expect(sends()).toHaveLength(1);
});

test("uses the exact signed receipt alongside a receipt-less API confirmation", async () => {
  useEvidence();
  transactionState = { ...transaction, mpesaReceipt: undefined };
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
  signedReceipt = { receipt, conflict: false };
  await POST(request());
  expect(db).toHaveBeenCalledWith("get_provider_payout_receipt", {
    p_merchant_id: merchantId,
    p_payout_id: payoutId,
    p_transaction_id: transactionId,
  });
  expect(settlements().at(-1)).toMatchObject({
    p_outcome: "completed",
    p_proof: { receipt },
  });
  payments = [];
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "deferred" });
});

test("halts settlement if signed receipts conflict, disagree with the API, or cannot be verified", async () => {
  useEvidence();
  signedReceipt = { receipt: null, conflict: true };
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
  signedReceipt = { receipt: "RKL123A4B5", conflict: false };
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
  signedReceipt = { receipt };
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({ p_outcome: "deferred" });
});

test("can verify exact wallet return with no receipt field after provider failure", async () => {
  useEvidence();
  transactionState = {
    ...transaction,
    mpesaReceipt: undefined,
    status: "FAILED",
  };
  await POST(request());
  expect(settlements().at(-1)).toMatchObject({
    p_outcome: "returned",
    p_proof: { receipt: null, credit_id: creditId, debit_id: debitId },
  });
});

test.each([
  [400, "INVALID_PHONE"],
  [402, "INSUFFICIENT_SERVICE_BALANCE"],
  [403, "KYC_NOT_VERIFIED"],
])(
  "proves exact provider gateway refusal %i without inferring success",
  async (status, code) => {
    payoutResult = () =>
      Response.json(
        {
          success: false,
          error: {
            code,
            message: "Provider declined initiation.",
            details: {},
          },
          requestId: transactionId,
        },
        { status },
      );
    await POST(request());
    expect(sends()).toHaveLength(1);
    expect(settlements().at(-1)).toMatchObject({
      p_outcome: "not_sent",
      p_proof: {
        source: "gateway_rejection",
        merchant_id: merchantId,
        channel_id: channelId,
        reference,
        amount,
        status,
        code,
      },
    });
  },
);

test.each([
  [400, "INVALID_PHONE", { data: { transactionId } }],
  [400, "WRONG_CODE", {}],
  [403, "PAYOUT_ABOVE_KEY_LIMIT", {}],
  [409, "INSUFFICIENT_FUNDS", {}],
  [429, "B2C_PAYOUT_COOLDOWN", {}],
])(
  "holds off-contract or ambiguous provider refusal %i %s for review",
  async (status, code, extra) => {
    payoutResult = () =>
      Response.json(
        {
          success: false,
          error: {
            code,
            message: "Provider declined initiation.",
            details: {},
          },
          requestId: transactionId,
          ...extra,
        },
        { status },
      );
    await POST(request());
    expect(sends()).toHaveLength(1);
    expect(settlements().at(-1)).toMatchObject({ p_outcome: "review" });
  },
);

test.each(["evidence_mismatch", "conflict"] as const)(
  "flags a disputed %s database result for review with the same claim and no settlement proof",
  async (outcome) => {
    useEvidence();
    proofRejection = outcome;
    const result = await POST(request());
    expect((await result.json()).outcomes.review).toBe(1);
    expect(settlements()).toHaveLength(2);
    expect(settlements().at(-1)).toMatchObject({
      p_outcome: "review",
      p_claim_token: claimToken,
    });
    expect(settlements().at(-1)).not.toHaveProperty("p_proof");
    expect(sends()).toEqual([]);
  },
);
