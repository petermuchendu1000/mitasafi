/** @jest-environment node */

import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";
import { listAdminPayments } from "../admin-payments";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const admin = jest.mocked(createAdminClient);
const requireRole = jest.mocked(requireAdmin);
const defaultFilters = {
  status: "needs-review",
  page: 1,
  pageSize: 20,
} as const;
const bookingId = "2121d838-2328-4704-a560-eefb2210d815";

function requestsWith(...responses: Response[]) {
  const requests: URL[] = [];
  admin.mockReturnValue(
    createClient<Database>("https://example.test", "fake-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (request) => {
          requests.push(new URL(String(request)));
          const response = responses.shift();
          if (!response) throw new Error("Unexpected request");
          return response;
        },
      },
    }),
  );
  return requests;
}

const empty = () => Response.json([], { headers: { "Content-Range": "*/0" } });

beforeEach(() => {
  jest.clearAllMocks();
  requireRole.mockResolvedValue({ userId: "admin", error: null });
});

it("checks authorization before sending any payment query", async () => {
  requireRole.mockResolvedValue({
    userId: null,
    error: "Admin access required.",
  });
  expect((await listAdminPayments(defaultFilters)).error).toBeTruthy();
  expect(admin).not.toHaveBeenCalled();
});

it("only accepts safe exact references", async () => {
  expect(
    (
      await listAdminPayments({
        ...defaultFilters,
        reference: "receipt),status.eq.completed",
      })
    ).error,
  ).toBeTruthy();
  expect(admin).not.toHaveBeenCalled();
});

it.each([
  ["needs-review", "needs_review"],
  ["pending", "awaiting_confirmation"],
  ["mismatch", "amount_mismatch"],
  ["stale", "stale"],
  ["booking-sync", "booking_out_of_sync"],
] as const)(
  "filters %s in the projection and sorts by age",
  async (status, column) => {
    const requests = requestsWith(empty());
    expect(await listAdminPayments({ ...defaultFilters, status })).toEqual({
      data: [],
      total: 0,
      error: null,
    });

    const [request] = requests;
    expect(request.pathname).toBe("/rest/v1/admin_booking_payment_queue");
    expect(request.searchParams.get(column)).toBe("eq.true");
    expect(request.searchParams.get("order")).toBe(
      "created_at.asc.nullslast,payment_id.asc",
    );
  },
);

it("supports exact UUID and checkout lookups without querying payout or rent tables", async () => {
  const requests = requestsWith(empty(), empty(), empty());

  await listAdminPayments({
    ...defaultFilters,
    status: "all",
    reference: bookingId,
  });
  await listAdminPayments({
    ...defaultFilters,
    status: "stale",
    reference: "ws_CO_12345",
  });
  await listAdminPayments({ ...defaultFilters, reference: "rda44bc2f9" });

  expect(requests[0].searchParams.get("or")).toBe(
    "(receipt_number.eq." +
      bookingId.toUpperCase() +
      ",checkout_request_id.eq." +
      bookingId +
      ",payment_id.eq." +
      bookingId +
      ",booking_id.eq." +
      bookingId +
      ")",
  );
  expect(requests[1].searchParams.get("or")).toBe(
    "(receipt_number.eq.WS_CO_12345,checkout_request_id.eq.ws_CO_12345)",
  );
  expect(requests[2].searchParams.get("or")).toBe(
    "(receipt_number.eq.RDA44BC2F9,checkout_request_id.eq.rda44bc2f9)",
  );
  expect(requests[0].searchParams.has("needs_review")).toBe(false);
  expect(requests[0].searchParams.get("select")).not.toContain("mpesa_phone");
});

it("orders reviewed results by review date and preserves exact counts after paging", async () => {
  const requests = requestsWith(
    Response.json(
      { code: "PGRST103", message: "Range not satisfiable" },
      { status: 416 },
    ),
    Response.json([], { headers: { "Content-Range": "*/8" } }),
  );

  expect(
    await listAdminPayments({ ...defaultFilters, status: "reviewed", page: 2 }),
  ).toEqual({ data: [], total: 8, error: null });
  expect(requests[0].searchParams.get("reviewed_at")).toBe("not.is.null");
  expect(requests[0].searchParams.get("order")).toBe(
    "reviewed_at.desc.nullslast,payment_id.desc",
  );
  expect(
    requests.map(({ searchParams }) => searchParams.get("offset")),
  ).toEqual(["20", "0"]);
});
