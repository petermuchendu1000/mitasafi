/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const merchant = "81206b54-b9c0-41ce-9a81-4b1e4cc5f3ed";
const key = "f529ff23-8045-421d-8525-2a14ce168d73";
const channel = "29619875-dddf-4289-bf2f-945c677f2d97";
const authorization = "46489357-c665-445f-8d0f-274645bfb220";
const approval = "77a4bbd2-9607-416a-8f63-4715f565752e";
const providerTransaction = "5053fd9e-41df-4f48-89a1-088f6fbb6ba1";
const apiKey = "pp_live_fixture_write_key_only";
const monitorApiKey = "pp_test_fixture_read_only_monitor_key";
const monitorAuthorization = `Basic ${Buffer.from(`${monitorApiKey}:`).toString("base64")}`;
const phone = "254712345678";
const secret = "dispatch-fixture-cron";
const reference = `DF-${authorization}`;
const baseJob = {
  authorization_id: authorization,
  claim_token: "ceae210c-e5bf-40b5-861f-0d4d22d985f2",
  reference,
  amount: 1150.25,
  currency: "KES",
};
const transaction = {
  transactionId: providerTransaction,
  tenantId: merchant,
  type: "B2C",
  status: "PENDING",
  amount: baseJob.amount,
  currency: "KES",
  reference,
  phone,
};
const account = {
  merchantId: merchant,
  keyId: key,
  channelId: channel,
  apiKey,
};
const providerKey = {
  id: key,
  mode: "live",
  livemode: true,
  kind: "MCP",
  scopes: ["channels:read", "transactions:read", "payouts:write"],
  policy: { approvals: { payouts: true } },
};
const monitorKey = {
  id: "c5087567-7a27-4799-a9f7-827f6c199723",
  mode: "live",
  livemode: true,
  kind: "MCP",
  scopes: ["transactions:read", "wallets:read"],
};
const mockFetch = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
const mockMonitorFetch = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
const database = jest.fn();
const outbound = () =>
  mockFetch.mock.calls.filter(([, init]) => init?.method === "POST");
const fixtureEnv = process.env;
const actualFetch = global.fetch;

const request = (token?: string) =>
  new Request("https://example.test", {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
const json = (data: unknown, status = 200) =>
  Response.json({ success: true, data }, { status });
function dbResult(data: unknown) {
  return { data, error: null };
}

beforeEach(() => {
  process.env = {
    ...fixtureEnv,
    CRON_SECRET: secret,
    DEPOSIT_REFUND_DISPATCH_ENABLED: "true",
    DEPOSIT_REFUND_DISPATCH_ACCOUNTS: JSON.stringify([account]),
    DEPOSIT_REFUND_MONITORING_ACCOUNTS: JSON.stringify([
      { merchantId: merchant, apiKey: monitorApiKey },
    ]),
  };
  mockFetch.mockReset();
  mockMonitorFetch.mockReset();
  mockMonitorFetch.mockImplementation(async () => json(monitorKey));
  global.fetch = (input, options) =>
    new Headers(options?.headers).get("Authorization") === monitorAuthorization
      ? mockMonitorFetch(input, options)
      : mockFetch(input, options);
  database.mockReset();
  jest.mocked(createAdminClient).mockReturnValue({
    rpc: (name: string, args: object) => ({
      abortSignal: () => database(name, args),
    }),
  } as unknown as ReturnType<typeof createAdminClient>);
  database.mockImplementation(
    async (name: string, args: { p_outcome?: string }) => {
      switch (name) {
        case "claim_lease_deposit_refund_dispatch":
          return dbResult({
            jobs: [{ ...baseJob, kind: "dispatch", provider_id: null }],
          });
        case "begin_lease_deposit_refund_dispatch":
          return dbResult({
            ...baseJob,
            phone,
            outcome: "sending",
            claim_until: new Date(Date.now() + 60_000).toISOString(),
          });
        case "record_lease_deposit_refund_non_send":
          return dbResult({ outcome: "recorded" });
        case "finish_lease_deposit_refund_recheck":
          return dbResult({ outcome: "finished" });
        default:
          return dbResult({
            outcome: "finished",
            state: args.p_outcome === "deferred" ? "queued" : args.p_outcome,
          });
      }
    },
  );
  mockFetch.mockImplementation(async (input) => {
    const url = new URL(String(input));
    switch (url.pathname) {
      case "/v1/api-key":
        return json(providerKey);
      case `/v1/payment-wallet/channels/${channel}`:
        return json({ id: channel, tenantId: merchant });
      case "/v1/transactions":
        return json({ items: [], nextCursor: null });
      case "/v1/b2c/payouts":
        return json(
          {
            status: "PENDING_APPROVAL",
            action: "PAYOUT",
            approvalId: approval,
          },
          202,
        );
      default:
        throw Error("Unexpected request");
    }
  });
});
afterEach(() => {
  process.env = fixtureEnv;
  global.fetch = actualFetch;
});

test("requires the cron secret, enablement and a distinct read-only monitor", async () => {
  expect((await POST(request())).status).toBe(401);
  delete process.env.DEPOSIT_REFUND_DISPATCH_ENABLED;
  expect((await POST(request(secret))).status).toBe(503);
  process.env.DEPOSIT_REFUND_DISPATCH_ENABLED = "true";
  process.env.DEPOSIT_REFUND_MONITORING_ACCOUNTS = JSON.stringify([
    { merchantId: merchant, apiKey },
  ]);
  expect((await POST(request(secret))).status).toBe(503);
  expect(mockFetch).not.toHaveBeenCalled();
  expect(database).not.toHaveBeenCalled();
});

test("checks the merchant and opens a single exact approval with portable idempotency", async () => {
  const response = await POST(request(secret));
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(JSON.parse(body)).toMatchObject({ outcomes: { pending_approval: 1 } });
  for (const privateValue of [phone, apiKey, monitorApiKey, approval, authorization])
    expect(body).not.toContain(privateValue);
  expect(mockMonitorFetch).toHaveBeenCalledTimes(1);
  expect(mockMonitorFetch).toHaveBeenCalledWith(
    "https://api.palpluss.com/v1/api-key",
    expect.objectContaining({ method: "GET" }),
  );
  expect(
    mockFetch.mock.calls.map(([url]) => new URL(String(url)).pathname),
  ).toEqual([
    "/v1/api-key",
    `/v1/payment-wallet/channels/${channel}`,
    "/v1/transactions",
    "/v1/api-key",
    "/v1/b2c/payouts",
  ]);
  const [[url, options]] = outbound();
  expect(url).toBe("https://api.palpluss.com/v1/b2c/payouts");
  expect(options).toMatchObject({
    redirect: "error",
    headers: { "Idempotency-Key": authorization },
  });
  expect(JSON.parse(String(options?.body))).toEqual({
    amount: baseJob.amount,
    currency: "KES",
    phone,
    reference,
    description: "Security deposit refund",
  });
  expect(database).toHaveBeenLastCalledWith(
    "finish_lease_deposit_refund_dispatch",
    expect.objectContaining({
      p_outcome: "pending_approval",
      p_provider_id: approval,
    }),
  );
});

test("requires a configured monitoring credential for the dispatch merchant", async () => {
  delete process.env.DEPOSIT_REFUND_MONITORING_ACCOUNTS;
  expect((await POST(request(secret))).status).toBe(503);
  expect(mockMonitorFetch).not.toHaveBeenCalled();
  expect(mockFetch).not.toHaveBeenCalled();
  expect(database).not.toHaveBeenCalled();
});

test.each([
  ["test mode", () => json({ ...monitorKey, mode: "test", livemode: false })],
  [
    "write scope",
    () => json({ ...monitorKey, scopes: ["transactions:read", "payouts:write"] }),
  ],
  ["missing metadata", () => json(null)],
  ["unavailable provider", () => new Response(null, { status: 503 })],
] as const)(
  "defers a new payout when its separate monitor reports %s",
  async (_scenario, response) => {
    mockMonitorFetch.mockResolvedValueOnce(response());
    const dispatchResponse = await POST(request(secret));
    expect(dispatchResponse.status).toBe(503);
    expect(await dispatchResponse.json()).toMatchObject({
      success: false,
      failedAccounts: 0,
      failedMonitorChecks: 1,
      outcomes: { deferred: 1 },
    });
    expect(database.mock.calls.map(([name]) => name)).toEqual([
      "claim_lease_deposit_refund_dispatch",
      "finish_lease_deposit_refund_dispatch",
    ]);
    expect(database).toHaveBeenLastCalledWith(
      "finish_lease_deposit_refund_dispatch",
      expect.objectContaining({ p_outcome: "deferred" }),
    );
    expect(outbound()).toHaveLength(0);
  },
);

test.each([
  "wrong merchant",
  "approvals off",
  "existing transfer",
  "incomplete search",
  "lost key policy",
] as const)(
  "stops before the irreversible begin when preflight finds %s",
  async (edge) => {
    if (edge === "approvals off") {
      mockFetch.mockResolvedValueOnce(
        json({ ...providerKey, policy: { approvals: { payouts: false } } }),
      );
    } else {
      mockFetch
        .mockResolvedValueOnce(json(providerKey))
        .mockResolvedValueOnce(
          json({
            id: channel,
            tenantId: edge === "wrong merchant" ? key : merchant,
          }),
        )
        .mockResolvedValueOnce(
          json(
            edge === "incomplete search"
              ? { items: [] }
              : {
                  items: edge === "existing transfer" ? [transaction] : [],
                  nextCursor: null,
                },
          ),
        )
        .mockResolvedValueOnce(json({ ...providerKey, id: channel }));
    }
    const response = await POST(request(secret));
    expect(response.status).toBe(200);
    expect(await response.clone().json()).toMatchObject({
      success: true,
      failedMonitorChecks: 0,
    });
    expect(outbound()).toHaveLength(0);
    expect(database.mock.calls.map(([name]) => name)).not.toContain(
      "begin_lease_deposit_refund_dispatch",
    );
    expect(database).toHaveBeenLastCalledWith(
      "finish_lease_deposit_refund_dispatch",
      expect.objectContaining({
        p_outcome: edge === "existing transfer" ? "review" : "deferred",
      }),
    );
  },
);

test("records a transport timeout as ambiguous after a single send", async () => {
  mockFetch
    .mockResolvedValueOnce(json(providerKey))
    .mockResolvedValueOnce(json({ id: channel, tenantId: merchant }))
    .mockResolvedValueOnce(json({ items: [], nextCursor: null }))
    .mockResolvedValueOnce(json(providerKey))
    .mockRejectedValueOnce(new Error("synthetic timeout"));
  const response = await POST(request(secret));
  expect(await response.json()).toMatchObject({ outcomes: { review: 1 } });
  expect(outbound()).toHaveLength(1);
  expect(database).toHaveBeenLastCalledWith(
    "finish_lease_deposit_refund_dispatch",
    expect.objectContaining({ p_outcome: "review" }),
  );
});

test.each([
  {
    reply: () =>
      Response.json(
        { success: false, error: { code: "INSUFFICIENT_FUNDS" } },
        { status: 409 },
      ),
    outcome: "review",
  },
  {
    reply: () =>
      Response.json(
        { success: false, error: { code: "IDEMPOTENCY_CONFLICT" } },
        { status: 409 },
      ),
    outcome: "review",
  },
  {
    reply: () => json({ ...transaction, tenantId: key }),
    outcome: "review",
  },
])(
  "records a provider response as $outcome without sending it again",
  async ({ reply, outcome }) => {
    mockFetch
      .mockResolvedValueOnce(json(providerKey))
      .mockResolvedValueOnce(json({ id: channel, tenantId: merchant }))
      .mockResolvedValueOnce(json({ items: [], nextCursor: null }))
      .mockResolvedValueOnce(json(providerKey))
      .mockResolvedValueOnce(reply());
    const response = await POST(request(secret));
    expect(await response.json()).toMatchObject({ outcomes: { [outcome]: 1 } });
    expect(outbound()).toHaveLength(1);
  },
);

test("counts the database's conflict decision instead of the proposed acknowledgement", async () => {
  database
    .mockResolvedValueOnce(
      dbResult({ jobs: [{ ...baseJob, kind: "dispatch", provider_id: null }] }),
    )
    .mockResolvedValueOnce(
      dbResult({
        ...baseJob,
        phone,
        outcome: "sending",
        claim_until: new Date(Date.now() + 60_000).toISOString(),
      }),
    )
    .mockResolvedValueOnce(dbResult({ outcome: "finished", state: "review" }));
  const response = await POST(request(secret));
  expect(await response.json()).toMatchObject({
    outcomes: { review: 1, pending_approval: 0 },
  });
  expect(outbound()).toHaveLength(1);
});

test.each([
  { status: "PENDING_APPROVAL", outcome: "deferred" },
  { status: "REJECTED", outcome: "review" },
  { status: "EXPIRED", outcome: "review" },
  { status: "FAILED", outcome: "review" },
  { status: "EXECUTED", outcome: "submitted" },
])(
  "polls $status approvals with GET only and records $outcome",
  async ({ status, outcome }) => {
    database.mockResolvedValueOnce(
      dbResult({
        jobs: [{ ...baseJob, kind: "approval", provider_id: approval }],
      }),
    );
    mockFetch
      .mockResolvedValueOnce(json(providerKey))
      .mockResolvedValueOnce(json({ id: channel, tenantId: merchant }))
      .mockResolvedValueOnce(
        json({
          id: approval,
          action: "PAYOUT",
          status,
          amount: baseJob.amount,
          result: transaction,
        }),
      );
    const response = await POST(request(secret));
    expect(await response.json()).toMatchObject({ outcomes: { [outcome]: 1 } });
    expect(outbound()).toHaveLength(0);
    expect(database).toHaveBeenLastCalledWith(
      "finish_lease_deposit_refund_dispatch",
      expect.objectContaining({
        p_outcome: outcome,
        ...(outcome === "submitted" && { p_provider_id: providerTransaction }),
      }),
    );
  },
);

test("checks an existing approval after the PalPluss key policy stops requiring new approvals", async () => {
  database.mockResolvedValueOnce(
    dbResult({
      jobs: [{ ...baseJob, kind: "approval", provider_id: approval }],
    }),
  );
  mockFetch
    .mockResolvedValueOnce(
      json({ ...providerKey, policy: { approvals: { payouts: false } } }),
    )
    .mockResolvedValueOnce(json({ id: channel, tenantId: merchant }))
    .mockResolvedValueOnce(
      json({
        id: approval,
        action: "PAYOUT",
        status: "EXPIRED",
        amount: baseJob.amount,
        executedAt: null,
        result: null,
      }),
    );
  const response = await POST(request(secret));
  expect(await response.json()).toMatchObject({
    outcomes: { non_send_evidence: 1, submitted: 0 },
  });
  expect(outbound()).toHaveLength(0);
});

test.each([
  { kind: "approval", status: "EXPIRED" },
  { kind: "approval", status: "REJECTED" },
  { kind: "recheck", status: "EXPIRED" },
  { kind: "recheck", status: "REJECTED" },
])(
  "records $status evidence for a saved $kind using authenticated GET",
  async ({ kind, status }) => {
    mockMonitorFetch.mockRejectedValueOnce(new Error("Synthetic monitor outage"));
    database.mockResolvedValueOnce(
      dbResult({ jobs: [{ ...baseJob, kind, provider_id: approval }] }),
    );
    mockFetch
      .mockResolvedValueOnce(json(providerKey))
      .mockResolvedValueOnce(json({ id: channel, tenantId: merchant }))
      .mockResolvedValueOnce(
        json({
          id: approval,
          action: "PAYOUT",
          status,
          amount: baseJob.amount,
          executedAt: null,
          result: null,
        }),
      );

    const response = await POST(request(secret));
    expect(response.status).toBe(200);
    expect(mockMonitorFetch).not.toHaveBeenCalled();
    const body = await response.text();
    expect(JSON.parse(body)).toMatchObject({
      outcomes: { non_send_evidence: 1, submitted: 0, rechecked: 0 },
    });
    for (const privateValue of [approval, authorization, merchant, key, apiKey])
      expect(body).not.toContain(privateValue);
    expect(
      mockFetch.mock.calls.map(([url, init]) => [
        new URL(String(url)).pathname,
        init?.method,
      ]),
    ).toEqual([
      ["/v1/api-key", "GET"],
      [`/v1/payment-wallet/channels/${channel}`, "GET"],
      [`/v1/approvals/${approval}`, "GET"],
    ]);
    expect(database.mock.calls.map(([name]) => name)).toEqual([
      "claim_lease_deposit_refund_dispatch",
      "record_lease_deposit_refund_non_send",
    ]);
    expect(database).toHaveBeenLastCalledWith(
      "record_lease_deposit_refund_non_send",
      {
        p_merchant_id: merchant,
        p_provider_key_id: key,
        p_authorization_id: authorization,
        p_claim_token: baseJob.claim_token,
        p_evidence: {
          merchant_id: merchant,
          approval_id: approval,
          action: "PAYOUT",
          status,
          amount: baseJob.amount,
          executed_at: null,
          result: null,
          reference,
        },
      },
    );
  },
);

test.each([
  { status: "PENDING_APPROVAL" },
  { status: "APPROVED" },
  { status: "FAILED" },
  { status: "EXECUTED", result: transaction },
  { status: "EXPIRED", id: providerTransaction },
  { status: "EXPIRED", amount: 10 },
  { status: "EXPIRED", executedAt: undefined },
  { status: "EXPIRED", executedAt: "2026-12-10T12:10:00Z" },
  { status: "EXPIRED", result: undefined },
  { status: "EXPIRED", result: transaction },
  { status: "EXPIRED", livemode: false },
])("finishes a recheck without non-send evidence for %j", async (override) => {
  database.mockResolvedValueOnce(
    dbResult({
      jobs: [{ ...baseJob, kind: "recheck", provider_id: approval }],
    }),
  );
  mockFetch
    .mockResolvedValueOnce(json(providerKey))
    .mockResolvedValueOnce(json({ id: channel, tenantId: merchant }))
    .mockResolvedValueOnce(
      json({
        id: approval,
        action: "PAYOUT",
        amount: baseJob.amount,
        executedAt: null,
        result: null,
        ...override,
      }),
    );

  const response = await POST(request(secret));
  expect(await response.json()).toMatchObject({
    outcomes: { rechecked: 1, non_send_evidence: 0, submitted: 0 },
  });
  expect(outbound()).toHaveLength(0);
  expect(database.mock.calls.map(([name]) => name)).toEqual([
    "claim_lease_deposit_refund_dispatch",
    "finish_lease_deposit_refund_recheck",
  ]);
});

test("finishes a read-only recheck after PalPluss's approval lookup times out", async () => {
  database.mockResolvedValueOnce(
    dbResult({
      jobs: [{ ...baseJob, kind: "recheck", provider_id: approval }],
    }),
  );
  mockFetch
    .mockResolvedValueOnce(json(providerKey))
    .mockResolvedValueOnce(json({ id: channel, tenantId: merchant }))
    .mockRejectedValueOnce(new Error("synthetic approval timeout"));

  const response = await POST(request(secret));
  expect(await response.json()).toMatchObject({
    outcomes: { rechecked: 1, non_send_evidence: 0 },
  });
  expect(outbound()).toHaveLength(0);
  expect(database.mock.calls.map(([name]) => name)).toEqual([
    "claim_lease_deposit_refund_dispatch",
    "finish_lease_deposit_refund_recheck",
  ]);
});

test.each([
  { status: 400, code: "INVALID_PHONE" },
  { status: 402, code: "INSUFFICIENT_SERVICE_BALANCE" },
  { status: 403, code: "KYC_NOT_VERIFIED" },
])(
  "records a definitive $status rejection tied to the original send claim",
  async ({ status, code }) => {
    mockFetch
      .mockResolvedValueOnce(json(providerKey))
      .mockResolvedValueOnce(json({ id: channel, tenantId: merchant }))
      .mockResolvedValueOnce(json({ items: [], nextCursor: null }))
      .mockResolvedValueOnce(json(providerKey))
      .mockResolvedValueOnce(
        Response.json(
          {
            success: false,
            requestId: providerTransaction,
            error: {
              code,
              message: "Synthetic provider rejection.",
              details: {},
            },
          },
          { status },
        ),
      );

    const response = await POST(request(secret));
    expect(await response.json()).toMatchObject({
      outcomes: { non_send_evidence: 1, review: 0, submitted: 0 },
    });
    expect(outbound()).toHaveLength(1);
    expect(database.mock.calls.map(([name]) => name)).toEqual([
      "claim_lease_deposit_refund_dispatch",
      "begin_lease_deposit_refund_dispatch",
      "record_lease_deposit_refund_non_send",
    ]);
    expect(database).toHaveBeenLastCalledWith(
      "record_lease_deposit_refund_non_send",
      {
        p_merchant_id: merchant,
        p_provider_key_id: key,
        p_authorization_id: authorization,
        p_claim_token: baseJob.claim_token,
        p_evidence: {
          source: "gateway_rejection",
          merchant_id: merchant,
          channel_id: channel,
          reference,
          amount: baseJob.amount,
          status,
          code,
        },
      },
    );
  },
);

test.each([
  { status: 400, requestId: undefined, details: {} },
  {
    status: 400,
    requestId: providerTransaction,
    details: { transactionId: providerTransaction },
  },
  { status: 403, requestId: providerTransaction, details: {} },
])(
  "keeps unmatched rejection %j under review",
  async ({ status, requestId, details }) => {
    mockFetch
      .mockResolvedValueOnce(json(providerKey))
      .mockResolvedValueOnce(json({ id: channel, tenantId: merchant }))
      .mockResolvedValueOnce(json({ items: [], nextCursor: null }))
      .mockResolvedValueOnce(json(providerKey))
      .mockResolvedValueOnce(
        Response.json(
          {
            success: false,
            requestId,
            error: {
              code: "INVALID_PHONE",
              message: "Synthetic provider rejection.",
              details,
            },
          },
          { status },
        ),
      );

    const response = await POST(request(secret));
    expect(await response.json()).toMatchObject({
      outcomes: { non_send_evidence: 0, review: 1 },
    });
    expect(outbound()).toHaveLength(1);
    expect(database).toHaveBeenLastCalledWith(
      "finish_lease_deposit_refund_dispatch",
      expect.objectContaining({ p_outcome: "review" }),
    );
  },
);
