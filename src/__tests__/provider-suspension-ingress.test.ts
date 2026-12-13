/** @jest-environment node */

import { after, NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import {
  GET as listQuotesApi,
  POST as sendQuoteApi,
} from "@/app/api/services/jobs/[id]/quotes/route";
import { POST as acceptQuoteApi } from "@/app/api/services/jobs/[id]/quotes/[quoteId]/accept/route";
import { GET as getOwnProviderApi } from "@/app/api/services/providers/me/route";
import {
  acceptQuote,
  rejectQuote,
} from "@/app/dashboard/bookings/[id]/quote/actions";
import { submitQuote } from "@/app/dashboard/provider/jobs/[id]/quote/actions";
import { confirmBookingAfterQuote } from "@/app/dashboard/provider/jobs/[id]/actions";
import { getCachedProviderId, getCachedUser } from "@/lib/cache/queries";
import {
  notifyCustomerBookingConfirmed,
  notifyProviderQuoteAccepted,
  notifyProviderQuoteRejected,
} from "@/lib/notifications/triggers";
import { getProviderById } from "@/lib/services/providers";
import { getQuotesByBookingId } from "@/lib/services/quotes";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { BookingQuote } from "@/types/bookings";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/server", () => ({
  ...jest.requireActual("next/server"),
  after: jest.fn(),
}));
jest.mock("@/lib/cache/queries");
jest.mock("@/lib/services/quotes", () => ({ getQuotesByBookingId: jest.fn() }));
jest.mock("@/lib/notifications/triggers", () => ({
  notifyCustomerBookingConfirmed: jest.fn(),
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
const offerVersion = "10000000-0000-4000-8000-000000000007";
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
    request(`/api/services/jobs/${bookingId}/quotes/${quoteId}/accept`, {
      offerVersion,
    }),
    { params: Promise.resolve({ id: bookingId, quoteId }) },
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: unavailable });
  await expect(acceptQuote(bookingId, quoteId, offerVersion)).resolves.toEqual({
    success: false,
    error: unavailable,
  });
  expect(from).not.toHaveBeenCalledWith("booking_quotes");
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenCalledWith("accept_service_booking_quote", {
    p_booking_id: bookingId,
    p_customer_id: customerId,
    p_offer_version: offerVersion,
    p_quote_id: quoteId,
  });
  expect(notifyProviderQuoteAccepted).not.toHaveBeenCalled();
});

it("uses the committed quote price in the existing provider notification", async () => {
  mockAuth(customerId);
  const { rpc } = mockAdmin();
  rpc.mockResolvedValue({ data: 2200, error: null });
  jest.mocked(notifyProviderQuoteAccepted).mockResolvedValue({ success: true });
  await expect(acceptQuote(bookingId, quoteId, offerVersion)).resolves.toEqual({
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

it("returns the effective offer version when an authorized customer loads quotes", async () => {
  mockAuth(customerId);
  mockAdmin();
  jest.mocked(getQuotesByBookingId).mockResolvedValue({
    quotes: [
      { id: quoteId, offer_version: offerVersion },
      { id: bookingId, offer_version: null },
    ] as BookingQuote[],
    error: null,
  });

  const response = await listQuotesApi(
    new NextRequest(
      `https://example.test/api/services/jobs/${bookingId}/quotes`,
    ),
    { params: Promise.resolve({ id: bookingId }) },
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    quotes: [
      { id: quoteId, offerVersion, offer_version: offerVersion },
      { id: bookingId, offerVersion: bookingId, offer_version: null },
    ],
  });
});

it("requires a reviewed version before calling the acceptance RPC in either entry point", async () => {
  mockAuth(customerId);
  const { rpc } = mockAdmin();
  const response = await acceptQuoteApi(
    request(`/api/services/jobs/${bookingId}/quotes/${quoteId}/accept`),
    { params: Promise.resolve({ id: bookingId, quoteId }) },
  );
  expect(response.status).toBe(428);
  const expectedError =
    "This quote has changed. Reload to review the latest quote.";
  await expect(acceptQuote(bookingId, quoteId, "")).resolves.toEqual({
    success: false,
    error: expectedError,
    quoteChanged: true,
  });
  expect(rpc).not.toHaveBeenCalled();
  expect(notifyProviderQuoteAccepted).not.toHaveBeenCalled();
});

it("returns a reload signal in either entry point when the reviewed offer has changed", async () => {
  mockAuth(customerId);
  const { rpc } = mockAdmin();
  const message = "This quote has changed. Reload to review the latest quote.";
  rpc.mockResolvedValue({ data: null, error: { message } });

  const response = await acceptQuoteApi(
    request(`/api/services/jobs/${bookingId}/quotes/${quoteId}/accept`, {
      offerVersion,
    }),
    { params: Promise.resolve({ id: bookingId, quoteId }) },
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    code: "quote_changed",
    error: message,
  });
  await expect(acceptQuote(bookingId, quoteId, offerVersion)).resolves.toEqual({
    success: false,
    error: message,
    quoteChanged: true,
  });
  expect(notifyProviderQuoteAccepted).not.toHaveBeenCalled();
});

it("provider confirmation preserves the customer's accepted price when the quote mirror differs", async () => {
  mockAuth(providerUserId);
  jest
    .mocked(getCachedProviderId)
    .mockResolvedValue({ providerId, error: null });
  jest
    .mocked(notifyCustomerBookingConfirmed)
    .mockResolvedValue({ success: true });
  const { from, rpc } = mockAdmin("quote_accepted");
  const defaultLookup = from.getMockImplementation()!;
  const write = {
    eq: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({
      data: { id: bookingId, status: "confirmed" },
      error: null,
    }),
  };
  const update = jest.fn().mockReturnValue(write);
  from.mockImplementation((table) => {
    if (table === "bookings") {
      return {
        ...row({
          id: bookingId,
          customer_id: customerId,
          provider_id: providerId,
          status: "quote_accepted",
          quoted_price: 1500,
          agreed_price: 1650,
          service_id: serviceId,
        }),
        update,
      };
    }
    if (table === "service_providers") {
      return row({
        business_name: "Fixture Provider",
        account_status: "active",
        is_active: true,
        is_verified: true,
      });
    }
    return defaultLookup(table);
  });
  rpc.mockResolvedValue({ data: null, error: null });

  await expect(confirmBookingAfterQuote(bookingId)).resolves.toEqual({
    success: true,
  });
  expect(update).toHaveBeenCalledWith({
    status: "confirmed",
    provider_responded_at: expect.any(String),
  });
  expect(write.eq).toHaveBeenCalledWith("agreed_price", 1650);
  expect(notifyCustomerBookingConfirmed).toHaveBeenCalledWith({
    bookingId,
    customerUserId: customerId,
    providerName: "Fixture Provider",
    serviceName: "Home cleaning",
  });
});

it("declines a reviewed revision even with a suspended provider and uses the saved feedback", async () => {
  mockAuth(customerId);
  const { from, rpc } = mockAdmin();
  rpc.mockResolvedValue({
    data: { changed: true, reason: "Existing feedback" },
    error: null,
  });
  jest.mocked(notifyProviderQuoteRejected).mockResolvedValue({ success: true });

  await expect(
    rejectQuote(bookingId, quoteId, 2, "  New feedback  "),
  ).resolves.toEqual({
    success: true,
  });
  expect(rpc).toHaveBeenCalledWith("decline_service_booking_quote", {
    p_booking_id: bookingId,
    p_customer_id: customerId,
    p_quote_id: quoteId,
    p_reason: "New feedback",
    p_revision_count: 2,
  });
  expect(from).not.toHaveBeenCalledWith("booking_quotes");
  expect(revalidatePath).toHaveBeenCalledWith(
    `/dashboard/provider/jobs/${bookingId}/quote`,
  );
  expect(after).toHaveBeenCalledTimes(1);
  const [notify] = jest.mocked(after).mock.calls[0];
  if (typeof notify !== "function")
    throw new Error("Missing notification callback");
  await notify();
  expect(notifyProviderQuoteRejected).toHaveBeenCalledWith({
    providerUserId,
    providerId,
    bookingId,
    customerName: "Fixture Customer",
    serviceName: "Home cleaning",
    reason: "Existing feedback",
  });
});

it("refreshes a committed decline on retry without notifying the provider again", async () => {
  mockAuth(customerId);
  const { rpc } = mockAdmin("quote_rejected");
  rpc.mockResolvedValue({
    data: { changed: false, reason: null },
    error: null,
  });

  await expect(rejectQuote(bookingId, quoteId, 0)).resolves.toEqual({
    success: true,
  });
  expect(rpc).toHaveBeenCalledWith("decline_service_booking_quote", {
    p_booking_id: bookingId,
    p_customer_id: customerId,
    p_quote_id: quoteId,
    p_reason: null,
    p_revision_count: 0,
  });
  expect(revalidatePath).toHaveBeenCalledWith(
    `/dashboard/bookings/${bookingId}/quote`,
  );
  expect(after).not.toHaveBeenCalled();
});

it("returns the refresh message on a stale decline without scheduling a notification", async () => {
  mockAuth(customerId);
  const { rpc } = mockAdmin();
  const message = "This quote has changed. Reload to review the latest quote.";
  rpc.mockResolvedValue({ data: null, error: { message } });

  await expect(rejectQuote(bookingId, quoteId, 0)).resolves.toEqual({
    success: false,
    error: message,
    quoteChanged: true,
  });
  expect(after).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("checks the customer before sending a decline to the database", async () => {
  mockAuth(providerUserId);
  const { rpc } = mockAdmin();

  await expect(rejectQuote(bookingId, quoteId, 0)).resolves.toEqual({
    success: false,
    error: "This booking does not belong to you.",
  });
  expect(rpc).not.toHaveBeenCalled();
  expect(after).not.toHaveBeenCalled();
});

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
