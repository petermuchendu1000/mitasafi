/** @jest-environment node */
import { DELETE, GET, POST } from "./route";

const actor = "78000000-0000-4000-a000-000000000001";
const listing = "78000000-0000-4000-a000-000000000002";
const other = "78000000-0000-4000-a000-000000000003";
const site = "https://rentals.example.invalid";
const getUser = jest.fn();
const rpc = jest.fn();
const deliverable = jest.fn();
let ip = 10;

jest.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser } }),
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc }),
}));
jest.mock("@/lib/listing-waitlist/action-links", () => ({
  listingWaitlistLinksConfigured: () => true,
}));
jest.mock("@/lib/listing-waitlist/delivery", () => ({
  listingWaitlistEmailConfigured: () => deliverable(),
}));

function request(method: string, body?: object, origin = site) {
  return new Request(site + "/api/listing-waitlist?listing_id=" + listing, {
    method,
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      "X-Forwarded-For": "203.0.113." + ip++,
    },
    ...(body && { body: JSON.stringify(body) }),
  });
}
function answer(status: string) {
  rpc.mockReturnValue({
    abortSignal: async () => ({ data: { status }, error: null }),
  });
}
const base = { listing_id: listing, email: " RENTER@example.invalid " };

beforeEach(() => {
  jest.resetAllMocks();
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  deliverable.mockReturnValue(true);
  answer("confirmation_needed");
});

it.each(["confirmation_needed", "waiting", "rate_limited"])(
  "returns the same private guest acknowledgement for %s",
  async (status) => {
    answer(status);
    const result = await POST(
      request("POST", {
        ...base,
        user_id: other,
        phone: "0712345678",
        verified: true,
      }),
    );
    expect(result.status).toBe(202);
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    expect(await result.json()).toEqual({ status: "confirmation_needed" });
    expect(rpc).toHaveBeenCalledWith("join_listing_waitlist", {
      p_listing_id: listing,
      p_email: "renter@example.invalid",
    });
  },
);

it("binds confirmation-free enrollment to the cookie-bound actor", async () => {
  getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  answer("waiting");
  const result = await POST(request("POST", { ...base, user_id: other }));
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ status: "waiting" });
  expect(rpc).toHaveBeenCalledWith("join_listing_waitlist", {
    p_listing_id: listing,
    p_email: "renter@example.invalid",
    p_actor_id: actor,
  });
});

it("reports that the listing returned during signup", async () => {
  answer("available");
  const result = await POST(request("POST", base));
  expect(result.status).toBe(409);
  expect(await result.json()).toMatchObject({ code: "listing_available" });
});

it("rejects oversized and cross-origin forms and fails closed when auth or delivery is down", async () => {
  expect(
    (await POST(request("POST", base, "https://other.example.invalid"))).status,
  ).toBe(403);
  expect(
    (await POST(request("POST", { ...base, extra: "x".repeat(2100) }))).status,
  ).toBe(422);
  getUser.mockResolvedValue({
    data: { user: null },
    error: { name: "AuthRetryableFetchError" },
  });
  expect((await POST(request("POST", base))).status).toBe(503);
  deliverable.mockReturnValue(false);
  expect((await POST(request("POST", base))).status).toBe(503);
  expect(rpc).not.toHaveBeenCalled();
});

it("reads and leaves only the signed-in actor’s alert", async () => {
  expect((await GET(request("GET"))).status).toBe(401);
  expect((await DELETE(request("DELETE"))).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();

  getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  answer("waiting");
  expect(await (await GET(request("GET"))).json()).toEqual({
    status: "waiting",
  });

  answer("stopped");
  expect((await DELETE(request("DELETE"))).status).toBe(204);
  expect(rpc.mock.calls).toEqual([
    [
      "get_listing_waitlist_status",
      { p_actor_id: actor, p_listing_id: listing },
    ],
    ["leave_listing_waitlist", { p_actor_id: actor, p_listing_id: listing }],
  ]);
});
