/** @jest-environment node */

import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";
import { listAdminAuditEvents, readAdminAuditFilters } from "../admin-audit";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const adminId = "250fd5e5-bc26-4d28-9991-4f12c00e2044";
const payoutId = "c22ce0fe-d030-4dc3-953b-6da43451a742";
const disputeId = "757c2cdc-30ce-46d1-9c50-c7de248cc5fa";
const eventId = "8e09a108-c1f7-4fa0-834c-821c7dcc44e3";
const time = "2026-12-07T03:30:14.041857+00:00";
const initialFilters = readAdminAuditFilters({}).filters;
const payoutEvent = {
  id: eventId,
  occurred_at: time,
  family: "payouts",
  action: "provider_payout_review_record_paid",
  subject_type: "provider_payout",
  subject_id: payoutId,
  actor_role: "admin",
  actor_id: adminId,
  previous_status: "processing",
  new_status: "completed",
  amount: 8500,
  currency: "KES",
};

type RecordedRequest = { url: URL; method: string | undefined; body: object };

function stubPostgrest(response: Response) {
  const calls: RecordedRequest[] = [];
  jest.mocked(createAdminClient).mockReturnValue(
    createClient<Database>("https://example.test", "test-service-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (url, init) => {
          calls.push({
            url: new URL(String(url)),
            method: init?.method,
            body: JSON.parse(String(init?.body)),
          });
          return response;
        },
      },
    }),
  );
  return calls;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: adminId, error: null });
});

afterEach(() => jest.restoreAllMocks());

test("defaults to the most recent events with a single bounded RPC", async () => {
  const calls = stubPostgrest(Response.json([]));
  expect(await listAdminAuditEvents(initialFilters)).toEqual({
    data: [],
    next: null,
    error: null,
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].url.pathname).toBe("/rest/v1/rpc/list_admin_audit_events");
  expect(calls[0].method).toBe("POST");
  expect(calls[0].body).toEqual({
    p_admin_id: adminId,
    p_family: "all",
    p_limit: 26,
  });
});

test("denies a non-admin before instantiating the service database client", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Admin access required." });
  expect((await listAdminAuditEvents(initialFilters)).error).toBeTruthy();
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("validates exact IDs and passes inclusive calendar dates as EAT boundaries", async () => {
  const { filters, issues } = readAdminAuditFilters({
    family: "payouts",
    action: payoutEvent.action,
    reference: ` ${payoutId.toUpperCase()} `,
    actor: adminId,
    from: "2026-12-07",
    to: "2026-12-07",
  });
  expect(issues).toEqual({});
  const calls = stubPostgrest(Response.json([payoutEvent]));
  expect((await listAdminAuditEvents(filters)).error).toBeNull();
  expect(calls[0].body).toEqual({
    p_admin_id: adminId,
    p_family: "payouts",
    p_action: payoutEvent.action,
    p_reference_id: payoutId,
    p_actor_id: adminId,
    p_from: "2026-12-06T21:00:00.000Z",
    p_until: "2026-12-07T21:00:00.000Z",
    p_limit: 26,
  });
});

test("returns 25 events and carries the last visible microsecond timestamp, even on a tie", async () => {
  const fixture = Array.from({ length: 26 }, (_, index) => ({
    ...payoutEvent,
    id: `12345678-1234-1234-1234-${String(1000 - index).padStart(12, "0")}`,
  }));
  stubPostgrest(Response.json(fixture));
  const first = await listAdminAuditEvents(initialFilters);
  expect(first.data).toHaveLength(25);
  expect(first.next).toBe(`${time}~${fixture[24].id}`);
  const calls = stubPostgrest(Response.json([fixture[25]]));
  const older = await listAdminAuditEvents({
    ...initialFilters,
    before: first.next,
  });
  expect(calls[0].body).toMatchObject({
    p_before_at: time,
    p_before_id: fixture[24].id,
  });
  expect(older).toMatchObject({
    data: [{ id: fixture[25].id }],
    next: null,
    error: null,
  });
});

test("returns only the projected row even when upstream also sends unapproved fields", async () => {
  stubPostgrest(
    Response.json([
      {
        ...payoutEvent,
        ip_address: "192.0.2.1",
        user_agent: "fictional-client",
        details: {
          reason: "operator entered private note",
          email: "private@example.test",
        },
      },
    ]),
  );
  const result = await listAdminAuditEvents(initialFilters);
  expect(result.data).toEqual([
    {
      id: eventId,
      occurredAt: time,
      family: "payouts",
      action: payoutEvent.action,
      subjectType: "provider_payout",
      subjectId: payoutId,
      actorRole: "admin",
      actorId: adminId,
      previousStatus: "processing",
      newStatus: "completed",
      amount: 8500,
      currency: "KES",
    },
  ]);
});

test.each([
  {
    action: "booking_dispute_refund_approved",
    before: "pending",
    after: "approved",
  },
  {
    action: "booking_dispute_refund_processed",
    before: "approved",
    after: "processed",
  },
])(
  "filters and projects $action without private proof fields",
  async ({ action, before, after }) => {
    const { filters, issues } = readAdminAuditFilters({
      family: "disputes",
      action,
      reference: disputeId,
    });
    expect(issues).toEqual({});
    const calls = stubPostgrest(
      Response.json([
        {
          ...payoutEvent,
          family: "disputes",
          action,
          subject_type: "booking_dispute",
          subject_id: disputeId,
          previous_status: before,
          new_status: after,
          amount: 2400.25,
          details: { receipt: "PRIVATE-RECEIPT", note: "Private finance note" },
        },
      ]),
    );

    const result = await listAdminAuditEvents(filters);
    expect(calls[0].body).toMatchObject({
      p_family: "disputes",
      p_action: action,
      p_reference_id: disputeId,
    });
    expect(result).toEqual({
      data: [
        {
          id: eventId,
          occurredAt: time,
          family: "disputes",
          action,
          subjectType: "booking_dispute",
          subjectId: disputeId,
          actorRole: "admin",
          actorId: adminId,
          previousStatus: before,
          newStatus: after,
          amount: 2400.25,
          currency: "KES",
        },
      ],
      next: null,
      error: null,
    });
  },
);

test("reports invalid and repeated inputs without echoing them", () => {
  const { filters, issues } = readAdminAuditFilters({
    family: ["payouts", "accounts"],
    action: "constructor",
    reference: "personal@example.test",
    actor: "admin",
    from: "2026-02-29",
    to: "2026-13-01",
    before: `2026-02-31T04:00:00Z~${eventId}`,
  });
  expect(filters).toEqual(initialFilters);
  expect(Object.keys(issues).sort()).toEqual([
    "action",
    "actor",
    "before",
    "family",
    "from",
    "reference",
    "to",
  ]);
  expect(JSON.stringify(issues)).not.toContain("personal@example.test");
});

test("allows historical ranges and rejects reversed dates and actions outside the category", () => {
  expect(
    readAdminAuditFilters({ family: "catalog", action: payoutEvent.action })
      .issues.action,
  ).toBeTruthy();
  expect(
    readAdminAuditFilters({ from: "2026-12-07", to: "2026-12-06" }).issues.to,
  ).toBeTruthy();
  expect(
    readAdminAuditFilters({ from: "2024-01-01", to: "2024-12-31" }).issues.to,
  ).toBeUndefined();
  expect(
    readAdminAuditFilters({ from: "1900-01-01", to: "2025-01-01" }).issues.to,
  ).toBeUndefined();
});

test("invalid criteria sent directly to the service cannot broaden a search", async () => {
  const result = await listAdminAuditEvents({
    ...initialFilters,
    reference: "unexpected,filter",
  });
  expect(result).toEqual({
    data: [],
    next: null,
    error: "Couldn’t load audit events.",
  });
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("fails closed if the projection shape is unsafe or inconsistent", async () => {
  const log = jest.spyOn(console, "error").mockImplementation(() => {});
  stubPostgrest(
    Response.json([
      {
        ...payoutEvent,
        family: "accounts",
        actor_role: "private@example.test",
      },
    ]),
  );
  const result = await listAdminAuditEvents(initialFilters);
  expect(result.data).toEqual([]);
  expect(result.error).toBeTruthy();
  expect(JSON.stringify(log.mock.calls)).not.toContain("private@example.test");
});

test("logs stable error codes without including database error details", async () => {
  const log = jest.spyOn(console, "error").mockImplementation(() => {});
  stubPostgrest(
    Response.json(
      { code: "57014", message: "Private database context." },
      { status: 500 },
    ),
  );
  expect((await listAdminAuditEvents(initialFilters)).error).toBeTruthy();
  expect(log).toHaveBeenCalledWith("[Admin audit] Event query failed", "57014");
  expect(JSON.stringify(log.mock.calls)).not.toContain(
    "Private database context.",
  );
});
