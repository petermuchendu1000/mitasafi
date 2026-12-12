import { canRespondOnRepairVisitDate } from "@/lib/repairs/visit";
import { respondToRepairVisit } from "./repair-visit-actions";

const actorId = "994b2ed1-e5f4-41e6-a631-44de6e745f9f";
const input = {
  requestId: "1665c1ba-2b2e-4c7a-8e07-d4641b25b253",
  leaseId: "26086e64-2bbb-416a-b73f-3e4ef3fe6f0b",
  visitVersion: "420e76ab-3b6c-4a6e-a104-6f1c82621c99",
  response: "change_requested",
} as const;

const getUser = jest.fn();
const rpc = jest.fn();
const revalidate = jest.fn();

jest.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser } }),
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc }),
}));
jest.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidate(...args),
}));

beforeEach(() => {
  jest.resetAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: actorId } }, error: null });
  rpc.mockResolvedValue({ data: { status: "updated" }, error: null });
});

it("uses the signed-in actor, the exact lease and displayed visit, and refreshes affected views", async () => {
  const supplied = { ...input, actorId: "supplied-actor" };
  await expect(respondToRepairVisit(supplied)).resolves.toEqual({
    success: true,
    response: "change_requested",
  });
  expect(rpc).toHaveBeenCalledWith("respond_to_repair_visit", {
    p_actor_id: actorId,
    p_request_id: input.requestId,
    p_lease_id: input.leaseId,
    p_visit_version: input.visitVersion,
    p_response: "change_requested",
  });
  expect(revalidate.mock.calls).toEqual([
    ["/dashboard/rent"],
    [`/dashboard/landlord/maintenance/${input.requestId}`],
    ["/dashboard/team"],
    ["/dashboard/notifications"],
  ]);
});

it("acknowledges a retry of the same committed decision", async () => {
  rpc.mockResolvedValueOnce({ data: { status: "unchanged" }, error: null });
  await expect(
    respondToRepairVisit({ ...input, response: "confirmed" }),
  ).resolves.toEqual({
    success: true,
    response: "confirmed",
  });
  expect(revalidate).toHaveBeenCalledWith("/dashboard/rent");
});

it("drops invalid visit IDs before authentication and refuses signed-out submissions", async () => {
  await expect(
    respondToRepairVisit({ ...input, visitVersion: "invalid" }),
  ).resolves.toMatchObject({
    success: false,
    reason: "invalid",
  });
  expect(getUser).not.toHaveBeenCalled();
  getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  await expect(respondToRepairVisit(input)).resolves.toMatchObject({
    success: false,
    reason: "not_eligible",
  });
  expect(rpc).not.toHaveBeenCalled();
  expect(revalidate).not.toHaveBeenCalled();
});

it.each(["changed", "not_eligible", "unavailable"] as const)(
  "exposes the recoverable %s state without reporting a saved response",
  async (status) => {
    rpc.mockResolvedValueOnce({ data: { status }, error: null });
    await expect(respondToRepairVisit(input)).resolves.toMatchObject({
      success: false,
      reason: status,
    });
    expect(revalidate).not.toHaveBeenCalled();
  },
);

it("treats an unrecognized RPC result and infrastructure errors as retryable", async () => {
  rpc.mockResolvedValueOnce({ data: { status: "unexpected" }, error: null });
  rpc.mockRejectedValueOnce(new Error("private database detail"));
  for (const result of [
    await respondToRepairVisit(input),
    await respondToRepairVisit(input),
  ]) {
    expect(result).toEqual({
      success: false,
      reason: "unavailable",
      error: "We couldn’t save your response. Try again.",
    });
  }
});

it("includes the Nairobi visit day and excludes a visit outside a live repair or lease window", () => {
  const today = "2026-12-12";
  expect(canRespondOnRepairVisitDate(today, null, today, today)).toBe(true);
  expect(canRespondOnRepairVisitDate(today, "in_progress", null, today)).toBe(
    true,
  );
  expect(canRespondOnRepairVisitDate(today, "closed", null, today)).toBe(false);
  expect(canRespondOnRepairVisitDate("2026-12-11", "open", null, today)).toBe(
    false,
  );
  expect(
    canRespondOnRepairVisitDate("2026-12-13", "assigned", today, today),
  ).toBe(false);
  expect(canRespondOnRepairVisitDate("infinity", "open", null, today)).toBe(
    false,
  );
});
