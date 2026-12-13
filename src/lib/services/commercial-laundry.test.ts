/** @jest-environment node */

import { createAdminClient } from "@/lib/supabase/admin";
import { createCommercialLaundryForCustomer, getCommercialLaundryRequestForBooking } from "./commercial-laundry";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const actorId = "d5228c00-6853-4b36-8c17-debb1c70f165";
const bookingId = "ed4df130-b01b-430f-a5de-c5f764f55560";
const rpc = jest.fn();
const input = {
  providerServiceId: "e9be345b-c462-47b7-a363-ba795722a8f5",
  requestKey: "97000811-ce92-4fa0-95b8-7f17db24d383",
  newLocation: { addressLine1: "Kitchen entrance, Market Lane", city: "Nairobi" },
  description: "  Linen and aprons\r\nBagged by type.  ",
  cadence: "weekly",
  quantity: 25,
  quantityUnit: "pieces",
  pickupStart: "2099-01-10T08:00:00+03:00",
  pickupEnd: "2099-01-10T09:00:00+03:00",
  returnStart: "2099-01-20T10:00:00+03:00",
  returnEnd: "2099-01-20T11:00:00+03:00",
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as never);
});

test("maps one actor-owned first batch and preserves an exact retry receipt", async () => {
  rpc.mockResolvedValueOnce({ data: { outcome: "existing", booking_id: bookingId } });

  await expect(createCommercialLaundryForCustomer(actorId, input)).resolves.toEqual({ ok: true, bookingId });
  expect(rpc).toHaveBeenCalledWith("create_commercial_laundry_request", expect.objectContaining({
    p_actor: actorId,
    p_request_key: input.requestKey,
    p_new_location: expect.objectContaining({ address_line1: input.newLocation.addressLine1, city: "Nairobi", is_saved: false }),
    p_description: "Linen and aprons\nBagged by type.",
    p_cadence: "weekly",
    p_quantity: 25,
    p_quantity_unit: "pieces",
    p_return_end: input.returnEnd,
  }));
});

test("rejects fractional pieces and overlapping windows and preserves an uncertain request key", async () => {
  await expect(createCommercialLaundryForCustomer(actorId, { ...input, quantity: 2.5 })).resolves.toMatchObject({ ok: false, status: 400 });
  await expect(createCommercialLaundryForCustomer(actorId, { ...input, returnStart: input.pickupStart })).resolves.toMatchObject({ ok: false, status: 400 });
  expect(rpc).not.toHaveBeenCalled();

  rpc.mockResolvedValueOnce({ error: { message: "private diagnostic" } });
  await expect(createCommercialLaundryForCustomer(actorId, input)).resolves.toMatchObject({ ok: false, status: 503, retrySafe: true });
});

test("maps a private participant read without exposing diagnostics or deleted requirements", async () => {
  rpc.mockResolvedValueOnce({ data: {
    outcome: "ok", cadence: "weekly", description: null, quantity: 25, quantity_unit: "pieces",
    pickup_start: input.pickupStart, pickup_end: input.pickupEnd,
    return_start: input.returnStart, return_end: input.returnEnd,
  } });
  rpc.mockResolvedValueOnce({ data: { outcome: "not_available" } });

  await expect(getCommercialLaundryRequestForBooking(bookingId, actorId)).resolves.toMatchObject({
    cadence: "weekly", quantityUnit: "pieces", description: null,
  });
  expect(rpc).toHaveBeenCalledWith("read_commercial_laundry_request", { p_actor: actorId, p_booking_id: bookingId });
  await expect(getCommercialLaundryRequestForBooking(bookingId, actorId)).resolves.toBeNull();
});
