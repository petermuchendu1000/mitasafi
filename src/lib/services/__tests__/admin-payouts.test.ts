/** @jest-environment node */

import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";
import {
  getAdminPayoutDetail,
  listAdminPayouts,
  parseAdminPayoutPage,
  parseAdminPayoutReference,
} from "../admin-payouts";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const createClientMock = jest.mocked(createAdminClient);
const requireRole = jest.mocked(requireAdmin);
const filters = { status: "open", page: 1, pageSize: 20 } as const;
const payoutId = "d763a5aa-c5af-4eee-9154-9a087d899892";
const providerId = "da06bbb4-e19b-4998-8ec9-e8156c8b1006";
const timestamp = "2026-12-07T10:00:00Z";
const payoutRow = {
  id: payoutId,
  provider_id: providerId,
  amount: 2400,
  currency: "KES",
  status: "pending",
  payout_method: "mpesa",
  reference: "PO-ABCDEF123456",
  requested_at: timestamp,
  review_required: false,
  provider: { business_name: "Juja Moving Co." },
};
const detailRow = {
  ...payoutRow,
  approved_at: null,
  processed_at: null,
  updated_at: timestamp,
  reviewed_at: null,
  mpesa_receipt_number: null,
  mpesa_conversation_id: null,
  mpesa_originator_id: null,
  mpesa_phone: "+254 (712) 345-678",
  approver: null,
  provider_identity: { profile: { erased_at: null } },
};
const debit = {
  provider_id: providerId,
  entry_type: "debit_payout",
  amount: -2400,
  balance_after: 500,
  created_at: timestamp,
};

type Request = { url: URL; method: string | undefined };

function mockPostgrest(respond: (request: Request) => Response) {
  const requests: Request[] = [];
  createClientMock.mockReturnValue(
    createClient<Database>("https://example.test", "fake-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (url, init) => {
          const request = { url: new URL(String(url)), method: init?.method };
          requests.push(request);
          return respond(request);
        },
      },
    }),
  );
  return requests;
}

function mockDetail(
  payout: object,
  ledger = Response.json([debit]),
  history = Response.json([]),
  dispatch = Response.json({ state: null, reference: null, last_four: null, updated_at: timestamp,
    can_queue: false, can_cancel: false, can_recheck: false }),
) {
  return mockPostgrest(({ url }) => {
    switch (url.pathname) {
      case "/rest/v1/provider_payouts":
        return Response.json([payout]);
      case "/rest/v1/provider_wallet_ledger":
        return ledger;
      case "/rest/v1/audit_log":
        return history;
      case "/rest/v1/rpc/get_provider_payout_dispatch":
        return dispatch;
      default:
        throw new Error("Unexpected request");
    }
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  requireRole.mockResolvedValue({ userId: "admin", error: null });
});

it("requires an active admin before opening either payout resource", async () => {
  requireRole.mockResolvedValue({
    userId: null,
    error: "Admin access required.",
  });
  expect((await listAdminPayouts(filters)).error).toBeTruthy();
  expect(await getAdminPayoutDetail(payoutId)).toEqual({ kind: "error" });
  expect(createClientMock).not.toHaveBeenCalled();
});

it("rejects unsafe references and invalid pages", async () => {
  expect(parseAdminPayoutReference(" PO-ABCDEF123456 ")).toBe(
    "PO-ABCDEF123456",
  );
  expect(
    parseAdminPayoutReference("some),status.eq.completed"),
  ).toBeUndefined();
  expect(parseAdminPayoutReference("254-712-345678")).toBeUndefined();
  expect(
    (
      await listAdminPayouts({
        ...filters,
        reference: "some),status.eq.completed",
      })
    ).error,
  ).toBeTruthy();
  expect(await getAdminPayoutDetail("not-a-payout-uuid")).toEqual({
    kind: "missing",
  });
  expect(parseAdminPayoutPage("9007199254740991")).toBe(1);
  expect(parseAdminPayoutPage("02")).toBe(2);
  expect(createClientMock).not.toHaveBeenCalled();
});

it.each([
  ["open", "status", "in.(pending,processing)", "asc"],
  ["pending", "status", "eq.pending", "asc"],
  ["processing", "status", "eq.processing", "asc"],
  ["review", "review_required", "eq.true", "asc"],
  ["completed", "status", "eq.completed", "desc"],
  ["closed", "status", "in.(failed,cancelled)", "desc"],
] as const)(
  "filters %s using payout records",
  async (status, column, condition, direction) => {
    const requests = mockPostgrest(() =>
      Response.json([], { headers: { "Content-Range": "*/0" } }),
    );
    expect(await listAdminPayouts({ ...filters, status })).toEqual({
      data: [],
      total: 0,
      error: null,
    });
    const [request] = requests;

    expect(request.url.pathname).toBe("/rest/v1/provider_payouts");
    expect(request.url.searchParams.get(column)).toBe(condition);
    expect(request.url.searchParams.get("order")).toBe(
      `requested_at.${direction},id.${direction}`,
    );
    expect(request.url.searchParams.get("select")).not.toMatch(
      /phone|bank|failure_reason/,
    );
  },
);

it("supports canonical exact references and UUIDs while keeping legacy destinations out of queue items", async () => {
  const requests = mockPostgrest(() =>
    Response.json([{ ...payoutRow, reference: "0712345678" }], {
      headers: { "Content-Range": "0-0/1" },
    }),
  );
  const result = await listAdminPayouts({
    ...filters,
    status: "all",
    reference: providerId.toUpperCase(),
  });
  await listAdminPayouts({ ...filters, reference: "po-abcdef123456" });
  await listAdminPayouts({ ...filters, reference: `PW-${payoutId}` });

  expect(result).toMatchObject({
    data: [{ id: payoutId, providerId, amount: 2400, reference: null }],
    total: 1,
    error: null,
  });
  expect(requests[0].url.searchParams.has("status")).toBe(false);
  expect(requests[0].url.searchParams.get("or")).toContain(
    `id.eq.${providerId},provider_id.eq.${providerId}`,
  );
  expect(requests[1].url.searchParams.get("or")).toContain(
    "reference.eq.PO-ABCDEF123456",
  );
  expect(requests[1].url.searchParams.get("or")).toContain(
    "mpesa_conversation_id.eq.po-abcdef123456",
  );
  expect(requests[1].url.searchParams.get("or")).not.toContain("mpesa_phone");
  expect(requests[2].url.searchParams.get("or")).toContain(`id.eq.${payoutId}`);
});

it("preserves a filtered total when a later page has emptied", async () => {
  const requests = mockPostgrest(({ method }) =>
    method === "HEAD"
      ? new Response(null, { headers: { "Content-Range": "*/8" } })
      : Response.json(
          { code: "PGRST103", message: "Range not satisfiable" },
          { status: 416 },
        ),
  );

  expect(
    await listAdminPayouts({ ...filters, status: "review", page: 2 }),
  ).toEqual({ data: [], total: 8, error: null });
  expect(requests[0].url.searchParams.get("offset")).toBe("20");
  expect(requests[1].method).toBe("HEAD");
  expect(requests[1].url.searchParams.get("review_required")).toBe("eq.true");
});

it("returns only the destination suffix, typed wallet evidence and operator history", async () => {
  const requests = mockDetail(
    detailRow,
    Response.json([debit]),
    Response.json([
      {
        id: "audit-1",
        action: "provider_payout_review_record_no_transfer",
        created_at: timestamp,
        reason: "Statement shows the transfer was never sent.",
        evidence_reference: "CASE-42",
        operator: { full_name: "Admin Person" },
      },
    ]),
  );
  const result = await getAdminPayoutDetail(payoutId);

  expect(result).toMatchObject({
    kind: "found",
    payout: {
      destinationLastFour: "5678",
      hasRecordedReceipt: false,
      hasTransferReference: false,
      providerErased: false,
    },
    ledger: {
      debit: { amount: -2400, balanceAfter: 500, matches: true },
      reversal: null,
    },
    history: [
      {
        id: "audit-1",
        operatorName: "Admin Person",
        evidenceReference: "CASE-42",
      },
    ],
    issues: [],
  });
  expect(JSON.stringify(result)).not.toMatch(/254|712|mpesa_phone/);
  const ledgerQuery = requests.find(
    ({ url }) => url.pathname === "/rest/v1/provider_wallet_ledger",
  )?.url.searchParams;
  const historyQuery = requests.find(
    ({ url }) => url.pathname === "/rest/v1/audit_log",
  )?.url.searchParams;
  expect(ledgerQuery?.get("payout_id")).toBe(`eq.${payoutId}`);
  expect(historyQuery?.get("entity_type")).toBe("eq.provider_payout");
  expect(historyQuery?.get("entity_id")).toBe(`eq.${payoutId}`);
  expect(historyQuery?.get("select")).not.toContain("wallet_balance");
  expect(historyQuery?.get("select")).toContain(
    "evidence_reference:details->>evidence_reference",
  );
});

it("flags a legacy completed payout when its references or wallet evidence are unreliable", async () => {
  mockDetail(
    {
      ...detailRow,
      status: "completed",
      mpesa_receipt_number: "0712345678",
      mpesa_conversation_id: "2547-123456-78",
      provider_identity: { profile: { erased_at: timestamp } },
    },
    Response.json([{ ...debit, provider_id: payoutId }]),
  );
  const result = await getAdminPayoutDetail(payoutId);

  expect(result).toMatchObject({
    kind: "found",
    payout: {
      receipt: null,
      conversationId: null,
      hasRecordedReceipt: true,
      hasTransferReference: true,
      providerErased: true,
    },
    ledger: { debit: { matches: false } },
    issues: expect.arrayContaining([
      "The wallet debit differs from this request.",
      "There’s no verifiable M-Pesa receipt on this completed record.",
    ]),
  });
  expect(JSON.stringify(result)).not.toContain("712345678");
});

it("distinguishes no wallet entry, unreversed funds, and an unavailable wallet read", async () => {
  const record = { ...detailRow, status: "failed" };
  mockDetail(record, Response.json([]));
  expect(await getAdminPayoutDetail(payoutId)).toMatchObject({
    kind: "found",
    ledger: { debit: null, reversal: null },
    issues: ["No wallet debit was recorded for this request."],
  });

  mockDetail(record);
  expect(await getAdminPayoutDetail(payoutId)).toMatchObject({
    kind: "found",
    issues: ["The original wallet debit has no recorded restoration."],
  });

  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    mockDetail(record, Response.json({ code: "unavailable" }, { status: 503 }));
    expect(await getAdminPayoutDetail(payoutId)).toMatchObject({
      kind: "found",
      ledger: null,
      issues: [],
    });
  } finally {
    error.mockRestore();
  }
});

it("reports gateway approval without legacy-transfer warnings or unsafe gateway fields", async () => {
  const reference = `PW-${payoutId}`;
  const approvalId = "5e463d2d-bfb6-4d28-a44c-cf1a202ef345";
  mockDetail({ ...detailRow, status: "processing" }, Response.json([debit]), Response.json([]), Response.json({
    state: "pending_approval", reference, last_four: "5678", updated_at: timestamp,
    can_queue: false, can_cancel: false, can_recheck: false, approval_id: approvalId,
    redirect_url: "https://example.test/access", wallet_phone: "254712345678",
  }));
  const result = await getAdminPayoutDetail(payoutId);
  expect(result).toMatchObject({ kind: "found", dispatch: { state: "pending_approval", reference, approval_id: approvalId }, issues: [] });
  expect(JSON.stringify(result)).not.toMatch(/wallet_phone|redirect_url|254712345678|example\.test/);
});
