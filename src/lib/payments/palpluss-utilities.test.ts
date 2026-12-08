/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import {
  findPalplussTransaction,
  getPalplussTransaction,
  initiatePalplussStk,
  PalplussApiError,
  type PalplussStkTransaction,
} from "./palpluss";
import {
  applyUtilityPalplussTransaction,
  readUtilityCheckout,
  recoverPalplussUtilities,
  startUtilityCheckout,
} from "./palpluss-utilities";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("./palpluss", () => ({
  ...jest.requireActual("./palpluss"),
  findPalplussTransaction: jest.fn(),
  getPalplussTransaction: jest.fn(),
  initiatePalplussStk: jest.fn(),
}));

const actor = "e041bf7e-1221-4d67-919f-21e4526f79cd";
const invoice = "3f92bd4a-46e3-42d0-8646-3f31ac45ef98";
const channelId = "d6ec12e1-79f6-4996-88cb-48062408e694";
const attempt = "7cde4c40-7d9a-42c5-a030-5c3e54a1e1d2";
const transactionId = "3340c86a-d66b-4c60-afa7-e0b13a063f43";
const phone = "254700110220";
const reference = "UA1234567890";
const amount = 1_430.25;

const config = {
  apiKey: "pp_live_fixture",
  webhookSecret: "fixture",
  mode: "live" as const,
  callbackUrl: "https://example.invalid/api/payments/palpluss/webhook",
  bookingChannelId: null,
};
const created = {
  outcome: "created",
  status: "initiating",
  invoice_id: invoice,
  amount,
  currency: "KES",
  attempt_id: attempt,
  merchant_reference: reference,
  provider_transaction_id: null,
  channel_id: channelId,
  phone,
};
const started = {
  ...created,
  outcome: "pending",
  status: "pending",
  provider_transaction_id: transactionId,
};
const paid = {
  ...started,
  outcome: "paid",
  status: "paid",
  receipt: "A01B23C456",
  paid_on: "2026-12-08",
};
const transaction: PalplussStkTransaction = {
  id: transactionId,
  type: "STK",
  tenantId: null,
  channelId,
  reference,
  amount,
  currency: "KES",
  phone,
  status: "PENDING",
  receipt: null,
  updatedAt: "2026-12-07T22:00:00Z",
  providerCheckoutId: null,
};
const success = {
  ...transaction,
  status: "SUCCESS",
  receipt: paid.receipt,
} as const;
const rpc = jest.fn();
const abortSignal = jest.fn();
const set = (data: unknown, error: unknown = null) =>
  abortSignal.mockResolvedValueOnce({ data, error });
const start = () => startUtilityCheckout(actor, invoice, amount, phone, config);

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal });
  jest.mocked(initiatePalplussStk).mockResolvedValue(transaction);
});

test("issues only the amount and destination reserved by the server and exposes no private gateway fields", async () => {
  set(created);
  set({ outcome: "bound" });
  set(started);
  await expect(start()).resolves.toEqual({
    success: true,
    quote: null,
    attempt: { id: attempt, amount, status: "pending", receipt: null },
    unavailableReason: undefined,
  });
  expect(rpc).toHaveBeenNthCalledWith(1, "prepare_utility_payment", {
    p_actor_id: actor,
    p_invoice_id: invoice,
    p_expected_amount: amount,
    p_phone: phone,
  });
  expect(initiatePalplussStk).toHaveBeenCalledWith(config, {
    phone,
    amount,
    reference,
    channelId,
    description: "Utility bill",
    idempotencyKey: attempt,
  });
  expect(rpc).toHaveBeenNthCalledWith(2, "bind_utility_payment", {
    p_attempt_id: attempt,
    p_provider_transaction_id: transactionId,
    p_merchant_reference: reference,
    p_channel_id: channelId,
    p_amount: amount,
    p_currency: "KES",
  });
});

test("returns the existing attempt during a simultaneous or replayed request", async () => {
  set(started);
  set(started);
  await expect(start()).resolves.toMatchObject({
    attempt: { id: attempt, status: "pending" },
  });
  expect(initiatePalplussStk).not.toHaveBeenCalled();
});

test.each([
  ["different amount", { amount: amount + 0.01 }],
  ["different phone", { phone: "254700110221" }],
  ["different invoice", { invoice_id: actor }],
  ["different reference type", { merchant_reference: "RA1234567890" }],
])("never sends a prompt with a %s reservation", async (_name, changes) => {
  set({ ...created, ...changes });
  await expect(start()).resolves.toBeNull();
  expect(initiatePalplussStk).not.toHaveBeenCalled();
});

test("keeps an ambiguous start held for reconciliation", async () => {
  set(created);
  set({ ...created, outcome: "pending" });
  jest
    .mocked(initiatePalplussStk)
    .mockRejectedValueOnce(new PalplussApiError());
  await expect(start()).resolves.toMatchObject({
    attempt: { status: "starting" },
    quote: null,
  });
  expect(rpc.mock.calls.map(([name]) => name)).toEqual([
    "prepare_utility_payment",
    "get_utility_checkout",
  ]);
});

const agedReview = {
  ...created,
  outcome: "review",
  status: "review",
  review_reason: "unknown_start",
  phone: null,
  created_at: "2026-12-07T21:55:00Z",
};

test("an aged unknown start retains its review state and never opens a second payment quote", async () => {
  set(agedReview);
  set({ outcome: "waiting" });
  await expect(readUtilityCheckout(actor, invoice, config)).resolves.toEqual({
    success: true,
    quote: null,
    attempt: { id: attempt, status: "review", amount, receipt: null },
    unavailableReason: undefined,
  });

  set(agedReview);
  set(agedReview);
  await expect(start()).resolves.toMatchObject({
    quote: null,
    attempt: { id: attempt, status: "review" },
  });
  expect(initiatePalplussStk).not.toHaveBeenCalled();
  expect(findPalplussTransaction).not.toHaveBeenCalled();
});

test("an aged unknown start can still recover verified late proof with the original reference", async () => {
  set(agedReview);
  set({ ...agedReview, outcome: "claimed" });
  set({ outcome: "posted" });
  set(paid);
  jest.mocked(findPalplussTransaction).mockResolvedValueOnce(success);

  await expect(
    readUtilityCheckout(actor, invoice, config),
  ).resolves.toMatchObject({
    quote: null,
    attempt: { id: attempt, status: "confirmed", receipt: paid.receipt },
  });
  expect(findPalplussTransaction).toHaveBeenCalledWith(
    config,
    reference,
    channelId,
  );
  expect(rpc).toHaveBeenCalledWith(
    "apply_utility_payment",
    expect.objectContaining({
      p_merchant_reference: reference,
      p_provider_transaction_id: transactionId,
      p_amount: amount,
      p_occurred_at: success.updatedAt,
    }),
  );
  expect(initiatePalplussStk).not.toHaveBeenCalled();
});

test("an authoritative expiration clears review for a separately authorized retry", async () => {
  set(agedReview);
  set({ ...agedReview, outcome: "claimed" });
  set({ outcome: "updated" });
  set({ ...started, outcome: "available", status: "expired" });
  jest
    .mocked(findPalplussTransaction)
    .mockResolvedValueOnce({ ...transaction, status: "EXPIRED" });

  await expect(
    readUtilityCheckout(actor, invoice, config),
  ).resolves.toMatchObject({
    quote: { amount, currency: "KES" },
    attempt: { status: "expired", receipt: null },
  });
  expect(rpc).toHaveBeenCalledWith(
    "apply_utility_payment",
    expect.objectContaining({ p_status: "EXPIRED" }),
  );
  expect(initiatePalplussStk).not.toHaveBeenCalled();
});

test("only a definitive refusal can make the reserved prompt retryable", async () => {
  set(created);
  set({ outcome: "failed" });
  set({ ...started, outcome: "available", status: "failed" });
  jest
    .mocked(initiatePalplussStk)
    .mockRejectedValueOnce(new PalplussApiError(true));
  await expect(start()).resolves.toMatchObject({
    attempt: { status: "failed" },
    quote: { amount, currency: "KES" },
  });
  expect(rpc).toHaveBeenCalledWith("fail_utility_payment_start", {
    p_attempt_id: attempt,
  });
});

test("live initiation quarantines simulation evidence", async () => {
  jest
    .mocked(initiatePalplussStk)
    .mockResolvedValueOnce({ ...success, receipt: " test012345 " });
  set(created);
  set({ ...created, outcome: "pending" });
  await expect(start()).resolves.toMatchObject({
    attempt: { status: "starting" },
  });
  expect(rpc.mock.calls.map(([name]) => name)).toEqual([
    "prepare_utility_payment",
    "get_utility_checkout",
  ]);
});

test("only a scoped claimed provider read can confirm a pending prompt", async () => {
  set(started);
  set({ ...started, outcome: "claimed" });
  set({ outcome: "posted" });
  set(paid);
  jest.mocked(getPalplussTransaction).mockResolvedValueOnce(success);
  await expect(
    readUtilityCheckout(actor, invoice, config),
  ).resolves.toMatchObject({
    attempt: { id: attempt, status: "confirmed", receipt: paid.receipt },
  });
  expect(rpc).toHaveBeenNthCalledWith(2, "claim_utility_payment_poll", {
    p_actor_id: actor,
    p_invoice_id: invoice,
  });
  expect(rpc).toHaveBeenNthCalledWith(3, "apply_utility_payment", {
    p_merchant_reference: reference,
    p_provider_transaction_id: transactionId,
    p_channel_id: channelId,
    p_amount: amount,
    p_currency: "KES",
    p_status: "SUCCESS",
    p_receipt: paid.receipt,
    p_occurred_at: success.updatedAt,
  });
});

test("a frozen invoice remains readable with provider disabled or actor scope unavailable", async () => {
  set(paid);
  await expect(
    readUtilityCheckout(actor, invoice, null),
  ).resolves.toMatchObject({
    quote: null,
    attempt: { status: "confirmed", receipt: paid.receipt },
  });
  set(null);
  await expect(readUtilityCheckout(actor, invoice, config)).resolves.toBe(
    "not_found",
  );
  expect(getPalplussTransaction).not.toHaveBeenCalled();
});

test("recovers a lost provider ID by merchant reference and preserves evidence mismatch", async () => {
  set([created, { ...created, merchant_reference: "invalid" }]);
  set({ outcome: "posted" });
  jest.mocked(findPalplussTransaction).mockResolvedValueOnce(success);
  await expect(recoverPalplussUtilities(config)).resolves.toEqual({
    checked: 2,
    reconciled: 1,
  });
  expect(findPalplussTransaction).toHaveBeenCalledWith(
    config,
    reference,
    channelId,
  );
  expect(initiatePalplussStk).not.toHaveBeenCalled();

  set([started]);
  jest
    .mocked(getPalplussTransaction)
    .mockResolvedValueOnce({ ...success, amount: amount + 0.01 });
  await expect(recoverPalplussUtilities(config)).resolves.toEqual({
    checked: 1,
    reconciled: 0,
  });
  expect(
    rpc.mock.calls.filter(([name]) => name === "apply_utility_payment"),
  ).toHaveLength(1);
});

test("requires a matching utility reference and verified destination before applying evidence", async () => {
  await expect(
    applyUtilityPalplussTransaction({ ...success, channelId: null }),
  ).resolves.toBe("mismatch");
  await expect(
    applyUtilityPalplussTransaction({ ...success, reference: "RA1234567890" }),
  ).resolves.toBe("unmatched");
  expect(rpc).not.toHaveBeenCalled();
  set({ outcome: "missing_evidence" });
  await expect(
    applyUtilityPalplussTransaction(
      { ...success, receipt: null, updatedAt: null },
      paid.receipt,
    ),
  ).resolves.toBe("missing_evidence");
  expect(rpc).toHaveBeenCalledWith(
    "apply_utility_payment",
    expect.objectContaining({ p_receipt: paid.receipt }),
  );
  expect(rpc.mock.calls[0][1]).not.toHaveProperty("p_occurred_at");
});
