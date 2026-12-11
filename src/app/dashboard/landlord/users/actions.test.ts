import { revalidatePath } from "next/cache";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createClient } from "@/lib/supabase/server";
import {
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

const owner = "00000000-0000-4000-8000-000000000001";
const staffId = "00000000-0000-4000-8000-000000000002";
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
