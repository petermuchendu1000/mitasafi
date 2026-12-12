import { updateLandlordRepair } from "./actions";

const ownerId = "343e22df-fa20-48c1-948d-7e94951d5b17";
const requestId = "3d6a1688-c752-4ebe-8900-652b0ddf0286";
const unitId = "4e42e27f-fcd2-4d19-b9d2-2ed44cb2180b";
const buildingId = "29bd2404-5e20-4934-a555-e1627609aeb9";
const updatedAt = "2026-12-12T10:34:56.123456+03:00";
const update = {
  requestId,
  displayedStatus: "open",
  displayedUpdatedAt: updatedAt,
  operation: "acknowledge",
} as const;

const user = jest.fn();
const roles = jest.fn();
const rpc = jest.fn();
const refresh = jest.fn();

jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: () => user(),
  getCachedRoles: () => roles(),
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc }),
}));
jest.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => refresh(...args),
}));

beforeEach(() => {
  jest.resetAllMocks();
  user.mockResolvedValue({ user: { id: ownerId }, error: null });
  roles.mockResolvedValue({
    roles: [{ role: "landlord", isVerified: false }],
    error: null,
  });
  rpc.mockResolvedValue({
    data: { status: "updated", unit_id: unitId, building_id: buildingId },
    error: null,
  });
});

it("uses the session actor and passes the exact displayed database revision", async () => {
  const input = { ...update, actorId: "untrusted" };
  await expect(updateLandlordRepair(input)).resolves.toEqual({
    ok: true,
    changed: true,
  });
  expect(rpc).toHaveBeenCalledWith("update_landlord_repair", {
    p_actor_id: ownerId,
    p_request_id: requestId,
    p_displayed_status: "open",
    p_displayed_updated_at: updatedAt,
    p_action: "acknowledge",
    p_scheduled_date: null,
    p_scheduled_time_slot: null,
  });
  expect(refresh).toHaveBeenCalledWith(
    `/dashboard/landlord/maintenance/${requestId}`,
  );
  expect(refresh).toHaveBeenCalledWith(
    `/dashboard/landlord/buildings/${buildingId}/units/${unitId}`,
  );
  expect(refresh).toHaveBeenCalledWith("/dashboard/team");
  expect(refresh).toHaveBeenCalledWith("/dashboard/rent");
  expect(refresh).toHaveBeenCalledWith("/dashboard/notifications");
});

it("forwards a legacy null status and visit details without timezone conversion", async () => {
  await expect(
    updateLandlordRepair({
      ...update,
      displayedStatus: null,
      displayedUpdatedAt: null,
      operation: "schedule",
      scheduledDate: "2099-08-03",
      scheduledTimeSlot: "afternoon",
    }),
  ).resolves.toEqual({ ok: true, changed: true });
  expect(rpc).toHaveBeenCalledWith(
    "update_landlord_repair",
    expect.objectContaining({
      p_displayed_updated_at: null,
      p_displayed_status: null,
      p_scheduled_date: "2099-08-03",
      p_scheduled_time_slot: "afternoon",
    }),
  );
});

it("rejects invalid transitions, stale date inputs, and unscoped identities before using the RPC", async () => {
  await expect(
    updateLandlordRepair({ ...update, displayedStatus: "closed" }),
  ).resolves.toMatchObject({ ok: false });
  await expect(
    updateLandlordRepair({ ...update, scheduledDate: "2099-08-03" }),
  ).resolves.toMatchObject({ ok: false });
  await expect(
    updateLandlordRepair({
      ...update,
      operation: "schedule",
      scheduledDate: "2000-01-01",
    }),
  ).resolves.toMatchObject({
    ok: false,
    error: expect.stringMatching(/today or later/i),
  });
  roles.mockResolvedValueOnce({
    roles: [{ role: "tenant", isVerified: false }],
    error: null,
  });
  await expect(updateLandlordRepair(update)).resolves.toMatchObject({
    ok: false,
  });
  user.mockResolvedValueOnce({ user: null, error: "private" });
  await expect(updateLandlordRepair(update)).resolves.toMatchObject({
    ok: false,
    error: expect.stringMatching(/sign in/i),
  });
  expect(rpc).not.toHaveBeenCalled();
});

it("reports an unchanged schedule without invalidating the workspace", async () => {
  rpc.mockResolvedValue({ data: { status: "unchanged" }, error: null });
  await expect(
    updateLandlordRepair({ ...update, operation: "clear_schedule" }),
  ).resolves.toEqual({ ok: true, changed: false });
  expect(refresh).not.toHaveBeenCalled();
});

it("asks for a refresh after a stale result or unexpected RPC response", async () => {
  rpc.mockResolvedValueOnce({ data: { status: "changed" }, error: null });
  rpc.mockResolvedValueOnce({
    data: { status: "updated", unit_id: "/wrong" },
    error: null,
  });
  await expect(updateLandlordRepair(update)).resolves.toMatchObject({
    ok: false,
    reload: true,
  });
  await expect(updateLandlordRepair(update)).resolves.toMatchObject({
    ok: false,
    reload: true,
  });
  expect(refresh).not.toHaveBeenCalled();
});
