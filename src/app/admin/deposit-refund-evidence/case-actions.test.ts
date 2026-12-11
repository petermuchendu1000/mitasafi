import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordRefundCaseAction } from "./case-actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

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
