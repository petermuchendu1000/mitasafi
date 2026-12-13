import { revalidatePath } from "next/cache";
import {
  addAdminUserNote,
  changeAdminUserSignIn,
} from "@/app/admin/users/actions";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAdminUser, getAdminUsers } from "../admin-users";
import { normalizeAdminUserSearch } from "../admin-user-directory-model";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const actorId = "2140ec16-3716-4db9-8d6c-7dbe1d668aae";
const accountId = "24f9a706-94f9-4489-9302-e50537ed684c";
const providerId = "71072b33-835d-4d3e-a428-51bf0b824be2";
const version = "2026-12-14T17:30:00.123456+00:00";
const search = normalizeAdminUserSearch({
  q: "Ada",
  status: "active",
  category: "staff",
  page: "2",
});
const account = {
  id: accountId,
  name: "Ada",
  email: null,
  phone: "+254700000000",
  created_at: version,
  status: "active",
  categories: ["renter", "staff", "provider"],
};
const detail = {
  ...account,
  roles: [{ name: "service_provider", active: false }],
  is_anonymous: false,
  auth_present: true,
  active_lease_count: 1,
  staff_assignment_count: 2,
  owned_building_count: 0,
  provider: { id: providerId, name: null, status: null, status_version: null },
  ban_version: version,
  ban_managed: false,
  can_change_sign_in: true,
  history: [{ kind: "note", at: version, note: "Private support note" }],
};

const rpc = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: actorId, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

it("checks the signed-in administrator before using the RPC client", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Admin access required." });

  await expect(getAdminUsers(search)).resolves.toEqual({ ok: false });
  await expect(getAdminUser(accountId)).resolves.toEqual({
    ok: false,
    kind: "error",
  });
  await expect(
    addAdminUserNote(accountId, "Support note"),
  ).resolves.toMatchObject({ ok: false });
  expect(createAdminClient).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("passes normalized filters with the verified actor and maps every account category", async () => {
  rpc.mockResolvedValue({
    data: { outcome: "ok", users: [account], has_more: true },
  });

  await expect(getAdminUsers(search)).resolves.toEqual({
    ok: true,
    users: [
      {
        id: accountId,
        name: "Ada",
        email: null,
        phone: account.phone,
        createdAt: version,
        status: "active",
        categories: ["renter", "staff", "provider"],
      },
    ],
    hasMore: true,
  });
  expect(rpc).toHaveBeenCalledWith("admin_list_users", {
    p_admin: actorId,
    p_query: "Ada",
    p_category: "staff",
    p_status: "active",
    p_page: 2,
  });
});

it("validates returned details and retains the original Auth version precision", async () => {
  rpc.mockResolvedValue({ data: { outcome: "ok", user: detail } });
  await expect(getAdminUser(accountId)).resolves.toMatchObject({
    ok: true,
    user: {
      id: accountId,
      banVersion: version,
      provider: {
        id: providerId,
        name: "Provider account",
        status: null,
        statusVersion: null,
      },
      activeLeaseCount: 1,
      staffAssignmentCount: 2,
      history: detail.history,
    },
  });
  rpc.mockResolvedValue({
    data: { outcome: "ok", user: { ...detail, id: providerId } },
  });
  await expect(getAdminUser(accountId)).resolves.toEqual({
    ok: false,
    kind: "error",
  });
  rpc.mockResolvedValue({ data: { outcome: "not_found" } });
  await expect(getAdminUser(accountId)).resolves.toEqual({
    ok: false,
    kind: "not_found",
  });
});

it("keeps stale actions read-only and revalidates after a successful restore", async () => {
  const restore = {
    action: "restore",
    reason: " Issue resolved ",
    expectedVersion: version,
  } as const;
  rpc.mockResolvedValueOnce({ data: { outcome: "stale" } });
  await expect(
    changeAdminUserSignIn(accountId, restore),
  ).resolves.toMatchObject({
    ok: false,
    stale: true,
  });
  expect(revalidatePath).not.toHaveBeenCalled();

  rpc.mockResolvedValueOnce({ data: { outcome: "ok" } });
  await expect(changeAdminUserSignIn(accountId, restore)).resolves.toEqual({
    ok: true,
  });
  expect(rpc).toHaveBeenLastCalledWith("admin_manage_user_sign_in", {
    p_admin: actorId,
    p_user_id: accountId,
    p_action: "restore",
    p_days: null,
    p_expected_version: version,
    p_reason: "Issue resolved",
  });
  expect(revalidatePath).toHaveBeenCalledWith("/admin/users");
  expect(revalidatePath).toHaveBeenCalledWith("/admin/users/" + accountId);
});

it("validates input before reaching the service client and records one private note", async () => {
  await expect(
    changeAdminUserSignIn(accountId, {
      action: "restore",
      expectedVersion: null,
      reason: "Issue resolved",
    }),
  ).resolves.toMatchObject({ ok: false });
  await expect(addAdminUserNote(accountId, "\u0007")).resolves.toMatchObject({
    ok: false,
  });
  await expect(
    addAdminUserNote("bogus", "Support note"),
  ).resolves.toMatchObject({ ok: false });
  expect(requireAdmin).not.toHaveBeenCalled();

  rpc.mockResolvedValue({ data: { outcome: "ok" } });
  await expect(
    addAdminUserNote(accountId, "  Issue received\r\nReviewing follow-up  "),
  ).resolves.toEqual({ ok: true });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("admin_note_user", {
    p_admin: actorId,
    p_user_id: accountId,
    p_note: "Issue received\nReviewing follow-up",
  });
  expect(revalidatePath).toHaveBeenCalledTimes(1);
  expect(revalidatePath).toHaveBeenCalledWith("/admin/users/" + accountId);
});
