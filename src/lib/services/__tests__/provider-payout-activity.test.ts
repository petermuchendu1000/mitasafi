/** @jest-environment node */

import { createClient } from "@supabase/supabase-js";
import { getCachedProviderId, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";
import { getProviderTransactions } from "../payments";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/cache/queries", () => ({ getCachedProviderId: jest.fn(), getCachedUser: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/payments/mpesa", () => ({ queryStkPushStatus: jest.fn() }));
jest.mock("@/lib/services/palpluss-booking-collections", () => ({}));

const providerId = "2465661c-ece1-4522-b832-9acdb4253c4a";
const userId = "31613737-ef51-49cc-b153-43da32a87e37";
const payoutId = "d763a5aa-c5af-4eee-9154-9a087d899892";
const payout = {
  id: payoutId, amount: 2400, status: "processing", mpesa_receipt_number: null,
  reference: "PO-ABCDEF123456", created_at: "2026-12-11T10:00:00Z", payout_method: "mpesa",
  mpesa_phone: "254712345678", wallet_returns: [],
};

function fixture(payoutRows: object[], readDispatch: Response) {
  const requests: Array<{ url: URL; body: BodyInit | null | undefined }> = [];
  jest.mocked(createAdminClient).mockReturnValue(createClient<Database>("https://example.test", "fake-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, init) => {
      const request = { url: new URL(String(url)), body: init?.body };
      requests.push(request);
      switch (request.url.pathname) {
        case "/rest/v1/provider_payouts": return Response.json(payoutRows);
        case "/rest/v1/rpc/get_provider_payout_dispatches": return readDispatch;
        default: throw new Error("Unexpected request");
      }
    } },
  }));
  return requests;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getCachedProviderId).mockResolvedValue({ providerId, error: null });
  jest.mocked(getCachedUser).mockResolvedValue({ user: { id: userId }, error: null } as Awaited<ReturnType<typeof getCachedUser>>);
});

test("scopes payout activity to the authenticated provider and only returns safe gateway status", async () => {
  const requests = fixture([payout], Response.json([{
    payout_id: payoutId, state: "pending_approval", last_four: "5678",
    approval_id: "never-expose-this", reference: "gateway-reference", phone: "254712345678",
  }]));
  const result = await getProviderTransactions({ type: "payout" });
  expect(result).toMatchObject({
    transactions: [{ id: payoutId, status: "processing", dispatchState: "pending_approval",
      destinationLastFour: "5678", reference: "PO-ABCDEF123456", receipt: null }], error: null,
  });
  expect(requests[0].url.searchParams.get("provider_id")).toBe(`eq.${providerId}`);
  expect(JSON.parse(String(requests[1].body))).toEqual({ p_payout_ids: [payoutId], p_actor_id: userId });
  expect(JSON.stringify(result)).not.toMatch(/never-expose|gateway-reference|254712345678/);
});

test("keeps verified legacy wallet evidence visible if gateway activity cannot be read", async () => {
  const read = Response.json({ code: "unavailable" }, { status: 503 });
  fixture([{ ...payout, status: "failed", wallet_returns: [{ amount: payout.amount }] }], read);
  const log = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    const result = await getProviderTransactions({ type: "payout" });
    expect(result).toMatchObject({ transactions: [{ walletReturned: true, reference: payout.reference }], error: null });
    expect(result.transactions[0]).not.toHaveProperty("dispatchState");
  } finally {
    log.mockRestore();
  }
});
