import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { updateTeamRepairStatus } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const actorId = "550d052a-b33c-4c08-98de-7118c787b2c0";
const assignmentId = "f128be2d-690e-43fb-bd4e-6a2c22b7f443";
const repairId = "5d095bb8-b83e-4cc0-96a0-b891f2fd7b04";
const buildingId = "33a56e88-1c9d-47b7-84ff-c8efc43d91e4";
const revision = "2026-12-10T09:15:00.123456+00:00";

const getUser = jest.fn();
const rpc = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: actorId } }, error: null });
  rpc.mockResolvedValue({
    data: { status: "updated", building_id: buildingId, renter_notified: true },
    error: null,
  });
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  jest.mocked(createAdminClient).mockReturnValue({
    rpc,
  } as unknown as ReturnType<typeof createAdminClient>);
});

it("submits one atomic update with the session actor, selected assignment, and exact revision", async () => {
  await expect(
    updateTeamRepairStatus(
      assignmentId,
      repairId,
      "open",
      revision,
      "in_progress",
    ),
  ).resolves.toEqual({ ok: true, status: "in_progress", renterNotified: true });

  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("update_staff_repair_progress", {
    p_actor_id: actorId,
    p_assignment_id: assignmentId,
    p_request_id: repairId,
    p_displayed_status: "open",
    p_displayed_updated_at: revision,
    p_next_status: "in_progress",
  });
  expect(jest.mocked(revalidatePath).mock.calls.map(([path]) => path)).toEqual([
    "/dashboard/team",
    "/dashboard/landlord/maintenance",
    `/dashboard/landlord/maintenance/${repairId}`,
    "/dashboard/landlord",
    "/dashboard/rent",
    "/dashboard/notifications",
    `/dashboard/landlord/buildings/${buildingId}`,
  ]);
});

it("preserves a legacy nullable snapshot and shows no renter delivery for an unlinked repair", async () => {
  rpc.mockResolvedValueOnce({
    data: { status: "updated", building_id: null, renter_notified: false },
    error: null,
  });
  await expect(
    updateTeamRepairStatus(assignmentId, repairId, null, null, "completed"),
  ).resolves.toEqual({ ok: true, status: "completed", renterNotified: false });
  expect(rpc).toHaveBeenCalledWith(
    "update_staff_repair_progress",
    expect.objectContaining({
      p_displayed_status: null,
      p_displayed_updated_at: null,
      p_next_status: "completed",
    }),
  );
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/rent");
  expect(revalidatePath).not.toHaveBeenCalledWith("/dashboard/notifications");
});

it("rejects invalid input and closed repairs before creating a client", async () => {
  await expect(
    updateTeamRepairStatus(
      assignmentId,
      repairId,
      "closed",
      revision,
      "completed",
    ),
  ).resolves.toMatchObject({ ok: false, reload: true });
  await expect(
    updateTeamRepairStatus("invalid", repairId, "open", revision, "completed"),
  ).resolves.toMatchObject({ ok: false, reload: true });
  expect(createClient).not.toHaveBeenCalled();
  expect(createAdminClient).not.toHaveBeenCalled();
});

it("does not create an admin client for a signed-out or unverified session", async () => {
  getUser
    .mockResolvedValueOnce({ data: { user: null }, error: null })
    .mockResolvedValueOnce({
      data: { user: { id: actorId } },
      error: new Error("auth failed"),
    });
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(
      updateTeamRepairStatus(
        assignmentId,
        repairId,
        "open",
        revision,
        "completed",
      ),
    ).resolves.toMatchObject({
      ok: false,
      reload: true,
      error: expect.stringMatching(/Sign in again/),
    });
  }
  expect(createAdminClient).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

it.each([
  { data: { status: "changed" }, error: null },
  { data: { status: "unavailable" }, error: null },
  { data: { status: "updated", building_id: buildingId }, error: null },
  {
    data: { status: "updated", renter_notified: true, building_id: "bad" },
    error: null,
  },
  { data: null, error: { code: "42501" } },
])(
  "does not claim delivery or refresh when the database cannot confirm a valid update",
  async (result) => {
    rpc.mockResolvedValueOnce(result);
    await expect(
      updateTeamRepairStatus(
        assignmentId,
        repairId,
        "open",
        revision,
        "completed",
      ),
    ).resolves.toMatchObject({ ok: false, reload: true });
    expect(revalidatePath).not.toHaveBeenCalled();
  },
);
