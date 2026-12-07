/** @jest-environment node */

import { applyBookingPalplussTransaction } from "@/lib/services/palpluss-booking-collections";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getPalplussTransaction,
  type PalplussStkTransaction,
} from "./palpluss";
import { applyRentPalplussTransaction } from "./palpluss-rent";
import { processPalplussDelivery } from "./palpluss-deliveries";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("./palpluss", () => ({ getPalplussTransaction: jest.fn() }));
jest.mock("./palpluss-rent", () => ({
  applyRentPalplussTransaction: jest.fn(),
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
  abortSignal.mockResolvedValue({ error: null });
});

test("an authoritative success can use the receipt saved from the signed callback", async () => {
  expect(await processPalplussDelivery(config, "msg_fixture", event)).toBe(
    true,
  );
  expect(applyRentPalplussTransaction).toHaveBeenCalledWith(
    expect.objectContaining({ id: event.id, amount: event.amount }),
    event.receipt,
  );
  expect(applyBookingPalplussTransaction).not.toHaveBeenCalled();
  expect(update).toHaveBeenCalledWith({
    completed_at: expect.any(String),
    evidence: null,
  });
  expect(eq).toHaveBeenCalledWith("id", "msg_fixture");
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
