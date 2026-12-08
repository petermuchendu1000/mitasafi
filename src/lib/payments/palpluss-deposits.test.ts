/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import {
  findPalplussTransaction,
  initiatePalplussStk,
  PalplussApiError,
  type PalplussStkTransaction,
} from "./palpluss";
import {
  applyDepositPalplussTransaction,
  readDepositCheckout,
  recoverPalplussDeposits,
  startDepositCheckout,
} from "./palpluss-deposits";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("./palpluss", () => ({
  ...jest.requireActual("./palpluss"),
  findPalplussTransaction: jest.fn(),
  initiatePalplussStk: jest.fn(),
}));

const actor = "e041bf7e-1221-4d67-919f-21e4526f79cd";
const lease = "3f92bd4a-46e3-42d0-8646-3f31ac45ef98";
const channel = "d6ec12e1-79f6-4996-88cb-48062408e694";
const attempt = "7cde4c40-7d9a-42c5-a030-5c3e54a1e1d2";
const providerId = "3340c86a-d66b-4c60-afa7-e0b13a063f43";
const amount = 14_300.25;
const phone = "254700110220";
const reference = "DA1234567890";
const config = {
  apiKey: "pp_live_fixture",
  webhookSecret: "fixture",
  mode: "live" as const,
  callbackUrl: "https://example.invalid/callback",
  bookingChannelId: null,
};
const created = {
  lease_id: lease,
  invoice_id: lease,
  channel_id: channel,
  merchant_reference: reference,
  provider_transaction_id: null,
  status: "initiating",
  outcome: "created",
  attempt_id: attempt,
  amount,
  currency: "KES",
  phone,
};
const provider: PalplussStkTransaction = {
  id: providerId,
  type: "STK",
  tenantId: null,
  channelId: channel,
  reference,
  amount,
  currency: "KES",
  phone,
  status: "PENDING",
  updatedAt: "2026-12-07T22:00:00Z",
  receipt: null,
  providerCheckoutId: null,
};
const paid = { ...provider, status: "SUCCESS", receipt: "ABC123DE45" } as const;
const rpc = jest.fn();
const abortSignal = jest.fn();
const set = (data: unknown) =>
  abortSignal.mockResolvedValueOnce({ data, error: null });
const start = () => startDepositCheckout(actor, lease, amount, phone, config);

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal });
  jest.mocked(initiatePalplussStk).mockResolvedValue(provider);
});

test("starts exactly the full scoped deposit with the reserved amount, channel and idempotency reference", async () => {
  set(created);
  set({ outcome: "bound" });
  set({ ...created, outcome: "pending", status: "pending" });
  await expect(start()).resolves.toMatchObject({
    quote: null,
    attempt: { id: attempt, amount, receipt: null, status: "pending" },
  });
  expect(rpc.mock.calls).toEqual([
    [
      "prepare_lease_deposit_payment",
      {
        p_actor_id: actor,
        p_lease_id: lease,
        p_expected_amount: amount,
        p_phone: phone,
      },
    ],
    [
      "bind_lease_deposit_payment",
      {
        p_attempt_id: attempt,
        p_provider_transaction_id: providerId,
        p_merchant_reference: reference,
        p_channel_id: channel,
        p_amount: amount,
        p_currency: "KES",
      },
    ],
    ["get_lease_deposit_checkout", { p_actor_id: actor, p_lease_id: lease }],
  ]);
  expect(initiatePalplussStk).toHaveBeenCalledWith(config, {
    phone,
    amount,
    reference,
    channelId: channel,
    description: "Deposit",
    idempotencyKey: attempt,
  });
});

test("keeps the same reserved deposit after a timeout and refuses to send a duplicate prompt", async () => {
  jest
    .mocked(initiatePalplussStk)
    .mockRejectedValueOnce(new PalplussApiError());
  const pending = { ...created, outcome: "pending" };
  set(created);
  set(pending);
  set(pending);
  set(pending);
  await expect(start()).resolves.toMatchObject({
    attempt: { id: attempt, status: "starting" },
  });
  await expect(start()).resolves.toMatchObject({
    attempt: { id: attempt, status: "starting" },
  });
  expect(initiatePalplussStk).toHaveBeenCalledTimes(1);
  expect(rpc.mock.calls.map(([name]) => name)).not.toContain(
    "fail_lease_deposit_payment_start",
  );
});

test("rejects a changed charge and rejects a utility reference in a deposit reservation", async () => {
  set({ ...created, outcome: "price_changed", amount: amount + 1 });
  await expect(start()).resolves.toBe("price_changed");
  set({ ...created, merchant_reference: "UA1234567890" });
  await expect(start()).resolves.toBeNull();
  expect(initiatePalplussStk).not.toHaveBeenCalled();
});

test("finds late proof through the original reference and refuses mismatched evidence", async () => {
  const review = {
    ...created,
    status: "review",
    outcome: "review",
    phone: null,
  };
  set([review]);
  set({ outcome: "posted" });
  jest.mocked(findPalplussTransaction).mockResolvedValueOnce(paid);
  await expect(recoverPalplussDeposits(config)).resolves.toEqual({
    checked: 1,
    reconciled: 1,
  });
  expect(findPalplussTransaction).toHaveBeenCalledWith(
    config,
    reference,
    channel,
  );
  expect(rpc).toHaveBeenCalledWith(
    "apply_lease_deposit_payment",
    expect.objectContaining({
      p_receipt: paid.receipt,
      p_amount: amount,
      p_merchant_reference: reference,
      p_occurred_at: paid.updatedAt,
    }),
  );

  set([review]);
  jest
    .mocked(findPalplussTransaction)
    .mockResolvedValueOnce({ ...paid, channelId: attempt });
  await expect(recoverPalplussDeposits(config)).resolves.toEqual({
    checked: 1,
    reconciled: 0,
  });
  expect(
    rpc.mock.calls.filter(([name]) => name === "apply_lease_deposit_payment"),
  ).toHaveLength(1);
  expect(initiatePalplussStk).not.toHaveBeenCalled();
});

test("shows a legacy deposit under review without inventing a quote or provider receipt", async () => {
  set({ lease_id: lease, outcome: "review", amount, currency: "KES" });
  await expect(readDepositCheckout(actor, lease, config)).resolves.toEqual({
    success: true,
    quote: null,
    attempt: null,
    unavailableReason:
      "This payment needs review. Check with your landlord before paying.",
  });
  expect(findPalplussTransaction).not.toHaveBeenCalled();
  await expect(
    applyDepositPalplussTransaction({ ...paid, reference: "UA1234567890" }),
  ).resolves.toBe("unmatched");
  expect(rpc).toHaveBeenCalledTimes(1);
});
