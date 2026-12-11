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
const mockFetch = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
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
      { merchantId: merchant, apiKey: "fixture_read_only_monitor_key" },
    ]),
  };
  mockFetch.mockReset();
  global.fetch = mockFetch;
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
  for (const privateValue of [phone, apiKey, approval, authorization])
    expect(body).not.toContain(privateValue);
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
    outcome: "blocked",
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
  { status: "REJECTED", outcome: "blocked" },
  { status: "EXPIRED", outcome: "blocked" },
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

test("continues to resolve an existing approval after new approvals are disabled", async () => {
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
      }),
    );
  const response = await POST(request(secret));
  expect(await response.json()).toMatchObject({ outcomes: { blocked: 1 } });
  expect(outbound()).toHaveLength(0);
});
