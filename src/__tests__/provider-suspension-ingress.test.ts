/** @jest-environment node */

import { NextRequest } from "next/server";
import { POST as sendQuoteApi } from "@/app/api/services/jobs/[id]/quotes/route";
import { POST as acceptQuoteApi } from "@/app/api/services/jobs/[id]/quotes/[quoteId]/accept/route";
import { GET as getOwnProviderApi } from "@/app/api/services/providers/me/route";
import {
  acceptQuote,
  rejectQuote,
} from "@/app/dashboard/bookings/[id]/quote/actions";
import { submitQuote } from "@/app/dashboard/provider/jobs/[id]/quote/actions";
import { getCachedProviderId, getCachedUser } from "@/lib/cache/queries";
import {
  notifyProviderQuoteAccepted,
  notifyProviderQuoteRejected,
} from "@/lib/notifications/triggers";
import { getProviderById } from "@/lib/services/providers";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/cache/queries");
jest.mock("@/lib/notifications/triggers", () => ({
  notifyProviderQuoteAccepted: jest.fn(),
  notifyProviderQuoteRejected: jest.fn(),
}));
jest.mock("@/lib/supabase/admin");
jest.mock("@/lib/supabase/server");

const customerId = "10000000-0000-4000-8000-000000000001";
const providerId = "10000000-0000-4000-8000-000000000002";
const providerUserId = "10000000-0000-4000-8000-000000000003";
const bookingId = "10000000-0000-4000-8000-000000000004";
const quoteId = "10000000-0000-4000-8000-000000000005";
const serviceId = "10000000-0000-4000-8000-000000000006";
const unavailable = "This provider is currently unavailable.";

function mockAuth(id: string, from = jest.fn()) {
  const user = { id } as NonNullable<
    Awaited<ReturnType<typeof getCachedUser>>["user"]
  >;
  jest.mocked(getCachedUser).mockResolvedValue({ user, error: null });
  jest.mocked(createClient).mockResolvedValue({
    from,
    auth: { getUser: async () => ({ data: { user }, error: null }) },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
}

function row(data: object | null, error: object | null = null) {
  return {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue({ data, error }),
  };
}

function mutation(data: object | null) {
  const result = {
    eq: jest.fn().mockReturnThis(),
    in: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data, error: null }),
  };
  return { ...result, update: jest.fn().mockReturnValue(result) };
}

function mockAdmin(status = "quote_sent") {
  const booking = row({
    id: bookingId,
    customer_id: customerId,
    provider_id: providerId,
    quoted_price: 1800,
    service_id: serviceId,
    status,
  });
  const provider = row({
    id: providerId,
    user_id: providerUserId,
    account_status: "suspended",
  });
  const tables: Record<string, unknown> = {
    bookings: booking,
    service_providers: provider,
    profiles: row({ full_name: "Fixture Customer" }),
    services: row({ name: "Home cleaning" }),
  };
  const from = jest.fn((table: string) => tables[table]);
  const rpc = jest.fn();
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ from, rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  return { from, rpc };
}

function request(path: string, body?: object) {
  return new NextRequest(`https://example.test${path}`, {
    method: "POST",
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

beforeEach(() => jest.resetAllMocks());

it("rejects suspended provider quote submissions in both ingress paths before writes", async () => {
  mockAuth(providerUserId);
  jest
    .mocked(getCachedProviderId)
    .mockResolvedValue({ providerId, error: null });
  const { from, rpc } = mockAdmin("submitted");
  const quote = {
    quotedPrice: 2000,
    breakdown: [],
    description: "",
    validityDays: 7,
  };

  const response = await sendQuoteApi(
    request(`/api/services/jobs/${bookingId}/quotes`, quote),
    { params: Promise.resolve({ id: bookingId }) },
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: unavailable });
  await expect(submitQuote(bookingId, quote)).resolves.toEqual({
    success: false,
    error: unavailable,
  });
  expect(from).not.toHaveBeenCalledWith("booking_quotes");
  expect(rpc).not.toHaveBeenCalled();
});

it("applies the atomic acceptance gate to both customer ingress paths", async () => {
  mockAuth(customerId);
  const { from, rpc } = mockAdmin();
  rpc.mockResolvedValue({ data: null, error: { message: unavailable } });
  const response = await acceptQuoteApi(
    request(`/api/services/jobs/${bookingId}/quotes/${quoteId}/accept`),
    { params: Promise.resolve({ id: bookingId, quoteId }) },
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: unavailable });
  await expect(acceptQuote(bookingId, quoteId)).resolves.toEqual({
    success: false,
    error: unavailable,
  });
  expect(from).not.toHaveBeenCalledWith("booking_quotes");
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenCalledWith("accept_service_booking_quote", {
    p_booking_id: bookingId,
    p_customer_id: customerId,
    p_quote_id: quoteId,
  });
  expect(notifyProviderQuoteAccepted).not.toHaveBeenCalled();
});

it("uses the committed quote price in the existing provider notification", async () => {
  mockAuth(customerId);
  const { rpc } = mockAdmin();
  rpc.mockResolvedValue({ data: 2200, error: null });
  jest.mocked(notifyProviderQuoteAccepted).mockResolvedValue({ success: true });
  await expect(acceptQuote(bookingId, quoteId)).resolves.toEqual({
    success: true,
  });
  expect(notifyProviderQuoteAccepted).toHaveBeenCalledWith({
    providerUserId,
    providerId,
    bookingId,
    customerName: "Fixture Customer",
    serviceName: "Home cleaning",
    agreedPrice: 2200,
  });
});

it.each([
  [false, { success: false, error: "This quote can no longer be declined." }],
  [true, { success: true }],
] as const)(
  "declines only a still-open quote even while a provider is suspended (%s)",
  async (quoteChanged, expected) => {
    mockAuth(customerId);
    const { from } = mockAdmin();
    const defaultFrom = from.getMockImplementation()!;
    const booking = mutation({ id: bookingId });
    const quote = mutation(quoteChanged ? { id: quoteId } : null);
    from.mockImplementation((table) => {
      if (table === "bookings")
        return { ...(defaultFrom(table) as object), update: booking.update };
      if (table === "booking_quotes") {
        return {
          ...row({ id: quoteId, booking_id: bookingId, status: "sent" }),
          update: quote.update,
        };
      }
      return defaultFrom(table);
    });
    jest
      .mocked(notifyProviderQuoteRejected)
      .mockResolvedValue({ success: true });
    await expect(
      rejectQuote(bookingId, quoteId, "Example decline"),
    ).resolves.toEqual(expected);
    expect(quote.in).toHaveBeenCalledWith("status", ["sent", "viewed"]);
    if (quoteChanged) {
      expect(booking.eq).toHaveBeenCalledWith("status", "quote_sent");
      expect(notifyProviderQuoteRejected).toHaveBeenCalled();
    } else {
      expect(booking.update).not.toHaveBeenCalled();
      expect(notifyProviderQuoteRejected).not.toHaveBeenCalled();
    }
  },
);

it("returns the signed-in owner's suspended profile while keeping the public lookup restricted", async () => {
  const hidden = row(null, { code: "PGRST116" });
  const own = row({
    id: providerId,
    user_id: providerUserId,
    account_status: "suspended",
  });
  const intervals = { ...row({}), data: [] };
  const from = jest
    .fn()
    .mockReturnValueOnce(own)
    .mockReturnValueOnce(intervals)
    .mockReturnValueOnce(hidden);
  mockAuth(providerUserId, from);

  const response = await getOwnProviderApi();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    provider: { id: providerId, account_status: "suspended" },
  });
  expect(own.eq.mock.calls).toEqual([["user_id", providerUserId]]);
  await expect(getProviderById(providerId)).resolves.toEqual({
    provider: null,
    error: "Provider not found",
  });
  expect(hidden.eq.mock.calls).toEqual([
    ["id", providerId],
    ["account_status", "active"],
  ]);
});
