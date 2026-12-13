/** @jest-environment node */

import { applyBookingPalplussTransaction } from "@/lib/services/palpluss-booking-collections";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getPalplussTransaction,
  type PalplussStkTransaction,
} from "./palpluss";
import { applyRentPalplussTransaction } from "./palpluss-rent";
import { applyDepositPalplussTransaction } from "./palpluss-deposits";
import { applyUtilityPalplussTransaction } from "./palpluss-utilities";
import { processPalplussDelivery } from "./palpluss-deliveries";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("./palpluss", () => ({
  ...jest.requireActual("./palpluss"),
  getPalplussTransaction: jest.fn(),
}));
jest.mock("./palpluss-rent", () => ({
  applyRentPalplussTransaction: jest.fn(),
}));
jest.mock("./palpluss-deposits", () => ({
  applyDepositPalplussTransaction: jest.fn(),
}));
jest.mock("./palpluss-utilities", () => ({
  applyUtilityPalplussTransaction: jest.fn(),
}));
jest.mock("@/lib/services/palpluss-booking-collections", () => ({
  applyBookingPalplussTransaction: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const config = {
  apiKey: "pp_live_fixture",
  webhookSecret: "fixture",
  mode: "live" as const,
  callbackUrl: "https://example.invalid",
  bookingChannelId: null,
};
const event: PalplussStkTransaction = {
  id: "b55e17b3-fa32-4d80-ae98-2452e532da49",
  tenantId: null,
  channelId: null,
  type: "STK",
  amount: 175,
  currency: "KES",
  reference: "RA1234567890",
  phone: null,
  status: "SUCCESS",
  updatedAt: "2026-12-07T06:00:00Z",
  receipt: "SFG12ABCDE",
  providerCheckoutId: null,
};
const abortSignal = jest.fn();
const is = jest.fn(() => ({ abortSignal }));
const eq = jest.fn(() => ({ is }));
const update = jest.fn(() => ({ eq }));
const from = jest.fn(() => ({ update }));

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ from } as unknown as ReturnType<
      typeof createAdminClient
    >);
  jest
    .mocked(getPalplussTransaction)
    .mockResolvedValue({ ...event, receipt: null });
  jest.mocked(applyRentPalplussTransaction).mockResolvedValue("posted");
  jest.mocked(applyBookingPalplussTransaction).mockResolvedValue("settled");
  jest.mocked(applyUtilityPalplussTransaction).mockResolvedValue("posted");
  jest.mocked(applyDepositPalplussTransaction).mockResolvedValue("posted");
  abortSignal.mockResolvedValue({ error: null });
});

test("an authoritative rent success can use the receipt and time from a signed success", async () => {
  jest.mocked(getPalplussTransaction).mockResolvedValueOnce({
    ...event,
    receipt: null,
    updatedAt: null,
  });
  expect(await processPalplussDelivery(config, "msg_fixture", event)).toBe(
    true,
  );
  expect(applyRentPalplussTransaction).toHaveBeenCalledWith(
    expect.objectContaining({
      id: event.id,
      amount: event.amount,
      updatedAt: event.updatedAt,
    }),
    event.receipt,
  );
  expect(applyBookingPalplussTransaction).not.toHaveBeenCalled();
  expect(update).toHaveBeenCalledWith({
    completed_at: expect.any(String),
    evidence: null,
  });
  expect(eq).toHaveBeenCalledWith("id", "msg_fixture");
});

test("an earlier rent event cannot backdate a success across Nairobi midnight", async () => {
  const pendingBeforeMidnight: PalplussStkTransaction = {
    ...event,
    status: "PENDING",
    receipt: null,
    updatedAt: "2026-12-07T20:59:59Z",
  };
  const verifiedAfterMidnight = "2026-12-07T21:00:05Z";
  jest
    .mocked(getPalplussTransaction)
    .mockResolvedValueOnce({ ...event, updatedAt: null });
  jest.mocked(applyRentPalplussTransaction).mockImplementation(
    async (transaction) => (transaction.updatedAt ? "posted" : "missing_evidence"),
  );

  const deliveryId = "msg_rent_midnight";
  expect(
    await processPalplussDelivery(config, deliveryId, pendingBeforeMidnight),
  ).toBe(false);
  expect(applyRentPalplussTransaction).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ status: "SUCCESS", updatedAt: null }),
    null,
  );
  expect(update).not.toHaveBeenCalled();

  jest
    .mocked(getPalplussTransaction)
    .mockResolvedValueOnce({ ...event, updatedAt: verifiedAfterMidnight });
  expect(
    await processPalplussDelivery(config, deliveryId, pendingBeforeMidnight),
  ).toBe(true);
  expect(applyRentPalplussTransaction).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      status: "SUCCESS",
      updatedAt: verifiedAfterMidnight,
    }),
    null,
  );
  expect(update).toHaveBeenCalledTimes(1);
  expect(eq).toHaveBeenCalledWith("id", deliveryId);
});

test("keeps the delivery for recovery when the authoritative state is still pending", async () => {
  jest
    .mocked(getPalplussTransaction)
    .mockResolvedValue({ ...event, status: "PROCESSING" });
  expect(await processPalplussDelivery(config, "msg_fixture", event)).toBe(
    false,
  );
  expect(applyRentPalplussTransaction).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});

test("a conflicting amount or receipt never posts a ledger credit", async () => {
  jest
    .mocked(getPalplussTransaction)
    .mockResolvedValueOnce({ ...event, amount: 85 });
  expect(await processPalplussDelivery(config, "msg_fixture", event)).toBe(
    false,
  );
  jest
    .mocked(getPalplussTransaction)
    .mockResolvedValueOnce({ ...event, receipt: "DIFFERENT1" });
  expect(await processPalplussDelivery(config, "msg_fixture", event)).toBe(
    false,
  );
  expect(applyRentPalplussTransaction).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});

test("booking references are dispatched to booking settlement", async () => {
  const booking = { ...event, reference: "BA1234567890" };
  jest
    .mocked(getPalplussTransaction)
    .mockResolvedValue({ ...booking, receipt: null });
  expect(await processPalplussDelivery(config, "msg_fixture", booking)).toBe(
    true,
  );
  expect(applyBookingPalplussTransaction).toHaveBeenCalledWith(
    expect.objectContaining({ reference: booking.reference }),
    booking.receipt,
  );
});

const utilityEvent = { ...event, reference: "UA1234567890" };

test("a deposit success reaches only the deposit ledger after authoritative verification", async () => {
  const deposit = { ...event, reference: "DA1234567890" };
  jest
    .mocked(getPalplussTransaction)
    .mockResolvedValueOnce({ ...deposit, receipt: null });
  expect(await processPalplussDelivery(config, "msg_deposit", deposit)).toBe(
    true,
  );
  expect(applyDepositPalplussTransaction).toHaveBeenCalledWith(
    expect.objectContaining({ reference: deposit.reference }),
    deposit.receipt,
  );
  expect(applyRentPalplussTransaction).not.toHaveBeenCalled();
  expect(applyBookingPalplussTransaction).not.toHaveBeenCalled();
  expect(applyUtilityPalplussTransaction).not.toHaveBeenCalled();
});

test("a utility success reaches only the utility verifier after provider confirmation", async () => {
  jest
    .mocked(getPalplussTransaction)
    .mockResolvedValue({ ...utilityEvent, receipt: null });
  expect(
    await processPalplussDelivery(config, "msg_utility", utilityEvent),
  ).toBe(true);
  expect(applyUtilityPalplussTransaction).toHaveBeenCalledWith(
    expect.objectContaining({ reference: utilityEvent.reference }),
    utilityEvent.receipt,
  );
  expect(applyRentPalplussTransaction).not.toHaveBeenCalled();
  expect(applyBookingPalplussTransaction).not.toHaveBeenCalled();
});

test("a mismatched signed event cannot supply the authoritative utility payment time", async () => {
  jest
    .mocked(getPalplussTransaction)
    .mockResolvedValue({ ...utilityEvent, updatedAt: null });
  jest
    .mocked(applyUtilityPalplussTransaction)
    .mockResolvedValue("missing_evidence");
  expect(
    await processPalplussDelivery(config, "msg_utility", {
      ...utilityEvent,
      status: "FAILED",
    }),
  ).toBe(false);
  expect(applyUtilityPalplussTransaction).toHaveBeenCalledWith(
    expect.objectContaining({ updatedAt: null }),
    null,
  );
  expect(update).not.toHaveBeenCalled();
});

test("mixed-case simulation receipts are rejected before a live utility ledger write", async () => {
  jest
    .mocked(getPalplussTransaction)
    .mockResolvedValueOnce({ ...utilityEvent, receipt: null });
  expect(
    await processPalplussDelivery(config, "msg_utility", {
      ...utilityEvent,
      receipt: " TeSt12ABCD ",
    }),
  ).toBe(false);
  expect(applyUtilityPalplussTransaction).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});
