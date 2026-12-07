/** @jest-environment node */

import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { updateRentIssue } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("next/navigation", () => ({ redirect: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const actor = "d3d398ce-6d29-49d2-b3f3-8faaeb9e278e";
const attempt = "6c41e495-9652-4d2a-bfe2-47e0a6624a43";
const time = "2026-12-08T09:00:00+00:00";
const issue = {
  attempt_id: attempt,
  amount: 1250.5,
  currency: "KES",
  paid_on: "2026-12-08",
  can_request: true,
  can_manage: false,
  attempt_started_at: time,
  request: {
    id: "cfeb3ddb-fc54-4d24-9120-574eb92374e0",
    reason: "duplicate",
    status: "requested",
    requested_at: time,
    history: [],
  },
};

const rpc = jest.fn();
const getUser = jest.fn();

function fields(values: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.set(key, value);
  return form;
}

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  jest
    .mocked(createClient)
    .mockResolvedValue({ auth: { getUser } } as unknown as Awaited<
      ReturnType<typeof createClient>
    >);
  jest.mocked(redirect).mockImplementation(() => {
    throw new Error("redirect");
  });
  getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  rpc.mockResolvedValue({ data: issue, error: null });
});

test("uses the signed-in payer and ignores any form actor, refund amount or number", async () => {
  await expect(
    updateRentIssue(
      attempt,
      {},
      fields({
        intent: "report",
        reason: "duplicate",
        actor: "somebody-else",
        amount: "90000",
        phone: "0700000001",
      }),
    ),
  ).rejects.toThrow("redirect");
  expect(rpc).toHaveBeenCalledWith("request_tenant_rent_reversal", {
    p_actor_id: actor,
    p_attempt_id: attempt,
    p_reason: "duplicate",
  });
  expect(redirect).toHaveBeenCalledWith(`/dashboard/rent/issues/${attempt}`);
});

test("rejects unauthenticated reports and malformed reason or reference before calling the service", async () => {
  expect(
    await updateRentIssue(
      attempt,
      {},
      fields({ intent: "report", reason: "free text" }),
    ),
  ).toHaveProperty("error");
  expect(
    await updateRentIssue(
      attempt,
      {},
      fields({
        intent: "submitted",
        reference: "https://inbox.invalid/private",
      }),
    ),
  ).toHaveProperty("error");
  getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  expect(
    await updateRentIssue(
      attempt,
      {},
      fields({ intent: "report", reason: "duplicate" }),
    ),
  ).toEqual({ error: "Sign in to update this case." });
  expect(rpc).not.toHaveBeenCalled();
});

test("records an owner status only when the scoped transition is accepted", async () => {
  const form = fields({ intent: "submitted", reference: "PP-ABC123" });
  rpc.mockResolvedValueOnce({ data: null, error: null });
  expect(await updateRentIssue(attempt, {}, form)).toHaveProperty("error");
  expect(redirect).not.toHaveBeenCalled();

  rpc.mockResolvedValueOnce({
    data: {
      ...issue,
      can_manage: true,
      request: {
        ...issue.request,
        status: "submitted",
        case_reference: "PP-ABC123",
      },
    },
    error: null,
  });
  await expect(updateRentIssue(attempt, {}, form)).rejects.toThrow("redirect");
  expect(rpc).toHaveBeenLastCalledWith("update_tenant_rent_reversal", {
    p_actor_id: actor,
    p_attempt_id: attempt,
    p_action: "submitted",
    p_case_reference: "PP-ABC123",
  });
});
