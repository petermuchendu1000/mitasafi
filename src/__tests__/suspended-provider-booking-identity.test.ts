import { getBookingById, getCustomerBookings } from "@/lib/services/bookings";
import { getSavedProviders } from "@/lib/services/dashboard";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

jest.mock("@/lib/supabase/admin");
jest.mock("@/lib/supabase/server");

const customerId = "fixture-customer";
const otherUser = "fixture-other-customer";
const providerId = "fixture-provider";
const provider = {
  id: providerId,
  business_name: "Nuru Home Services",
  profile_photo_url: null,
};
const booking = {
  id: "fixture-booking",
  customer_id: customerId,
  provider_id: providerId,
  provider: null,
};
const inaccessible = { ...booking, id: "different-booking", customer_id: otherUser };

function mockBookingClient(userId: string, rows = [booking]) {
  const select = jest.fn().mockReturnThis();
  const eq = jest.fn().mockReturnThis();
  const bookings = {
    eq,
    select,
    order: jest.fn().mockReturnThis(),
    range: jest.fn().mockResolvedValue({ data: rows, error: null, count: rows.length }),
    single: jest.fn().mockResolvedValue({ data: rows[0], error: null }),
  };
  const profile = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue({ data: null, error: null }),
  };
  const history = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    order: jest.fn().mockResolvedValue({ data: [] }),
  };
  const from = jest.fn((table) => {
    if (table === "bookings") return bookings;
    if (table === "service_providers") return profile;
    return history;
  });
  jest.mocked(createClient).mockResolvedValue({
    from,
    auth: { getUser: async () => ({ data: { user: { id: userId } } }) },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
}

function mockPrivateProvider() {
  const select = jest.fn().mockReturnThis();
  const byId = jest.fn().mockResolvedValue({ data: [provider], error: null });
  const from = jest.fn().mockReturnValue({ select, in: byId });
  jest.mocked(createAdminClient).mockReturnValue({
    from,
  } as unknown as ReturnType<typeof createAdminClient>);
  return { select, byId };
}

beforeEach(() => jest.resetAllMocks());

it("retains only the suspended provider's display identity in the owner's booking", async () => {
  mockBookingClient(customerId);
  const { select, byId } = mockPrivateProvider();
  const result = await getBookingById(booking.id, customerId);

  expect(result.booking?.provider).toEqual({
    ...provider,
    phone: null,
    average_rating: null,
    profile_visible: false,
  });
  expect(select).toHaveBeenCalledWith("id, business_name, profile_photo_url");
  expect(byId).toHaveBeenCalledWith("id", [providerId]);
});

it("hydrates customer bookings with one scoped provider lookup", async () => {
  mockBookingClient(customerId, [booking, { ...booking, id: "second-booking" }]);
  const { byId } = mockPrivateProvider();
  const result = await getCustomerBookings({ customerId });
  expect(result.bookings.map(({ provider }) => provider?.business_name)).toEqual([
    "Nuru Home Services",
    "Nuru Home Services",
  ]);
  expect(byId).toHaveBeenCalledTimes(1);
  expect(byId).toHaveBeenCalledWith("id", [providerId]);
});

it("never hydrates private booking identities for another authenticated principal", async () => {
  mockBookingClient(otherUser, [booking, inaccessible]);
  mockPrivateProvider();

  const unauthorized = await getBookingById(booking.id, otherUser);
  expect(unauthorized.booking).toBeNull();
  const forged = await getBookingById(booking.id, customerId);
  expect(forged.booking?.provider).toBeFalsy();
  await getCustomerBookings({ customerId });
  expect(createAdminClient).not.toHaveBeenCalled();
});

it("scopes saved providers to visible profiles through the cookie client", async () => {
  const query = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    order: jest.fn().mockResolvedValue({ data: [], error: null }),
  };
  const from = jest.fn().mockReturnValue(query);
  jest.mocked(createClient).mockResolvedValue({
    from,
  } as unknown as Awaited<ReturnType<typeof createClient>>);

  await expect(getSavedProviders(customerId)).resolves.toEqual({ providers: [], error: null });
  expect(query.select).toHaveBeenCalledWith(
    expect.stringContaining("provider:service_providers!provider_id!inner"),
  );
  expect(query.eq.mock.calls).toEqual([
    ["user_id", customerId],
    ["provider.account_status", "active"],
  ]);
  expect(createAdminClient).not.toHaveBeenCalled();
});
