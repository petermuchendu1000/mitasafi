/** @jest-environment node */

import { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { GET, PATCH, POST } from "./route";

jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/notifications/triggers", () => ({ notifyNewMessage: jest.fn() }));

const bookingId = "f7a53fad-317a-4cee-8c84-07d3b507cda5";
const customerId = "dea4ee10-a766-4787-8847-87bf1b85e8e7";
const providerId = "c328f9dc-ba36-4b26-8349-88dbe641b257";
const providerUserId = "35fec70f-8580-40c7-a624-b8fa9eca770b";
const unrelatedUserId = "2291588b-25fc-4299-bc0e-295eaf1cbe52";

function session(actor: string) {
  const messageQuery = {
    eq: jest.fn(),
    order: jest.fn(),
    limit: jest.fn().mockResolvedValue({ data: [], error: null }),
  };
  messageQuery.eq.mockReturnValue(messageQuery);
  messageQuery.order.mockReturnValue(messageQuery);
  const readThread = jest.fn(() => ({ select: () => messageQuery }));
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: actor } } }) },
    from: readThread,
  } as unknown as Awaited<ReturnType<typeof createClient>>);

  const booking = { id: bookingId, customer_id: customerId, provider_id: providerId, status: "confirmed" };
  const findActor = jest.fn((table) => ({
    select: () => ({
      eq: (column: string, value: string) => ({
        single: async () => ({
          data: table === "bookings" && column === "id" && value === bookingId
            ? booking
            : table === "service_providers" && column === "id" && value === providerId
              ? { user_id: providerUserId }
              : null,
          error: null,
        }),
      }),
    }),
  }));
  jest.mocked(createAdminClient).mockReturnValue({ from: findActor } as unknown as ReturnType<typeof createAdminClient>);
  return { readThread, messageQuery, findActor };
}

const request = (method: string) =>
  new NextRequest(`https://mitasafi.example.test/api/services/jobs/${bookingId}/messages`, { method });
const context = () => ({ params: Promise.resolve({ id: bookingId }) });

it.each([["GET", GET], ["PATCH", PATCH], ["POST", POST]] as const)(
  "denies %s for a signed-in account that is outside the booking",
  async (method, handle) => {
    const { readThread, findActor } = session(unrelatedUserId);
    const result = await handle(request(method), context());
    expect(result.status).toBe(403);
    expect(readThread).not.toHaveBeenCalled();
    expect(findActor.mock.calls).toEqual([["bookings"], ["service_providers"]]);
  },
);

it.each([customerId, providerUserId])(
  "allows the exact historical message read for participant %s",
  async (actor) => {
    const { readThread, messageQuery } = session(actor);
    const result = await GET(request("GET"), context());
    expect(result.status).toBe(200);
    expect(readThread).toHaveBeenCalledWith("booking_messages");
    expect(messageQuery.eq).toHaveBeenCalledWith("booking_id", bookingId);
    expect(await result.json()).toEqual({ messages: [], hasMore: false });
  },
);
