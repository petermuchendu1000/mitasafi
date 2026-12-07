/** @jest-environment node */

import { NextRequest } from "next/server";
import { POST } from "@/app/api/services/bookings/route";
import { createBookingRequest } from "@/app/services/provider/[id]/request/actions";
import { createAdminClient } from "@/lib/supabase/admin";
import { notifyProviderNewBooking } from "@/lib/notifications/triggers";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: customerId } } }) },
  }),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/services/bookings", () => ({
  getCustomerBookings: jest.fn(),
}));
jest.mock("@/lib/notifications/triggers", () => ({
  notifyProviderNewBooking: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock("@/lib/security/rate-limit", () => ({
  getClientIp: () => "127.0.0.1",
  bookingLimiter: { check: () => ({ allowed: true }) },
}));

const customerId = "e16dedbf-d71a-43ba-86b4-dac7d44dcf92";
const bookingId = "f4b7a99a-7d0a-43e9-97dc-38653a2408f9";
const request = {
  providerId: "563ad1a2-fa91-43ad-8a9a-5f544f10ca56",
  providerServiceId: "a51d5007-99da-4c8f-8798-446b1aaa7af0",
  addressLine1: "12 Example Road",
};

function row(data: object | null) {
  return {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue({ data, error: null }),
  };
}

function mockBookingTables(
  isActive: boolean,
  accountStatus: string,
  catalog: {
    is_active?: boolean;
    category?: { is_active: boolean };
    subcategory_id?: string;
    subcategory?: { is_active: boolean; category_id: string } | null;
  } = {},
) {
  const insertBooking = jest.fn().mockReturnValue(row({ id: bookingId }));
  const insertLocation = jest.fn().mockReturnValue(
    row({
      id: "1514e727-a280-49bf-8439-2f36dd6845fc",
      address_line1: request.addressLine1,
      city: "Nairobi",
    }),
  );
  const savedLocation = row({
    address_line1: "34 Example Road",
    city: "Nairobi",
  });
  const tables: Record<string, object> = {
    service_providers: row({
      user_id: "14dcc8b8-803c-49b9-bec8-d7f3459ac6be",
      account_status: accountStatus,
      is_active: isActive,
    }),
    provider_services: row({
      id: request.providerServiceId,
      provider_id: request.providerId,
      is_active: true,
      service: {
        id: "8157955c-ea1b-40b3-af7b-f35ec92a5d59",
        name: "Plumbing repair",
        service_type_id: "e623e7e4-c314-4809-a676-a3fd545d7234",
        service_type: { booking_flow: "standard" },
        is_active: true,
        category_id: "fixture-category",
        subcategory_id: null,
        category: { is_active: true },
        subcategory: null,
        ...catalog,
      },
    }),
    locations: { ...savedLocation, insert: insertLocation },
    bookings: { insert: insertBooking },
    booking_status_history: { insert: jest.fn().mockResolvedValue({}) },
    profiles: row({ full_name: "Test Customer" }),
  };
  jest.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => tables[table],
  } as unknown as ReturnType<typeof createAdminClient>);
  return { insertBooking, insertLocation, savedLocation };
}

function submitApiRequest(
  input: typeof request & { locationId?: string } = request,
) {
  return POST(
    new NextRequest("https://example.com/api/services/bookings", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  );
}

beforeEach(() => jest.clearAllMocks());

it.each([
  [false, "deactivated"],
  [false, "active"],
  [true, "suspended"],
])(
  "rejects a new booking when provider active is %s and status is %s",
  async (isActive, status) => {
    const { insertBooking, insertLocation } = mockBookingTables(
      isActive,
      status,
    );

    const result = await createBookingRequest(request);
    const response = await submitApiRequest();

    expect(result).toEqual({
      success: false,
      error: "This provider is currently unavailable.",
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: "This provider is currently unavailable.",
    });
    expect(insertLocation).not.toHaveBeenCalled();
    expect(insertBooking).not.toHaveBeenCalled();
    expect(notifyProviderNewBooking).not.toHaveBeenCalled();
  },
);

it("accepts requests in both flows when the provider is active", async () => {
  const { insertBooking } = mockBookingTables(true, "active");

  const result = await createBookingRequest(request);
  const response = await submitApiRequest();

  expect(result).toEqual({ success: true, bookingId });
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ success: true, bookingId });
  expect(insertBooking).toHaveBeenCalledTimes(2);
  expect(insertBooking).toHaveBeenCalledWith(
    expect.objectContaining({
      customer_id: customerId,
      provider_id: request.providerId,
      status: "submitted",
    }),
  );
});

it("returns the same unavailable response if the provider is suspended before the insert commits", async () => {
  const { insertBooking } = mockBookingTables(true, "active");
  const unavailable = "This provider is currently unavailable.";
  const insertResult = row({ id: bookingId });
  insertResult.single.mockResolvedValue({
    data: null,
    error: { message: unavailable },
  });
  insertBooking.mockReturnValue(insertResult);

  await expect(createBookingRequest(request)).resolves.toEqual({
    success: false,
    error: unavailable,
  });
  const response = await submitApiRequest();
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error: unavailable });
  expect(notifyProviderNewBooking).not.toHaveBeenCalled();
});

it.each([
  { is_active: false },
  { category: { is_active: false } },
  {
    subcategory_id: "fixture-subcategory",
    subcategory: { is_active: false, category_id: "fixture-category" },
  },
  {
    subcategory_id: "fixture-subcategory",
    subcategory: { is_active: true, category_id: "another-category" },
  },
  { subcategory_id: "fixture-subcategory", subcategory: null },
])(
  "does not accept a booking for an unpublished service hierarchy %#",
  async (catalog) => {
    const unavailable = "This service is currently unavailable.";
    const { insertBooking, insertLocation } = mockBookingTables(
      true,
      "active",
      catalog,
    );
    await expect(createBookingRequest(request)).resolves.toEqual({
      success: false,
      error: unavailable,
    });
    const response = await submitApiRequest();
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: unavailable });
    expect(insertLocation).not.toHaveBeenCalled();
    expect(insertBooking).not.toHaveBeenCalled();
  },
);

it("returns a 422 availability response if the service is unpublished before the insert commits", async () => {
  const { insertBooking } = mockBookingTables(true, "active");
  const unavailable = "This service is currently unavailable.";
  const insertResult = row({ id: bookingId });
  insertResult.single.mockResolvedValue({
    data: null,
    error: { message: unavailable },
  });
  insertBooking.mockReturnValue(insertResult);
  await expect(createBookingRequest(request)).resolves.toEqual({
    success: false,
    error: unavailable,
  });
  const response = await submitApiRequest();
  expect(response.status).toBe(422);
  expect(await response.json()).toEqual({ error: unavailable });
  expect(notifyProviderNewBooking).not.toHaveBeenCalled();
});

it.each([true, false])(
  "uses a saved location only when it belongs to the caller (%s)",
  async (owned) => {
    const locationId = "1514e727-a280-49bf-8439-2f36dd6845fc";
    const input = { ...request, locationId };
    const { insertBooking, insertLocation, savedLocation } = mockBookingTables(
      true,
      "active",
    );
    if (!owned)
      savedLocation.single.mockResolvedValue({ data: null, error: null });

    const result = await createBookingRequest(input);
    const response = await submitApiRequest(input);
    expect(savedLocation.eq.mock.calls).toEqual([
      ["id", locationId],
      ["user_id", customerId],
      ["id", locationId],
      ["user_id", customerId],
    ]);
    expect(insertLocation).not.toHaveBeenCalled();
    if (owned) {
      expect(result).toEqual({ success: true, bookingId });
      expect(response.status).toBe(201);
      expect(insertBooking).toHaveBeenCalledTimes(2);
    } else {
      const error = "Couldn’t use this saved address.";
      expect(result).toEqual({ success: false, error });
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ error });
      expect(insertBooking).not.toHaveBeenCalled();
    }
  },
);
