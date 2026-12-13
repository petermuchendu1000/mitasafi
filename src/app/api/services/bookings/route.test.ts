/** @jest-environment node */

import { NextRequest } from "next/server";
import { createWeeklyLaundryForCustomer } from "@/lib/services/weekly-laundry";
import { createCommercialLaundryForCustomer } from "@/lib/services/commercial-laundry";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { POST } from "./route";

jest.mock("@/lib/services/weekly-laundry", () => ({ createWeeklyLaundryForCustomer: jest.fn() }));
jest.mock("@/lib/services/commercial-laundry", () => ({ createCommercialLaundryForCustomer: jest.fn() }));
jest.mock("@/lib/services/bookings", () => ({ getCustomerBookings: jest.fn() }));
jest.mock("@/lib/notifications/triggers", () => ({ notifyProviderNewBooking: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/lib/security/rate-limit", () => ({
  bookingLimiter: { check: () => ({ allowed: true }) },
  getClientIp: () => "127.0.0.1",
}));

const actor = "d5228c00-6853-4b36-8c17-debb1c70f165";
const bookingId = "ed4df130-b01b-430f-a5de-c5f764f55560";
const seriesId = "8cba75b2-1638-4528-9a61-de1390a90527";
const weeklyLaundry = {
  providerServiceId: "e9be345b-c462-47b7-a363-ba795722a8f5",
  requestKey: "97000811-ce92-4fa0-95b8-7f17db24d383",
  locationId: "2433bb43-5812-4b41-84aa-234e697e00d1",
  itemDescription: "Wash and fold",
  quantity: 2.5,
  occurrences: 4,
  pickupStart: "2099-01-10T08:00:00+03:00",
  pickupEnd: "2099-01-10T10:00:00+03:00",
  returnStart: "2099-01-11T08:00:00+03:00",
  returnEnd: "2099-01-11T10:00:00+03:00",
  acknowledgedRisk: true,
};

const getUser = jest.fn();
const createSeries = jest.mocked(createWeeklyLaundryForCustomer);
const createCommercial = jest.mocked(createCommercialLaundryForCustomer);
const commercialLaundry = {
  providerServiceId: weeklyLaundry.providerServiceId,
  requestKey: weeklyLaundry.requestKey,
  locationId: weeklyLaundry.locationId,
  description: "Tablecloths and aprons",
  cadence: "multiple_weekly",
  quantity: 25,
  quantityUnit: "pieces",
  pickupStart: weeklyLaundry.pickupStart,
  pickupEnd: weeklyLaundry.pickupEnd,
  returnStart: weeklyLaundry.returnStart,
  returnEnd: weeklyLaundry.returnEnd,
};

function request(body: unknown) {
  return new NextRequest("https://example.test/api/services/bookings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  jest.mocked(createClient).mockResolvedValue({ auth: { getUser } } as unknown as
    Awaited<ReturnType<typeof createClient>>);
});

it("passes weekly consent through the normal booking endpoint with the verified actor", async () => {
  createSeries.mockResolvedValue({ success: true, bookingId, seriesId });

  const response = await POST(request({ weeklyLaundry, customerId: "different-user" }));
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ success: true, bookingId, seriesId });
  expect(createSeries).toHaveBeenCalledWith(actor, weeklyLaundry);
  expect(createAdminClient).not.toHaveBeenCalled();
});

it("never interprets an invalid weekly request as a one-off booking", async () => {
  const response = await POST(request({
    weeklyLaundry: { ...weeklyLaundry, acknowledgedRisk: false },
    providerServiceId: weeklyLaundry.providerServiceId,
    providerId: "ignored",
    locationId: weeklyLaundry.locationId,
  }));
  expect(response.status).toBe(400);
  expect(createSeries).not.toHaveBeenCalled();
  expect(createAdminClient).not.toHaveBeenCalled();
});

it("requires a signed-in customer before handling a series", async () => {
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  expect((await POST(request({ weeklyLaundry }))).status).toBe(401);
  expect(createSeries).not.toHaveBeenCalled();
});

it("returns the shared retry-safe state for an unconfirmed request", async () => {
  createSeries.mockResolvedValue({ success: false, status: 503, error: "Try the same request.", retrySafe: true });
  const response = await POST(request({ weeklyLaundry }));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "Try the same request.", retrySafe: true });
});

it("submits a commercial first batch with the verified actor through the booking endpoint", async () => {
  createCommercial.mockResolvedValue({ ok: true, bookingId });

  const response = await POST(request({ commercialLaundry, customerId: "different-user" }));

  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ success: true, bookingId });
  expect(createCommercial).toHaveBeenCalledWith(actor, commercialLaundry);
  expect(createSeries).not.toHaveBeenCalled();
  expect(createAdminClient).not.toHaveBeenCalled();
});

it("rejects a mixed commercial and weekly payload before either write", async () => {
  const response = await POST(request({ commercialLaundry, weeklyLaundry }));

  expect(response.status).toBe(400);
  expect(createCommercial).not.toHaveBeenCalled();
  expect(createSeries).not.toHaveBeenCalled();
});

it("stops an unstructured request for a commercial offer before any location or booking write", async () => {
  const providerId = "470d78a2-798b-4349-aa41-9d61d9a9db64";
  const single = jest.fn()
    .mockResolvedValueOnce({ data: {
      provider_id: providerId,
      is_active: true,
      service: { slug: "restaurant-linen-laundry", is_active: true, category: { is_active: true }, subcategory_id: null },
    } })
    .mockResolvedValueOnce({ data: { user_id: "assigned-provider", is_active: true, account_status: "active" } });
  const from = jest.fn(() => ({ select: () => ({ eq: () => ({ single }) }) }));
  jest.mocked(createAdminClient).mockReturnValue({ from } as never);

  const response = await POST(request({ providerServiceId: commercialLaundry.providerServiceId, providerId, locationId: commercialLaundry.locationId }));

  expect(response.status).toBe(400);
  expect(from.mock.calls).toEqual([["provider_services"], ["service_providers"]]);
  expect(createCommercial).not.toHaveBeenCalled();
});
