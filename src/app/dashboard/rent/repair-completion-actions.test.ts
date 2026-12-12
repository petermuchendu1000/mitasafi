import { revalidatePath } from "next/cache";
import { canRespondToRepairCompletionDate } from "@/lib/repairs/completion";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { respondToRepairCompletion } from "./repair-completion-actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const actorId = "f541cad2-83d6-4e79-ba27-c3cd06e915e4";
const input = {
  requestId: "b4182fae-7824-4382-816b-7d1f09755304",
  leaseId: "30a68845-cd59-40f5-a646-27073d96c4d8",
  completionVersion: "25e7825e-5c14-4ae6-97ca-82e23ab7c868",
  response: "needs_attention",
} as const;
const auth = jest.fn();
const rpc = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  auth.mockResolvedValue({ data: { user: { id: actorId } }, error: null });
  rpc.mockResolvedValue({ data: { status: "updated" }, error: null });
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser: auth },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  jest.mocked(createAdminClient).mockReturnValue({
    rpc,
  } as unknown as ReturnType<typeof createAdminClient>);
});

it("binds the response to the signed-in account, exact lease and displayed completion", async () => {
  const supplied = { ...input, actorId: "supplied-account" };
  await expect(respondToRepairCompletion(supplied)).resolves.toEqual({
    success: true,
    response: "needs_attention",
  });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("respond_to_repair_completion", {
    p_actor_id: actorId,
    p_request_id: input.requestId,
    p_lease_id: input.leaseId,
    p_completion_version: input.completionVersion,
    p_response: "needs_attention",
  });
  expect(jest.mocked(revalidatePath).mock.calls.map(([path]) => path)).toEqual([
    "/dashboard/rent",
    "/dashboard/landlord/maintenance",
    `/dashboard/landlord/maintenance/${input.requestId}`,
    "/dashboard/landlord",
    "/dashboard/team",
    "/dashboard/notifications",
  ]);
});

it("allows the already-saved result to recover after cache refresh fails", async () => {
  jest.mocked(revalidatePath).mockImplementationOnce(() => {
    throw new Error("refresh failure");
  });
  rpc.mockResolvedValueOnce({ data: { status: "updated" }, error: null });
  rpc.mockResolvedValueOnce({ data: { status: "unchanged" }, error: null });
  const fixed = { ...input, response: "fixed" } as const;
  await expect(respondToRepairCompletion(fixed)).resolves.toMatchObject({
    success: false,
    reason: "unavailable",
  });
  await expect(respondToRepairCompletion(fixed)).resolves.toEqual({
    success: true,
    response: "fixed",
  });
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
});

it("rejects an invalid version and does not use the privileged client when signed out", async () => {
  await expect(
    respondToRepairCompletion({ ...input, completionVersion: "bad" }),
  ).resolves.toMatchObject({
    success: false,
    reason: "invalid",
  });
  expect(createClient).not.toHaveBeenCalled();
  auth.mockResolvedValueOnce({ data: { user: null }, error: null });
  await expect(respondToRepairCompletion(input)).resolves.toMatchObject({
    success: false,
    reason: "not_eligible",
  });
  expect(createAdminClient).not.toHaveBeenCalled();
});

it.each(["changed", "not_eligible", "unavailable"] as const)(
  "retains the database's %s result and leaves the UI unconfirmed",
  async (status) => {
    rpc.mockResolvedValueOnce({ data: { status }, error: null });
    await expect(respondToRepairCompletion(input)).resolves.toMatchObject({
      success: false,
      reason: status,
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  },
);

it("keeps malformed return data and database errors retryable", async () => {
  rpc.mockResolvedValueOnce({
    data: { status: "invalid-response" },
    error: null,
  });
  rpc.mockRejectedValueOnce(new Error("internal diagnostic"));
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(respondToRepairCompletion(input)).resolves.toEqual({
      success: false,
      reason: "unavailable",
      error: "We couldn’t save your response. Try again.",
    });
  }
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("evaluates a recorded completion against the selected lease in Nairobi", () => {
  const day = "2026-12-12";
  const startOfDay = "2026-12-11T21:00:00Z";
  expect(
    canRespondToRepairCompletionDate("completed", startOfDay, day, day, day),
  ).toBe(true);
  expect(
    canRespondToRepairCompletionDate("closed", startOfDay, day, null, day),
  ).toBe(true);
  expect(
    canRespondToRepairCompletionDate(
      "completed",
      "2026-12-11T20:59:59Z",
      day,
      null,
      day,
    ),
  ).toBe(false);
  expect(
    canRespondToRepairCompletionDate(
      "closed",
      "2026-12-12T21:00:00Z",
      day,
      null,
      day,
    ),
  ).toBe(false);
  expect(
    canRespondToRepairCompletionDate(
      "acknowledged",
      startOfDay,
      day,
      null,
      day,
    ),
  ).toBe(false);
  expect(
    canRespondToRepairCompletionDate("completed", "infinity", day, null, day),
  ).toBe(false);
});
