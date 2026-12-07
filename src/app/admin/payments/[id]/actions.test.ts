/** @jest-environment node */

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/identity/require-admin";
import { queryStkPushStatus } from "@/lib/payments/mpesa";
import { getPalplussCollectionConfig, getPalplussTransaction } from "@/lib/payments/palpluss";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  checkPaymentWithMpesa,
  reconcilePayment,
  type PaymentReviewState,
} from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/payments/mpesa", () => ({ queryStkPushStatus: jest.fn() }));
jest.mock("@/lib/payments/palpluss", () => ({
  getPalplussCollectionConfig: jest.fn(),
  getPalplussTransaction: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const adminId = "3a5563fc-51f3-4545-a9c6-a652dbcb0344";
const paymentId = "7d605d76-0158-48aa-a156-4bd9ed597fbb";
const version = "2026-12-07T12:34:56.123456+00:00";
const checkoutId = "ws_CO_07122026123456001234567890";
const initial: PaymentReviewState = { status: "idle", message: "" };
const rpc = jest.fn();
const read = jest.fn();

function save(action: string, fields: Record<string, string> = {}) {
  const form = new FormData();
  form.set("paymentAction", action);
  form.set("reason", "Verified on the M-Pesa merchant statement.");
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return reconcilePayment(paymentId, version, initial, form);
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: adminId, error: null });
  jest.mocked(createAdminClient).mockReturnValue({
    rpc,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: read }) }) }),
  } as unknown as ReturnType<typeof createAdminClient>);
  rpc.mockResolvedValue({ data: "settled", error: null });
  read.mockResolvedValue({
    data: {
      payment_method: "mpesa",
      mpesa_checkout_request_id: checkoutId,
      updated_at: version,
    },
    error: null,
  });
  jest
    .mocked(queryStkPushStatus)
    .mockResolvedValue({ success: true, resultCode: "0" });
});

test("records a receipt and amount only for an authenticated admin with an explicit statement match", async () => {
  const fields = { receipt: "tga1234567", amount: "1600.25" };
  expect((await save("record_settlement", fields)).status).toBe("error");
  expect(createAdminClient).not.toHaveBeenCalled();

  expect(
    (
      await save("record_settlement", {
        ...fields,
        evidenceConfirmed: "yes",
        p_admin_id: "untrusted",
      })
    ).status,
  ).toBe("saved");
  expect(rpc).toHaveBeenCalledWith("reconcile_booking_payment", {
    p_payment_id: paymentId,
    p_admin_id: adminId,
    p_expected_updated_at: version,
    p_action: "record_settlement",
    p_reason: "Verified on the M-Pesa merchant statement.",
    p_receipt_number: "TGA1234567",
    p_amount: 1600.25,
    p_currency: "KES",
  });
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/bookings/[id]/payment",
    "page",
  );
});

test("keeps a linked receipt distinct from re-crediting a payment", async () => {
  rpc.mockResolvedValue({ data: "receipt_attached_needs_sync", error: null });
  expect(
    await save("attach_receipt", {
      receipt: "TGA1234567",
      amount: "1600",
      evidenceConfirmed: "yes",
    }),
  ).toMatchObject({
    status: "saved",
    message: expect.stringContaining("booking still needs"),
  });
  expect(rpc).toHaveBeenCalledWith(
    "reconcile_booking_payment",
    expect.objectContaining({ p_action: "attach_receipt" }),
  );
});

test("maps stale and duplicate cases without refreshing a payment that did not change", async () => {
  rpc
    .mockResolvedValueOnce({ data: "conflict", error: null })
    .mockResolvedValueOnce({ data: "duplicate_settlement", error: null });
  expect((await save("sync_booking")).status).toBe("stale");
  expect((await save("sync_booking")).message).toMatch(
    /another attempt already settled/i,
  );
  expect(revalidatePath).not.toHaveBeenCalled();
});

test("blocks unauthorized reconciliation writes and status lookups", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Admin access required" });
  expect((await save("add_note")).status).toBe("error");
  expect(
    (await checkPaymentWithMpesa(paymentId, version, initial)).status,
  ).toBe("error");
  expect(createAdminClient).not.toHaveBeenCalled();
  expect(queryStkPushStatus).not.toHaveBeenCalled();
});

test("checks the saved checkout reference using strict correlation with no settlement write", async () => {
  const state = await checkPaymentWithMpesa(paymentId, version, initial);
  expect(state).toMatchObject({
    status: "observation",
    message: expect.stringContaining("Match the receipt and amount"),
    checkedAt: expect.any(String),
  });
  expect(queryStkPushStatus).toHaveBeenCalledWith(checkoutId, {
    requireMatchingCheckout: true,
  });
  expect(rpc).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

test("checks a PalPluss checkout without routing to Daraja or writing the ledger", async () => {
  const channel = "4980b679-4a1e-4c2d-9d69-2865f9ad22d6";
  const transaction = "106b1e31-400b-4dbb-8e1b-f740a4fe25e5";
  const reference = "B0123456789A";
  const config = { apiKey: "test", webhookSecret: "test", callbackUrl: "https://example.test/webhook", bookingChannelId: channel };
  const wire = {
    id: transaction, type: "STK", tenantId: null, reference, channelId: channel,
    currency: "KES", amount: 1600.25, phone: "254712345678", status: "SUCCESS",
    receipt: null, updatedAt: null, providerCheckoutId: null,
  } as const;
  read.mockResolvedValue({ data: {
    payment_method: "mpesa", collection_gateway: "palpluss", palpluss_reference: reference,
    palpluss_transaction_id: transaction, palpluss_channel_id: channel,
    updated_at: version, amount: 1600.25, currency: "KES", mpesa_phone: "254712345678",
  } });
  jest.mocked(getPalplussCollectionConfig).mockReturnValue(config);
  jest.mocked(getPalplussTransaction).mockResolvedValueOnce(wire).mockResolvedValueOnce({ ...wire, amount: 1000 });

  expect(await checkPaymentWithMpesa(paymentId, version, initial)).toMatchObject({
    status: "observation", message: expect.stringContaining("PalPluss confirms payment"),
  });
  expect(getPalplussTransaction).toHaveBeenCalledWith(config, transaction);
  expect(await checkPaymentWithMpesa(paymentId, version, initial)).toMatchObject({
    status: "error", message: expect.stringContaining("different payment details"),
  });
  expect(queryStkPushStatus).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

test("flags a payment for follow-up without requiring statement attestation", async () => {
  rpc.mockResolvedValue({ data: "flagged", error: null });
  expect((await save("flag_for_review")).status).toBe("saved");
  expect(rpc).toHaveBeenCalledWith(
    "reconcile_booking_payment",
    expect.objectContaining({
      p_action: "flag_for_review",
      p_receipt_number: null,
      p_amount: null,
      p_currency: null,
    }),
  );
});

test("leaves an unfamiliar provider status open and blocks stale checkout checks", async () => {
  jest
    .mocked(queryStkPushStatus)
    .mockResolvedValue({ success: true, resultCode: "1037" });
  expect(
    (await checkPaymentWithMpesa(paymentId, version, initial)).message,
  ).toMatch(/hasn’t returned a known final result/);
  expect(
    (await checkPaymentWithMpesa(paymentId, "2026-12-07T11:30:00Z", initial))
      .status,
  ).toBe("stale");
  expect(queryStkPushStatus).toHaveBeenCalledTimes(1);
  expect(rpc).not.toHaveBeenCalled();
});
