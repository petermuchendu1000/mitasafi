/** @jest-environment node */

import { NextRequest } from "next/server";
import { GET, PATCH } from "./route";
import { createClient } from "@/lib/supabase/server";

jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const id = "be929b2a-3de9-4fc9-a84f-d5f8575e4cef";
const ownerId = "d78016e8-be79-4118-82ba-1f366f4ba178";
const otherId = "e2b77217-7105-4b51-9871-50cc1319cbd4";
const request = new NextRequest(`https://mitasafi.example.test/api/landlord/inquiries/${id}`);
const stored = {
  id,
  listing_id: otherId,
  name: "Sample Enquirer",
  email: "enquirer@example.test",
  phone: "+254712345678",
  message: "Private question.",
  request_viewing: false,
  preferred_viewing_time: null,
  preferred_viewing_day: null,
  status: "new",
  landlord_notes: null,
  source: "listing_page",
  created_at: "2026-12-14T08:00:00Z",
  listings: { title: "Sample studio", area: "Kilimani" },
};

function mockRequest(actor: string | null, readError = false) {
  const filters = new Map<string, string>();
  const query = {
    select: jest.fn(),
    eq: jest.fn(),
    maybeSingle: jest.fn(async () => ({
      data: filters.get("id") === id && filters.get("landlord_id") === ownerId ? stored : null,
      error: readError ? { code: "fixture" } : null,
    })),
  };
  query.select.mockReturnValue(query);
  query.eq.mockImplementation((column: string, value: string) => {
    filters.set(column, value);
    return query;
  });
  const from = jest.fn(() => query);
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: actor ? { id: actor } : null }, error: null }) },
    from,
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  return { from, query };
}

beforeEach(() => jest.resetAllMocks());

test("opens an exact owner-scoped inquiry by UUID before any inbox pagination and does not mutate it", async () => {
  const { from, query } = mockRequest(ownerId);
  const response = await GET(request, { params: Promise.resolve({ id: id.toUpperCase() }) });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(from).toHaveBeenCalledWith("inquiries");
  expect(query.eq.mock.calls).toEqual([["landlord_id", ownerId], ["id", id]]);
  expect(await response.json()).toEqual({
    inquiry: expect.objectContaining({
      id, phone: stored.phone, message: stored.message, status: "new", listing_title: "Sample studio",
    }),
  });
});

test.each([
  [otherId, id],
  [ownerId, otherId],
])("returns the same generic 404 for foreign or missing details", async (actor, inquiryId) => {
  mockRequest(actor);
  const response = await GET(request, { params: Promise.resolve({ id: inquiryId }) });
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "Inquiry not found" });
});

test("refuses signed-out and malformed requests before any private read", async () => {
  const { from } = mockRequest(null);
  const signedOut = await GET(request, { params: Promise.resolve({ id }) });
  expect(signedOut.status).toBe(401);
  const invalid = await GET(request, { params: Promise.resolve({ id: "not-a-reference" }) });
  expect(invalid.status).toBe(404);
  expect(from).not.toHaveBeenCalled();
});

test("returns a recoverable unavailable response on read failure", async () => {
  mockRequest(ownerId, true);
  const response = await GET(request, { params: Promise.resolve({ id }) });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "Couldn’t load the inquiry. Try again." });
});

test.each([false, true])(
  "requires a matching owned write before confirming an explicit status update (%s)",
  async (ownershipUnchanged) => {
    const write = {
      eq: jest.fn(),
      select: jest.fn(),
      maybeSingle: jest.fn().mockResolvedValue({
        data: ownershipUnchanged ? { id } : null,
        error: null,
      }),
    };
    write.eq.mockReturnValue(write);
    write.select.mockReturnValue(write);
    const update = jest.fn().mockReturnValue(write);
    jest.mocked(createClient).mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: ownerId } }, error: null }) },
      from: () => ({
        select: () => ({
          eq: () => ({
            single: async () => ({ data: { id, landlord_id: ownerId }, error: null }),
          }),
        }),
        update,
      }),
    } as unknown as Awaited<ReturnType<typeof createClient>>);
    const statusChange = new NextRequest(request.url, {
      method: "PATCH",
      body: JSON.stringify({ status: "viewing_scheduled", landlord_notes: "Agreed by phone." }),
    });
    const response = await PATCH(statusChange, { params: Promise.resolve({ id }) });
    expect(response.status).toBe(ownershipUnchanged ? 200 : 404);
    expect(update).toHaveBeenCalledWith({ status: "viewing_scheduled", landlord_notes: "Agreed by phone." });
    expect(write.eq.mock.calls).toEqual([["id", id], ["landlord_id", ownerId]]);
    expect(write.select).toHaveBeenCalledWith("id");
  },
);
