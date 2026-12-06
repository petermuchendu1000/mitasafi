/** @jest-environment node */

import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";
import { listAdminDisputes } from "../admin-disputes";

jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const admin = jest.mocked(createAdminClient);
const requireRole = jest.mocked(requireAdmin);
const filters = {
  status: "active",
  priority: "urgent",
  page: 1,
  pageSize: 20,
} as const;
const bookingId = "2121d838-2328-4704-a560-eefb2210d815";

function withResponses(...responses: Response[]) {
  const requests: URL[] = [];
  admin.mockReturnValue(
    createClient<Database>("https://example.test", "fake-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input) => {
          requests.push(new URL(String(input)));
          const response = responses.shift();
          if (!response) throw new Error("Unexpected request");
          return response;
        },
      },
    }),
  );
  return requests;
}

beforeEach(() => {
  jest.clearAllMocks();
  requireRole.mockResolvedValue({ userId: "reviewer", error: null });
});

it("checks the admin role before opening a dispute query", async () => {
  requireRole.mockResolvedValue({
    userId: null,
    error: "Admin access required.",
  });

  const result = await listAdminDisputes(filters);
  expect(result.data).toEqual([]);
  expect(result.error).toBeTruthy();
  expect(admin).not.toHaveBeenCalled();
});

it("filters by status, urgency and exact reference and projects only summary data", async () => {
  const requests = withResponses(
    Response.json(
      [
        {
          id: "case-id",
          booking_id: bookingId,
          dispute_type: "safety",
          severity: "high",
          status: "open",
          refund_status: null,
          created_at: null,
          booking: {
            status: "disputed",
            service: { name: "Kitchen pipe repair" },
            customer: { full_name: "Customer" },
            provider: { business_name: "Provider" },
          },
        },
      ],
      { headers: { "Content-Range": "0-0/21" } },
    ),
  );

  const result = await listAdminDisputes({ ...filters, reference: bookingId });

  expect(result).toEqual({
    total: 21,
    error: null,
    data: [
      {
        id: "case-id",
        bookingId,
        disputeType: "safety",
        severity: "high",
        status: "open",
        refundStatus: null,
        createdAt: null,
        bookingStatus: "disputed",
        serviceName: "Kitchen pipe repair",
        customerName: "Customer",
        providerName: "Provider",
      },
    ],
  });
  expect(requests).toHaveLength(1);
  expect(requests[0].searchParams.get("status")).toBe(
    "in.(open,investigating)",
  );
  expect(requests[0].searchParams.get("order")).toBe(
    "created_at.asc.nullslast,id.asc",
  );
  expect(requests[0].searchParams.getAll("or")).toEqual([
    "(id.eq." + bookingId + ",booking_id.eq." + bookingId + ")",
    "(severity.eq.high,dispute_type.eq.safety)",
  ]);
  expect(requests[0].searchParams.get("select")).not.toContain("evidence_urls");
  expect(requests[0].searchParams.get("select")).not.toContain("description");
});

it("gets the exact total for an older page after queue entries are removed", async () => {
  const requests = withResponses(
    Response.json(
      { code: "PGRST103", message: "Range not satisfiable" },
      { status: 416 },
    ),
    Response.json([], { headers: { "Content-Range": "*/8" } }),
  );

  expect(await listAdminDisputes({ ...filters, page: 2 })).toEqual({
    data: [],
    total: 8,
    error: null,
  });
  expect(requests.map((url) => url.searchParams.get("offset"))).toEqual([
    "20",
    "0",
  ]);
});

it("limits booking follow-up to terminal cases with a still-disputed booking", async () => {
  const requests = withResponses(
    Response.json([], { headers: { "Content-Range": "*/0" } }),
    Response.json([], { headers: { "Content-Range": "*/0" } }),
  );

  await listAdminDisputes({ ...filters, status: "follow-up" });
  await listAdminDisputes({ ...filters, status: "all" });

  const followUp = requests[0].searchParams;
  expect(followUp.get("select")).toContain(
    "booking_disputes_booking_id_fkey!inner",
  );
  expect(followUp.get("status")).toBe("in.(resolved,closed)");
  expect(followUp.get("booking.status")).toBe("eq.disputed");
  expect(requests[1].searchParams.has("status")).toBe(false);
  expect(requests[1].searchParams.has("booking.status")).toBe(false);
});

it("finds pending or approved refunds by exact reference, oldest first", async () => {
  const requests = withResponses(
    Response.json([], { headers: { "Content-Range": "*/0" } }),
  );

  await listAdminDisputes({
    ...filters,
    status: "refund-review",
    reference: bookingId,
  });

  const query = requests[0].searchParams;
  expect(query.get("refund_status")).toBe("in.(pending,approved)");
  expect(query.get("status")).toBeNull();
  expect(query.get("order")).toBe("created_at.asc.nullslast,id.asc");
  expect(query.getAll("or")).toContain(
    "(id.eq." + bookingId + ",booking_id.eq." + bookingId + ")",
  );
});
