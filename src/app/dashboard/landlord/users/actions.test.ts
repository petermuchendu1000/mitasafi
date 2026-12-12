import { revalidatePath } from "next/cache";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  manageStaffInvite,
  removeStaffMember,
  saveStaffMember,
  setStaffStatus,
  type StaffInput,
} from "../settings/actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/cache/queries", () => ({
  getCachedRoles: jest.fn(),
  getCachedUser: jest.fn(),
}));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const owner = "00000000-0000-4000-8000-000000000001";
const staffId = "00000000-0000-4000-8000-000000000002";
const currentInviteExpiry = "2027-01-01T04:00:00.123456+00:00";
const input: StaffInput = {
  firstName: "Asha",
  lastName: "Mwangi",
  phone: "0700000001",
  email: "asha@example.test",
  staffRole: "custom",
  buildingIds: [],
  allProperties: true,
  levels: {
    access_property: "all",
    access_expense: "all",
    access_invoice: "all",
  },
  categoryMode: "specific",
  maintenanceCategories: ["plumbing"],
};

function database(enableStaffAccess: boolean, row: unknown) {
  const setup = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({
      data: { enable_staff_access: enableStaffAccess },
      error: null,
    }),
  };
  const writes = {
    insert: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    delete: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: row, error: null }),
  };
  const from = jest.fn((table: string) =>
    table === "landlord_settings" ? setup : writes,
  );
  jest
    .mocked(createClient)
    .mockResolvedValue({ from } as unknown as Awaited<
      ReturnType<typeof createClient>
    >);
  return { from, setup, writes };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getCachedUser).mockResolvedValue({
    user: {
      id: owner,
      app_metadata: {},
      user_metadata: {},
      aud: "authenticated",
      created_at: "2026-12-01",
    },
    error: null,
  });
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: false }],
    error: null,
  });
});

it("requires an active landlord before changing a team record", async () => {
  jest.mocked(getCachedRoles).mockResolvedValue({ roles: [], error: null });
  const { from } = database(true, null);
  expect(await saveStaffMember(staffId, input)).toMatchObject({
    success: false,
    error: expect.stringContaining("active landlord"),
  });
  expect(from).not.toHaveBeenCalled();
});

it("requires valid inputs and an authenticated active landlord before issuing or cancelling codes", async () => {
  expect(await manageStaffInvite("invalid-id", "issue", null)).toMatchObject({ status: "error" });
  expect(await manageStaffInvite(staffId, "bogus" as "issue", null)).toMatchObject({ status: "error" });
  expect(await manageStaffInvite(staffId, "issue", "2027-01-01T04:00:00")).toMatchObject({ status: "error" });
  expect(await manageStaffInvite(staffId, "revoke", null)).toMatchObject({ status: "error" });
  jest.mocked(getCachedRoles).mockResolvedValue({ roles: [{ role: "admin", isVerified: true }], error: null });
  for (const operation of ["issue", "revoke"] as const) {
    expect(await manageStaffInvite(staffId, operation, currentInviteExpiry)).toMatchObject({
      status: "error",
      error: expect.stringContaining("active landlord"),
    });
  }
  expect(createAdminClient).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

function inviteRpc() {
  const rpc = jest.fn();
  jest.mocked(createAdminClient).mockReturnValue({ rpc } as unknown as ReturnType<typeof createAdminClient>);
  return rpc;
}

it("returns only fresh codes and revalidates the roster after a successful mutation", async () => {
  const code = "0123456789ABCDEF0123456789ABCDEF";
  const expiresAt = "2027-01-01T04:00:00+00:00";
  const rpc = inviteRpc()
    .mockResolvedValueOnce({ data: { status: "issued", code, expires_at: expiresAt, code_digest: "private" }, error: null })
    .mockResolvedValueOnce({ data: { status: "issued", code, expires_at: expiresAt }, error: null })
    .mockResolvedValueOnce({ data: { status: "revoked", code }, error: null });
  expect(await manageStaffInvite(staffId, "issue", null)).toEqual({ status: "issued", code, expiresAt });
  expect(await manageStaffInvite(staffId, "issue", currentInviteExpiry)).toEqual({ status: "issued", code, expiresAt });
  expect(await manageStaffInvite(staffId, "revoke", currentInviteExpiry)).toEqual({ status: "revoked" });
  expect(rpc.mock.calls).toEqual([
    ["issue_property_staff_invite", { p_actor_id: owner, p_staff_id: staffId, p_expected_expires_at: null }],
    ["issue_property_staff_invite", { p_actor_id: owner, p_staff_id: staffId, p_expected_expires_at: currentInviteExpiry }],
    ["revoke_property_staff_invite", { p_actor_id: owner, p_staff_id: staffId, p_expected_expires_at: currentInviteExpiry }],
  ]);
  expect(jest.mocked(revalidatePath).mock.calls).toEqual(Array(3).fill(["/dashboard/landlord/users"]));
});

it("does not expose code or engine details from failed or malformed invite replies", async () => {
  const rpc = inviteRpc()
    .mockResolvedValueOnce({ data: { status: "issued", code: "bad code", expires_at: "invalid" }, error: null })
    .mockResolvedValueOnce({ data: { status: "too_soon", code: "bogus" }, error: null })
    .mockResolvedValueOnce({ data: { status: "stale", code: "bogus" }, error: null })
    .mockResolvedValueOnce({ data: null, error: { message: "private" } });
  expect(await manageStaffInvite(staffId, "issue", null)).toEqual({
    status: "error",
    error: "Couldn’t confirm the invite change. Refresh Users and check its status.",
  });
  expect(await manageStaffInvite(staffId, "issue", null)).toEqual({
    status: "error",
    error: "Wait a few seconds before creating another code.",
  });
  expect(await manageStaffInvite(staffId, "revoke", currentInviteExpiry)).toEqual({
    status: "error",
    error: "This invite changed. Refresh Users to see the current code status.",
  });
  expect(await manageStaffInvite(staffId, "revoke", currentInviteExpiry)).toMatchObject({ status: "error" });
  expect(rpc).toHaveBeenCalledTimes(4);
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("writes only live permissions and returns the stored identity outcome", async () => {
  const { writes } = database(true, { status: "invited", user_id: null });
  expect(await saveStaffMember(staffId, input)).toEqual({
    success: true,
    access: "pending",
  });
  expect(writes.eq.mock.calls).toEqual([
    ["id", staffId],
    ["landlord_id", owner],
  ]);
  expect(writes.update).toHaveBeenCalledWith(
    expect.objectContaining({
      access_property: "all",
      access_invoice: "view",
      maintenance_category_mode: "specific",
      maintenance_categories: ["plumbing"],
    }),
  );
  expect(writes.update.mock.calls[0][0]).not.toHaveProperty("access_expense");
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/landlord/users");
});

it("allows pausing and removal while setup is off, and blocks save and restore", async () => {
  const { setup, writes } = database(false, {
    status: "suspended",
    user_id: null,
  });
  expect(await saveStaffMember(null, input)).toMatchObject({ success: false });
  expect(await setStaffStatus(staffId, "active")).toMatchObject({
    success: false,
  });
  expect(writes.insert).not.toHaveBeenCalled();
  expect(writes.update).not.toHaveBeenCalled();
  expect(await setStaffStatus(staffId, "suspended")).toEqual({
    success: true,
    access: "paused",
  });
  expect(await removeStaffMember(staffId)).toEqual({ success: true });
  expect(setup.eq).toHaveBeenCalledTimes(2);
});

it("reports a missing row and does not revalidate a failed mutation", async () => {
  database(true, null);
  for (const result of [
    await saveStaffMember(staffId, input),
    await setStaffStatus(staffId, "suspended"),
    await removeStaffMember(staffId),
  ]) {
    expect(result).toMatchObject({
      success: false,
      error: expect.stringContaining("no longer available"),
    });
  }
  expect(revalidatePath).not.toHaveBeenCalled();
});
