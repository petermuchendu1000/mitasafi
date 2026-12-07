/** @jest-environment node */

import {
  getPalplussCollectionConfig,
  getPalplussTransaction,
  initiatePalplussStk,
  PalplussApiError,
  type PalplussStkTransaction,
} from "@/lib/payments/palpluss";
import {
  applyBookingPalplussTransaction,
  refreshPalplussBookingAttempt,
  startBookingPalplussCollection,
} from "@/lib/services/palpluss-booking-collections";
import { createAdminClient } from "@/lib/supabase/admin";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/notifications/triggers", () => ({}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/payments/palpluss", () => ({
  getPalplussCollectionConfig: jest.fn(),
  getPalplussTransaction: jest.fn(),
  initiatePalplussStk: jest.fn(),
  normalizePalplussPhone: () => "254712345678",
  PalplussApiError: class extends Error {
    constructor(readonly definitive: boolean) {
      super("PalPluss fault");
    }
  },
}));

const channel = "10bf477c-45f1-4f8d-8743-6a04f4e016de";
const sample: PalplussStkTransaction = {
  id: "57d9d719-c9b3-4818-b12f-3c355aad4bda",
  type: "STK",
  tenantId: null,
  channelId: channel,
  reference: "B0123456789A",
  amount: 1000.25,
  currency: "KES",
  phone: "254712345678",
  status: "PENDING",
  receipt: null,
  updatedAt: null,
  providerCheckoutId: null,
};
const config = {
  apiKey: "example",
  webhookSecret: "example",
  callbackUrl: "https://example.test/webhook",
  bookingChannelId: channel,
};
const rpc = jest.fn();
const update = jest.fn();
const filters = {
  eq: jest.fn().mockReturnThis(),
  in: jest.fn().mockReturnThis(),
  is: jest.fn().mockResolvedValue({ error: null }),
};

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc, from: () => ({ update }) } as unknown as ReturnType<
      typeof createAdminClient
    >);
  update.mockReturnValue(filters);
  jest.mocked(getPalplussCollectionConfig).mockReturnValue(config);
});

test("reserves the exact charge and only binds an initiation acknowledgement", async () => {
  rpc.mockResolvedValueOnce({
    data: { outcome: "reserved", payment_id: "payment", amount: 1000.25 },
  });
  rpc.mockResolvedValueOnce({ data: { outcome: "pending" } });
  jest.mocked(initiatePalplussStk).mockImplementationOnce(async (_, input) => ({
    ...sample,
    reference: input.reference,
    status: "SUCCESS",
    receipt: "QP2026Z028",
  }));

  await expect(
    startBookingPalplussCollection("booking", "customer", "0712345678"),
  ).resolves.toMatchObject({ success: true, paymentId: "payment" });
  const request = jest.mocked(initiatePalplussStk).mock.calls[0][1];
  expect(request).toMatchObject({
    amount: 1000.25,
    phone: "254712345678",
    reference: expect.stringMatching(/^B[0-9A-F]{11}$/),
    channelId: channel,
  });
  expect(rpc).toHaveBeenNthCalledWith(
    1,
    "reserve_booking_palpluss_payment",
    expect.objectContaining({
      p_customer_id: "customer",
      p_reference: request.reference,
      p_idempotency_key: request.idempotencyKey,
    }),
  );
  expect(rpc).toHaveBeenNthCalledWith(
    2,
    "apply_booking_palpluss_transaction",
    expect.objectContaining({ p_status: "PENDING" }),
  );
  expect(rpc.mock.calls[1][1]).not.toHaveProperty("p_receipt");
});

test("returns an existing attempt without sending another prompt", async () => {
  rpc.mockResolvedValueOnce({
    data: { outcome: "open", payment_id: "existing" },
  });
  await expect(
    startBookingPalplussCollection("booking", "customer", "0712345678"),
  ).resolves.toMatchObject({ success: true, paymentId: "existing" });
  expect(initiatePalplussStk).not.toHaveBeenCalled();
});

test("leaves an unknown result open and available for status lookup", async () => {
  rpc.mockResolvedValueOnce({
    data: { outcome: "reserved", payment_id: "payment", amount: 1000.25 },
  });
  jest
    .mocked(initiatePalplussStk)
    .mockRejectedValueOnce(new PalplussApiError(false));
  await expect(
    startBookingPalplussCollection("booking", "customer", "0712345678"),
  ).resolves.toMatchObject({ success: true, paymentId: "payment" });
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({ needs_reconciliation: true }),
  );
  expect(initiatePalplussStk).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledTimes(1);
});

test("allows retry only after the definitive rejection is recorded", async () => {
  rpc.mockResolvedValueOnce({
    data: { outcome: "reserved", payment_id: "payment", amount: 1000.25 },
  });
  rpc.mockResolvedValueOnce({ data: true });
  jest
    .mocked(initiatePalplussStk)
    .mockRejectedValueOnce(new PalplussApiError(true));
  await expect(
    startBookingPalplussCollection("booking", "customer", "0712345678"),
  ).resolves.toMatchObject({ success: false, paymentId: "payment" });
  expect(rpc).toHaveBeenNthCalledWith(2, "reject_booking_palpluss_start", {
    p_payment_id: "payment",
  });
  expect(update).not.toHaveBeenCalled();
});

test("passes corroborated webhook proof to the ledger and rejects conflicting receipts", async () => {
  const successful = { ...sample, status: "SUCCESS" } as const;
  rpc.mockResolvedValueOnce({ data: { outcome: "duplicate" } });
  await expect(
    applyBookingPalplussTransaction(successful, " qp2026z028 "),
  ).resolves.toBe("duplicate");
  expect(rpc).toHaveBeenCalledWith(
    "apply_booking_palpluss_transaction",
    expect.objectContaining({ p_amount: 1000.25, p_receipt: "QP2026Z028" }),
  );
  await expect(
    applyBookingPalplussTransaction(
      { ...successful, receipt: "QP2026Z029" },
      "QP2026Z028",
    ),
  ).resolves.toBe("mismatch");
  expect(rpc).toHaveBeenCalledTimes(1);
});

test("the status check cannot apply a transaction for another reference", async () => {
  jest.mocked(getPalplussTransaction).mockResolvedValueOnce(sample);
  await expect(
    refreshPalplussBookingAttempt({
      palpluss_reference: "BAAAAAAAAAAA",
      palpluss_channel_id: channel,
      palpluss_transaction_id: sample.id,
    }),
  ).resolves.toBe("mismatch");
  expect(rpc).not.toHaveBeenCalled();
});
