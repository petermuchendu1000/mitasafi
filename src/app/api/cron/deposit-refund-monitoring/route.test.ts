/** @jest-environment node */

import { applyDepositRefundEvidence } from "@/lib/payments/apply-deposit-refund-evidence";
import { discoverPalplussDepositRefund } from "@/lib/payments/palpluss-deposit-refund-discovery";
import { verifyPalplussDepositRefund } from "@/lib/payments/palpluss-deposit-refund-evidence";
import { verifyPalplussDepositRefundReturn } from "@/lib/payments/palpluss-deposit-refund-return";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

jest.mock("@/lib/payments/apply-deposit-refund-evidence", () => ({
  applyDepositRefundEvidence: jest.fn(),
}));
jest.mock("@/lib/payments/palpluss-deposit-refund-discovery", () => ({
  discoverPalplussDepositRefund: jest.fn(),
}));
jest.mock("@/lib/payments/palpluss-deposit-refund-evidence", () => ({
  verifyPalplussDepositRefund: jest.fn(),
}));
jest.mock("@/lib/payments/palpluss-deposit-refund-return", () => ({
  verifyPalplussDepositRefundReturn: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const merchant = "81206b54-b9c0-41ce-9a81-4b1e4cc5f3ed";
const second = "f529ff23-8045-421d-8525-2a14ce168d73";
const authorization = "46489357-c665-445f-8d0f-274645bfb220";
const transactionId = "5053fd9e-41df-4f48-89a1-088f6fbb6ba1";
const apiKey = "synthetic_read_only_key_for_unit_tests";
const otherKey = "synthetic_other_key_for_unit_tests";
const secret = "fixture-cron-secret";
const reference = `DF-${authorization}`;
const check = {
  authorization_id: authorization,
  statement_id: "29619875-dddf-4289-bf2f-945c677f2d97",
  claim_token: "ceae210c-e5bf-40b5-861f-0d4d22d985f2",
  reference,
  amount: 12500.25,
  authorized_at: "2026-12-08T07:00:00+03:00",
  original_receipt: null,
  transaction_id: null,
};
const originalConfig = process.env.DEPOSIT_REFUND_MONITORING_ACCOUNTS;
const originalCron = process.env.CRON_SECRET;
const originalCollection = process.env.PALPLUSS_API_KEY;
const rpc = jest.fn();
const db = jest.fn();
const finish = (args: { p_outcome?: string }) => ({
  error: null,
  data: { outcome: "finished", provider_observation: args.p_outcome },
});
const makeRequest = (token?: string) =>
  new Request("https://example.test/api/cron/deposit-refund-monitoring", {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

beforeEach(() => {
  jest.resetAllMocks();
  process.env.CRON_SECRET = secret;
  process.env.DEPOSIT_REFUND_MONITORING_ACCOUNTS = JSON.stringify([
    { merchantId: merchant, apiKey },
  ]);
  delete process.env.PALPLUSS_API_KEY;
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockImplementation((name: string, args: object) => ({
    abortSignal: () => db(name, args),
  }));
  db.mockImplementation(async (name: string, args) =>
    name === "claim_lease_deposit_refund_checks"
      ? { error: null, data: { checks: [check] } }
      : finish(args),
  );
});

afterAll(() => {
  for (const [name, old] of [
    ["CRON_SECRET", originalCron],
    ["DEPOSIT_REFUND_MONITORING_ACCOUNTS", originalConfig],
    ["PALPLUSS_API_KEY", originalCollection],
  ] as const) {
    if (old === undefined) delete process.env[name];
    else process.env[name] = old;
  }
});

test("fails closed without scheduler authorization or an isolated merchant key", async () => {
  expect((await POST(makeRequest())).status).toBe(401);
  expect((await POST(makeRequest("wrong"))).status).toBe(401);
  process.env.PALPLUSS_API_KEY = apiKey;
  expect((await POST(makeRequest(secret))).status).toBe(503);
  delete process.env.PALPLUSS_API_KEY;
  process.env.DEPOSIT_REFUND_MONITORING_ACCOUNTS = JSON.stringify([
    { merchantId: merchant, apiKey },
    { merchantId: second, apiKey },
  ]);
  expect((await POST(makeRequest(secret))).status).toBe(503);
  expect(rpc).not.toHaveBeenCalled();
  expect(discoverPalplussDepositRefund).not.toHaveBeenCalled();
});

test("checks a configured merchant with its own key and leaves an incomplete payout pending", async () => {
  jest
    .mocked(discoverPalplussDepositRefund)
    .mockResolvedValue({ state: "terminal", transactionId, status: "SUCCESS" });
  jest.mocked(verifyPalplussDepositRefund).mockResolvedValue(null);
  const response = await POST(makeRequest(secret));
  expect(response.status).toBe(200);
  expect(discoverPalplussDepositRefund).toHaveBeenCalledWith({
    apiKey,
    merchantId: merchant,
    reference,
    amount: check.amount,
  });
  expect(rpc).toHaveBeenCalledWith("claim_lease_deposit_refund_checks", {
    p_merchant_id: merchant,
    p_limit: 2,
  });
  expect(rpc).toHaveBeenLastCalledWith("finish_lease_deposit_refund_check", {
    p_merchant_id: merchant,
    p_authorization_id: authorization,
    p_claim_token: check.claim_token,
    p_outcome: "pending",
  });
  const body = await response.text();
  expect(JSON.parse(body).outcomes.pending).toBe(1);
  expect(body).not.toContain(apiKey);
  expect(body).not.toContain(reference);
  expect(applyDepositRefundEvidence).not.toHaveBeenCalled();
});

test("checks reversals by original transaction ID and uses the recorded receipt for verification", async () => {
  db.mockImplementation(async (name: string, args) =>
    name === "claim_lease_deposit_refund_checks"
      ? {
          error: null,
          data: {
            checks: [
              {
                ...check,
                transaction_id: transactionId,
                original_receipt: "RF3456789Z",
              },
            ],
          },
        }
      : finish(args),
  );
  jest.mocked(discoverPalplussDepositRefund).mockResolvedValue({
    state: "terminal",
    transactionId,
    status: "REVERSED",
    returnCandidate: true,
  });
  jest.mocked(verifyPalplussDepositRefund).mockResolvedValue(null);
  await POST(makeRequest(secret));
  expect(discoverPalplussDepositRefund).toHaveBeenCalledWith({
    apiKey,
    merchantId: merchant,
    reference,
    amount: check.amount,
    transactionId,
  });
  expect(verifyPalplussDepositRefund).toHaveBeenCalledWith({
    apiKey,
    evidenceRequest: {
      authorizationId: authorization,
      merchantId: merchant,
      transactionId,
      status: "REVERSED",
      originalReceipt: "RF3456789Z",
    },
  });
  expect(rpc).toHaveBeenLastCalledWith(
    "finish_lease_deposit_refund_check",
    expect.objectContaining({ p_outcome: "review" }),
  );
  expect(applyDepositRefundEvidence).not.toHaveBeenCalled();
  expect(verifyPalplussDepositRefundReturn).not.toHaveBeenCalled();
});

test("keeps separate merchants moving when another merchant cannot claim records", async () => {
  process.env.DEPOSIT_REFUND_MONITORING_ACCOUNTS = JSON.stringify([
    { merchantId: merchant, apiKey },
    { merchantId: second, apiKey: otherKey },
  ]);
  db.mockImplementation(
    async (
      name: string,
      args: { p_merchant_id: string; p_outcome?: string },
    ) =>
      name === "claim_lease_deposit_refund_checks"
        ? args.p_merchant_id === merchant
          ? { error: null, data: { checks: [check] } }
          : { error: { message: "private failure" }, data: null }
        : finish(args),
  );
  jest
    .mocked(discoverPalplussDepositRefund)
    .mockResolvedValue({ state: "not_found" });
  const response = await POST(makeRequest(secret));
  expect(response.status).toBe(503);
  const body = await response.json();
  expect(body).toMatchObject({
    accounts: 2,
    failedAccounts: 1,
    outcomes: { not_found: 1 },
  });
  expect(JSON.stringify(body)).not.toContain("private");
  expect(discoverPalplussDepositRefund).toHaveBeenCalledTimes(1);
});

test("counts the stored outcome when a duplicate success is under review", async () => {
  const evidence = {
    authorizationId: authorization,
    eventId: "deposit-refund-success:test",
    transaction: {
      id: transactionId,
      merchantId: merchant,
      type: "B2C",
      status: "SUCCESS",
      reference,
      amount: check.amount,
      currency: "KES",
      phone: "254712345678",
      receipt: "RF3456789Z",
      occurredAt: check.authorized_at,
      livemode: true,
    },
    wallet: {
      id: "wallet:test-debit",
      transactionId,
      merchantId: merchant,
      wallet: "b2c",
      entryType: "B2C_WITHDRAWAL",
      direction: "DEBIT",
      amount: check.amount,
      currency: "KES",
      occurredAt: check.authorized_at,
      livemode: true,
    },
  } satisfies NonNullable<
    Awaited<ReturnType<typeof verifyPalplussDepositRefund>>
  >;
  jest
    .mocked(discoverPalplussDepositRefund)
    .mockResolvedValue({ state: "terminal", transactionId, status: "SUCCESS" });
  jest.mocked(verifyPalplussDepositRefund).mockResolvedValue(evidence);
  jest.mocked(applyDepositRefundEvidence).mockResolvedValue("duplicate");
  db.mockImplementation(async (name: string) =>
    name === "claim_lease_deposit_refund_checks"
      ? { error: null, data: { checks: [check] } }
      : finish({ p_outcome: "review" }),
  );
  const response = await POST(makeRequest(secret));
  expect(response.status).toBe(200);
  expect(applyDepositRefundEvidence).toHaveBeenCalledWith(evidence);
  expect(rpc).toHaveBeenLastCalledWith(
    "finish_lease_deposit_refund_check",
    expect.objectContaining({ p_outcome: "reconciled" }),
  );
  expect(await response.json()).toMatchObject({
    outcomes: { review: 1, reconciled: 0 },
  });
});

test("does not report a check as saved after its claim expires", async () => {
  jest
    .mocked(discoverPalplussDepositRefund)
    .mockResolvedValue({ state: "not_found" });
  db.mockImplementation(async (name: string) =>
    name === "claim_lease_deposit_refund_checks"
      ? { error: null, data: { checks: [check] } }
      : { error: null, data: { outcome: "stale" } },
  );
  const response = await POST(makeRequest(secret));
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    outcomes: { not_found: 0, unavailable: 1 },
  });
});

test("reports a provider outage while keeping the stored pending observation", async () => {
  jest.mocked(discoverPalplussDepositRefund).mockResolvedValue({
    state: "unavailable",
  });
  db.mockImplementation(async (name: string) =>
    name === "claim_lease_deposit_refund_checks"
      ? { error: null, data: { checks: [check] } }
      : finish({ p_outcome: "pending" }),
  );
  const response = await POST(makeRequest(secret));
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    failedChecks: 1,
    outcomes: { pending: 1, unavailable: 0 },
  });
});

const returnedPayout = {
  state: "terminal",
  status: "REVERSED",
  returnCandidate: true,
  transactionId,
} as const;
const returnProof = {
  merchantId: merchant,
  authorizationId: authorization,
  transactionId,
  reference,
  amount: check.amount,
  currency: "KES",
  phone: "254712345678",
  debitId: "3c90c3cc-0d44-4b50-8888-8dd25736052a",
  creditId: "77a4bbd2-9607-416a-8f63-4715f565752e",
  createdAt: "2026-12-08T04:05:00Z",
  debitAt: "2026-12-08T04:05:00Z",
  creditAt: "2026-12-08T04:07:15Z",
  reversedAt: "2026-12-08T04:07:15Z",
} as const;

test.each(["closed", "duplicate"] as const)(
  "counts a verified wallet return after the database reports %s",
  async (outcome) => {
    jest
      .mocked(discoverPalplussDepositRefund)
      .mockResolvedValue(returnedPayout);
    jest
      .mocked(verifyPalplussDepositRefundReturn)
      .mockResolvedValue(returnProof);
    db.mockImplementation(async (name: string) =>
      name === "claim_lease_deposit_refund_checks"
        ? { error: null, data: { checks: [check] } }
        : { error: null, data: { outcome } },
    );
    const response = await POST(makeRequest(secret));
    expect(response.status).toBe(200);
    expect(verifyPalplussDepositRefundReturn).toHaveBeenCalledWith({
      merchantId: merchant,
      apiKey,
      authorizationId: authorization,
      transactionId,
      amount: check.amount,
      reference,
      authorizedAt: check.authorized_at,
    });
    expect(rpc).toHaveBeenLastCalledWith(
      "close_returned_lease_deposit_refund_attempt",
      {
        p_merchant_id: merchant,
        p_authorization_id: authorization,
        p_claim_token: check.claim_token,
        p_transaction_id: transactionId,
        p_reference: reference,
        p_amount: check.amount,
        p_currency: "KES",
        p_phone: returnProof.phone,
        p_debit_id: returnProof.debitId,
        p_credit_id: returnProof.creditId,
        p_created_at: returnProof.createdAt,
        p_debit_at: returnProof.debitAt,
        p_credit_at: returnProof.creditAt,
        p_reversed_at: returnProof.reversedAt,
      },
    );
    expect(applyDepositRefundEvidence).not.toHaveBeenCalled();
    const body = await response.text();
    expect(JSON.parse(body)).toMatchObject({
      outcomes: { returned: 1, reconciled: 0 },
    });
    expect(body).not.toContain(returnProof.phone);
    expect(body).not.toContain(returnProof.debitId);
  },
);

test("keeps an incomplete pre-delivery return under review", async () => {
  jest.mocked(discoverPalplussDepositRefund).mockResolvedValue(returnedPayout);
  jest.mocked(verifyPalplussDepositRefundReturn).mockResolvedValue(null);
  const response = await POST(makeRequest(secret));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    outcomes: { review: 1, returned: 0 },
  });
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenLastCalledWith(
    "finish_lease_deposit_refund_check",
    expect.objectContaining({
      p_outcome: "review",
    }),
  );
});

test("holds contradictory return evidence for review without releasing the authorization", async () => {
  jest.mocked(discoverPalplussDepositRefund).mockResolvedValue(returnedPayout);
  jest.mocked(verifyPalplussDepositRefundReturn).mockResolvedValue(returnProof);
  db.mockImplementation(async (name: string, args) => {
    if (name === "claim_lease_deposit_refund_checks")
      return { error: null, data: { checks: [check] } };
    if (name === "close_returned_lease_deposit_refund_attempt")
      return { error: null, data: { outcome: "review" } };
    return finish(args);
  });
  const response = await POST(makeRequest(secret));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    outcomes: { review: 1, returned: 0 },
  });
});
