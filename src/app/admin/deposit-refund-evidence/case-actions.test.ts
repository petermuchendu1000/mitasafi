import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/identity/require-admin";
import { getDepositRefundDispatchAccounts } from "@/lib/payments/deposit-refund-dispatch-config";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  recordRefundCaseAction,
  releaseConfirmedRefundHold,
  requestRefundCaseRecheck,
} from "./case-actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/payments/deposit-refund-dispatch-config", () => ({
  getDepositRefundDispatchAccounts: jest.fn(),
}));

const actor = "3dbf31bb-8aec-4e60-8c64-5cdd8db58cc5";
const target = {
  authorizationId: "c9788bce-5c10-48f1-98da-cafda29cf48f",
  statementId: "5c53e653-679b-4bf9-8f79-3dcfba709f4e",
  lastActionId: "1986bc99-59ec-4be6-8ff3-1fcea1d308fb",
  requestId: "d1fd9c51-32c3-48f4-bb26-02ffe25cbbda",
  revision: "a".repeat(32),
};
const rpc = jest.fn();
const response = jest.fn();
const entry = "Provider received the case at reference 42.";

function form(decision = "close_provider_handoff", note = entry) {
  const value = new FormData();
  value.set("decision", decision);
  value.set("note", note);
  return value;
}

function mockRecheckBasis() {
  response.mockResolvedValueOnce({
    data: {
      case: {
        authorization_id: target.authorizationId,
        statement_id: target.statementId,
        reference: `DF-${target.authorizationId}`,
        amount: 3500,
        currency: "KES",
        state: "open",
        observed_at: "2026-12-08T08:00:00Z",
        revision: target.revision,
        evidence_count: 0,
        monitoring_review: false,
        dispatch_review_at: "2026-12-08T08:00:00Z",
        last_action_id: target.lastActionId,
      },
      count: 0,
      rows: [],
      dispatch_recheck_account: {
        merchant_id: target.statementId,
        provider_key_id: target.authorizationId,
      },
    },
    error: null,
  });
}

beforeAll(() => {
  if (!AbortSignal.timeout)
    Object.defineProperty(AbortSignal, "timeout", {
      configurable: true,
      value: () => new AbortController().signal,
    });
});

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: actor, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal: response });
  response.mockResolvedValue({
    data: { outcome: "recorded", id: target.requestId },
    error: null,
  });
  jest.mocked(getDepositRefundDispatchAccounts).mockReturnValue([
    {
      merchantId: target.statementId,
      keyId: target.authorizationId,
      channelId: target.lastActionId,
      apiKey: "synthetic",
    },
  ]);
});

test("uses the session actor and exact case decision basis, then refreshes both admin views", async () => {
  const value = form("close_provider_handoff", ` ${entry} `);
  value.set("actorId", target.authorizationId);
  value.set("statementId", target.authorizationId);
  expect(await recordRefundCaseAction(target, {}, value)).toEqual({
    success: "Case closed.",
  });
  expect(rpc).toHaveBeenCalledWith(
    "record_admin_lease_deposit_refund_case_action",
    {
      p_actor_id: actor,
      p_authorization_id: target.authorizationId,
      p_statement_id: target.statementId,
      p_expected_revision: target.revision,
      p_expected_action_id: target.lastActionId,
      p_request_id: target.requestId,
      p_action: "close_provider_handoff",
      p_note: entry,
    },
  );
  expect(revalidatePath).toHaveBeenCalledWith("/admin/deposit-refund-evidence");
  expect(revalidatePath).toHaveBeenCalledWith(
    `/admin/deposit-refund-evidence/cases/${target.authorizationId}`,
  );
});

test("acknowledges an exact replay without asserting the current case state", async () => {
  response.mockResolvedValueOnce({
    data: { outcome: "duplicate", id: target.requestId },
    error: null,
  });
  expect(await recordRefundCaseAction(target, {}, form("follow_up"))).toEqual({
    success: "This outcome was already recorded.",
  });
  response.mockResolvedValueOnce({
    data: { outcome: "duplicate", id: actor },
    error: null,
  });
  expect(await recordRefundCaseAction(target, {}, form("follow_up"))).toEqual({
    error: "Couldn’t confirm the case update. You can retry this submission.",
  });
});

test("requires admin access and rejects malformed, conflicting, or credential-bearing forms", async () => {
  const duplicate = form();
  duplicate.append("decision", "follow_up");
  await expect(
    recordRefundCaseAction(target, {}, duplicate),
  ).resolves.toHaveProperty("error");
  await expect(
    recordRefundCaseAction(
      target,
      {},
      form("follow_up", "Note with whsec_" + "example"),
    ),
  ).resolves.toHaveProperty("error");
  await expect(
    recordRefundCaseAction({ ...target, revision: "bad revision" }, {}, form()),
  ).resolves.toHaveProperty("error");
  jest
    .mocked(requireAdmin)
    .mockResolvedValueOnce({ userId: null, error: "Admin access required." });
  await expect(
    recordRefundCaseAction(target, {}, form()),
  ).resolves.toHaveProperty("error");
  expect(rpc).not.toHaveBeenCalled();
  response.mockResolvedValueOnce({
    data: { outcome: "conflict" },
    error: null,
  });
  expect(await recordRefundCaseAction(target, {}, form())).toEqual({
    error: "The case changed. Review the latest information before saving.",
    refresh: true,
  });
});

test("queues only the explicit read-only check, guarded by the session and case version", async () => {
  mockRecheckBasis();
  response.mockResolvedValue({ data: { outcome: "queued" }, error: null });
  expect(await requestRefundCaseRecheck(target, {})).toEqual({
    success: "PalPluss status check queued.",
    refresh: true,
  });
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenNthCalledWith(
    1,
    "get_admin_lease_deposit_refund_case",
    {
      p_actor_id: actor,
      p_authorization_id: target.authorizationId,
      p_offset: 0,
    },
  );
  expect(rpc).toHaveBeenNthCalledWith(
    2,
    "request_admin_lease_deposit_refund_recheck",
    {
      p_actor_id: actor,
      p_authorization_id: target.authorizationId,
      p_statement_id: target.statementId,
      p_expected_revision: target.revision,
      p_expected_action_id: target.lastActionId,
    },
  );
  expect(revalidatePath).toHaveBeenCalledTimes(1);
  expect(revalidatePath).toHaveBeenCalledWith(
    `/admin/deposit-refund-evidence/cases/${target.authorizationId}`,
  );
});

test("returns safe status on stale, unavailable, or malformed check requests", async () => {
  await expect(
    requestRefundCaseRecheck({ ...target, revision: "old" }, {}),
  ).resolves.toHaveProperty("error");
  jest
    .mocked(requireAdmin)
    .mockResolvedValueOnce({ userId: null, error: "denied" });
  await expect(requestRefundCaseRecheck(target, {})).resolves.toHaveProperty(
    "error",
  );
  expect(rpc).not.toHaveBeenCalled();
  mockRecheckBasis();
  jest.mocked(getDepositRefundDispatchAccounts).mockReturnValueOnce([
    {
      merchantId: target.statementId,
      keyId: target.lastActionId,
      channelId: target.authorizationId,
      apiKey: "synthetic",
    },
  ]);
  await expect(requestRefundCaseRecheck(target, {})).resolves.toEqual({
    error: "PalPluss checks are paused for this payout account.",
  });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenLastCalledWith(
    "get_admin_lease_deposit_refund_case",
    expect.any(Object),
  );

  mockRecheckBasis();
  response.mockResolvedValueOnce({
    data: { outcome: "conflict" },
    error: null,
  });
  await expect(requestRefundCaseRecheck(target, {})).resolves.toHaveProperty(
    "refresh",
    true,
  );
  mockRecheckBasis();
  response.mockResolvedValueOnce({
    data: { outcome: "unavailable" },
    error: null,
  });
  await expect(requestRefundCaseRecheck(target, {})).resolves.toHaveProperty(
    "refresh",
    true,
  );
  mockRecheckBasis();
  response.mockResolvedValueOnce({
    data: { outcome: "processing" },
    error: null,
  });
  await expect(requestRefundCaseRecheck(target, {})).resolves.toHaveProperty(
    "error",
  );
  expect(revalidatePath).not.toHaveBeenCalled();
});

test("requires the distinct closure action and refreshes both party views only on recorded proof", async () => {
  await expect(
    recordRefundCaseAction(target, {}, form("close_confirmed_non_send")),
  ).resolves.toHaveProperty("error");
  expect(rpc).not.toHaveBeenCalled();

  response.mockResolvedValueOnce({
    data: { outcome: "conflict" },
    error: null,
  });
  await expect(releaseConfirmedRefundHold(target, {})).resolves.toHaveProperty(
    "refresh",
    true,
  );
  expect(revalidatePath).not.toHaveBeenCalled();

  jest.mocked(getDepositRefundDispatchAccounts).mockReturnValue([]);
  await expect(releaseConfirmedRefundHold(target, {})).resolves.toEqual({
    success: "The payout request was closed. The deposit refund is still due.",
  });
  expect(rpc).toHaveBeenLastCalledWith(
    "record_admin_lease_deposit_refund_case_action",
    {
      p_actor_id: actor,
      p_authorization_id: target.authorizationId,
      p_statement_id: target.statementId,
      p_expected_revision: target.revision,
      p_expected_action_id: target.lastActionId,
      p_request_id: target.requestId,
      p_action: "close_confirmed_non_send",
      p_note: "PalPluss confirmed that it did not send this payout.",
    },
  );
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/landlord/rent/deposits/refunds",
  );
  expect(revalidatePath).toHaveBeenCalledWith(
    "/dashboard/rent/deposits/refunds",
  );
});
