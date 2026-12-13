/** @jest-environment node */

import { after, NextRequest } from "next/server";
import { POST } from "@/app/api/services/jobs/[id]/quotes/route";
import { submitQuote } from "@/app/dashboard/provider/jobs/[id]/quote/actions";
import { getCachedUser } from "@/lib/cache/queries";
import { notifyCustomerQuoteSent } from "@/lib/notifications/triggers";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/server", () => ({
  ...jest.requireActual("next/server"),
  after: jest.fn(),
}));
jest.mock("@/lib/cache/queries");
jest.mock("@/lib/notifications/triggers", () => ({
  notifyCustomerQuoteSent: jest.fn(),
}));
jest.mock("@/lib/supabase/admin");
jest.mock("@/lib/supabase/server");

const bookingId = "10000000-0000-4000-8000-000000000011";
const providerId = "10000000-0000-4000-8000-000000000012";
const providerUserId = "10000000-0000-4000-8000-000000000013";
const customerId = "10000000-0000-4000-8000-000000000014";
const quoteId = "10000000-0000-4000-8000-000000000015";
const offer = {
  quotedPrice: 1450,
  breakdown: [],
  description: "Visit",
  validityDays: 8,
};
const savedQuote = {
  id: quoteId,
  status: "sent",
  quoted_price: 1450,
  offer_version: null,
};

function row(data: Record<string, unknown>) {
  return {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue({ data, error: null }),
  };
}

function fixture(result: unknown, userId: string | null = providerUserId) {
  const user = userId
    ? ({ id: userId } as NonNullable<
        Awaited<ReturnType<typeof getCachedUser>>["user"]
      >)
    : null;
  jest
    .mocked(getCachedUser)
    .mockResolvedValue(
      user ? { user, error: null } : { user: null, error: "Not signed in" },
    );
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user }, error: null }) },
  } as unknown as Awaited<ReturnType<typeof createClient>>);

  const tables: Record<string, unknown> = {
    bookings: row({
      provider_id: providerId,
      customer_id: customerId,
      service_id: "service-1",
    }),
    service_providers: row({
      user_id: providerUserId,
      account_status: "active",
      business_name: "Test provider",
    }),
    services: row({ name: "Cleaning" }),
  };
  const rpc = jest.fn(async (name: string) =>
    name === "send_service_quote" ? result : { data: [], error: null },
  );
  const from = jest.fn((table: string) => tables[table]);
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc, from } as unknown as ReturnType<
      typeof createAdminClient
    >);
  return { rpc, from };
}

function post(input: unknown) {
  return POST(
    new NextRequest(
      `https://example.test/api/services/jobs/${bookingId}/quotes`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
    ),
    { params: Promise.resolve({ id: bookingId }) },
  );
}

beforeEach(() => jest.resetAllMocks());

it("returns the committed actionable quote and its offer version from the REST entry point", async () => {
  const { rpc, from } = fixture({
    data: { quote: savedQuote, notify: true, isRevision: false },
    error: null,
  });
  const response = await post(offer);

  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({
    quote: { ...savedQuote, offerVersion: quoteId },
  });
  expect(rpc).toHaveBeenCalledWith("send_service_quote", {
    p_booking_id: bookingId,
    p_provider_user_id: providerUserId,
    p_quoted_price: 1450,
    p_breakdown: [],
    p_description: "Visit",
    p_validity_days: 8,
    p_allow_revision: false,
  });
  expect(from).not.toHaveBeenCalledWith("booking_quotes");
  expect(after).toHaveBeenCalledTimes(1);
  const work = jest.mocked(after).mock.calls[0][0];
  if (typeof work !== "function")
    throw new Error("Expected a post-commit notification callback");
  await work();
  expect(notifyCustomerQuoteSent).toHaveBeenCalledWith(
    expect.objectContaining({
      bookingId,
      customerUserId: customerId,
      quotedPrice: 1450,
    }),
  );
});

it("returns the same quote on an exact replay without sending another notice", async () => {
  fixture({
    data: { quote: savedQuote, notify: false, isRevision: false },
    error: null,
  });
  const response = await post(offer);
  expect(response.status).toBe(201);
  expect((await response.json()).quote.id).toBe(quoteId);
  expect(after).not.toHaveBeenCalled();
});

it("uses the atomic send for dashboard revisions", async () => {
  const { rpc } = fixture({
    data: {
      quote: { ...savedQuote, offer_version: "revision" },
      notify: true,
      isRevision: true,
    },
    error: null,
  });
  await expect(submitQuote(bookingId, offer)).resolves.toEqual({
    success: true,
    quoteId,
  });
  expect(rpc).toHaveBeenCalledWith(
    "send_service_quote",
    expect.objectContaining({ p_allow_revision: true }),
  );
});

it("rejects changed legacy terms as a conflict without notifying the customer", async () => {
  const error =
    "A quote already exists. Review its terms before sending again.";
  fixture({ data: null, error: { message: error } });
  const response = await post(offer);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error });
  expect(after).not.toHaveBeenCalled();
});

it("rejects malformed pricing and unrelated callers before the send RPC", async () => {
  const { rpc } = fixture(null, customerId);
  expect((await post({ ...offer, validityDays: 1.5 })).status).toBe(400);
  expect((await post({ ...offer, quotedPrice: 100.001 })).status).toBe(400);
  expect((await post(offer)).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});

it("keeps both entry points closed to signed-out callers", async () => {
  const { rpc } = fixture(null, null);
  expect((await post(offer)).status).toBe(401);
  await expect(submitQuote(bookingId, offer)).resolves.toEqual({
    success: false,
    error: "Please sign in.",
  });
  expect(rpc).not.toHaveBeenCalled();
});

it("keeps the REST defaults for omitted breakdown, description and validity", async () => {
  const { rpc } = fixture({
    data: { quote: savedQuote, notify: false, isRevision: false },
    error: null,
  });
  expect((await post({ quotedPrice: 1450 })).status).toBe(201);
  expect(rpc).toHaveBeenCalledWith(
    "send_service_quote",
    expect.objectContaining({
      p_breakdown: [],
      p_description: null,
      p_validity_days: 7,
    }),
  );
});
