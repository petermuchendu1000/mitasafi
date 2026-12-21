/** @jest-environment node */
import { POST } from "./route";
import { createAdminClient } from "@/lib/supabase/admin";

jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const site = "https://marketplace.example.invalid";
const leadId = "50000000-0000-4000-8000-000000000001";
const listingId = "60000000-0000-4000-8000-000000000001";
const rpc = jest.fn();
let counter = 20;

const searchLead = {
  lead_type: "search",
  intent: "sale",
  name: "Amina Buyer",
  email: "amina@example.invalid",
  phone: "",
  criteria: { intent: "sale", location: "nairobi", propertyType: "house" },
};

function post(value: unknown, origin = site) {
  return POST(
    new Request(`${site}/api/home-journey/leads`, {
      method: "POST",
      body: typeof value === "string" ? value : JSON.stringify(value),
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "X-Forwarded-For": `203.0.113.${counter++}`,
      },
    }),
  );
}

function outcome(data: unknown) {
  rpc.mockReturnValue({
    abortSignal: async () => ({ data, error: null }),
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as unknown as ReturnType<typeof createAdminClient>);
  outcome({ status: "created", id: leadId });
});

test("routes a search lead through the narrow service-role RPC", async () => {
  const response = await post(searchLead);
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ success: true, reference: leadId });
  expect(rpc).toHaveBeenCalledWith("submit_home_journey_lead", {
    p_lead: expect.objectContaining({
      lead_type: "search",
      intent: "sale",
      listing_id: null,
      email: "amina@example.invalid",
      phone: null,
      criteria: expect.objectContaining({ intent: "sale", location: "nairobi" }),
    }),
  });
});

test("accepts a property lead only for a sale listing", async () => {
  const response = await post({
    ...searchLead,
    lead_type: "property",
    listing_id: listingId,
    email: "",
    phone: "0712 345 678",
  });
  expect(response.status).toBe(201);
  expect(rpc).toHaveBeenCalledWith(
    "submit_home_journey_lead",
    expect.objectContaining({
      p_lead: expect.objectContaining({
        lead_type: "property",
        intent: "sale",
        listing_id: listingId,
        email: null,
        phone: "+254712345678",
      }),
    }),
  );
});

test("rejects missing contact details, rental property leads, and intent mismatches before any write", async () => {
  expect((await post({ ...searchLead, email: "", phone: "" })).status).toBe(422);
  expect((await post({ ...searchLead, email: "", phone: "14155552671" })).status).toBe(422);
  expect((await post({ ...searchLead, email: "", phone: "+00254712345678" })).status).toBe(422);
  expect((await post({ ...searchLead, lead_type: "property", listing_id: listingId, intent: "rent", criteria: { intent: "rent" } })).status).toBe(422);
  expect((await post({ ...searchLead, criteria: { intent: "rent" } })).status).toBe(422);
  expect((await post(searchLead, "https://foreign.example.invalid")).status).toBe(403);
  expect((await post("{not-json")).status).toBe(422);
  expect(rpc).not.toHaveBeenCalled();
});

test.each([
  [{ status: "unavailable" }, 409],
  [{ status: "rate_limited" }, 429],
  [{ status: "invalid" }, 422],
])("maps the database outcome without exposing lead records", async (data, status) => {
  outcome(data);
  const response = await post(searchLead);
  expect(response.status).toBe(status);
  expect(await response.json()).not.toHaveProperty("reference");
});

test("aligns the contact rate-limit retry header with the database's 24-hour window", async () => {
  outcome({ status: "rate_limited" });
  const response = await post(searchLead);
  expect(response.status).toBe(429);
  expect(response.headers.get("Retry-After")).toBe("86400");
});
