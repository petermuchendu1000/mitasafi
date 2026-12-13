import "server-only";

import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  adminUserCategoryFilters,
  adminUserStatusFilters,
  maxAdminUserPage,
  maxAdminUserQueryLength,
  type AdminUserSearch,
  type AdminUserSummary,
} from "./admin-user-directory-model";

export type { AdminUserSummary } from "./admin-user-directory-model";

const [, ...categories] = adminUserCategoryFilters;
const [, ...statuses] = adminUserStatusFilters;
const uuid = z.string().uuid();
const timestamp = z.string().datetime({ offset: true });
const noteText = z
  .string()
  .transform((value) => value.replaceAll("\r\n", "\n").trim().normalize("NFC"))
  .refine((value) => {
    const length = Array.from(value).length;
    return (
      length >= 1 &&
      length <= 500 &&
      !/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u.test(value)
    );
  });

const signInAction = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("block"),
    days: z.union([z.literal(1), z.literal(7), z.literal(30)]),
    expectedVersion: timestamp.nullable(),
    reason: noteText,
  }),
  z.object({
    action: z.literal("restore"),
    expectedVersion: timestamp,
    reason: noteText,
  }),
]);

const summary = z.object({
  id: uuid,
  name: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  created_at: timestamp.nullable(),
  status: z.enum(statuses),
  categories: z.array(z.enum(categories)).min(1),
});

const detail = summary.extend({
  roles: z.array(
    z.object({
      name: z.enum(["admin", "landlord", "service_provider", "tenant"]),
      active: z.boolean(),
    }),
  ),
  is_anonymous: z.boolean(),
  auth_present: z.boolean(),
  active_lease_count: z.number().int().nonnegative(),
  staff_assignment_count: z.number().int().nonnegative(),
  owned_building_count: z.number().int().nonnegative(),
  provider: z
    .object({
      id: uuid,
      name: z.string().nullable(),
      status: z.string().nullable(),
      status_version: timestamp.nullable(),
    })
    .nullable(),
  ban_version: timestamp.nullable(),
  ban_managed: z.boolean(),
  can_change_sign_in: z.boolean(),
  history: z.array(
    z.object({
      kind: z.enum(["note", "sign_in_blocked", "sign_in_restored"]),
      at: timestamp,
      note: z.string().nullable(),
    }),
  ),
});

const directoryResponse = z.object({
  outcome: z.literal("ok"),
  users: z.array(summary),
  has_more: z.boolean(),
});
const detailResponse = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("ok"), user: detail }),
  z.object({ outcome: z.enum(["not_found", "unavailable"]) }),
]);
const signInResponse = z.object({
  outcome: z.enum([
    "ok",
    "stale",
    "unavailable",
    "invalid",
    "protected",
    "unmanaged",
  ]),
});
const noteResponse = z.object({
  outcome: z.enum(["ok", "unavailable", "invalid"]),
});
const searchInput = z.object({
  query: z
    .string()
    .refine(
      (value) =>
        Array.from(value).length <= maxAdminUserQueryLength &&
        !/[<>\u0000-\u001f\u007f]/u.test(value),
    ),
  category: z.enum(adminUserCategoryFilters),
  status: z.enum(adminUserStatusFilters),
  page: z.number().int().min(1).max(maxAdminUserPage),
});

export type AdminUserDetail = AdminUserSummary & {
  roles: z.infer<typeof detail>["roles"];
  isAnonymous: boolean;
  authPresent: boolean;
  activeLeaseCount: number;
  staffAssignmentCount: number;
  ownedBuildingCount: number;
  provider: {
    id: string;
    name: string;
    status: string | null;
    statusVersion: string | null;
  } | null;
  banVersion: string | null;
  banManaged: boolean;
  canChangeSignIn: boolean;
  history: z.infer<typeof detail>["history"];
};

function toSummary(user: z.infer<typeof summary>): AdminUserSummary {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    createdAt: user.created_at,
    status: user.status,
    categories: user.categories,
  };
}

export async function getAdminUsers(
  search: AdminUserSearch,
): Promise<
  { ok: true; users: AdminUserSummary[]; hasMore: boolean } | { ok: false }
> {
  const criteria = searchInput.safeParse(search);
  if (!criteria.success) return { ok: false };
  try {
    const { userId } = await requireAdmin();
    if (!userId) return { ok: false };

    const { data, error } = await createAdminClient().rpc("admin_list_users", {
      p_admin: userId,
      p_query: criteria.data.query,
      p_category: criteria.data.category,
      p_status: criteria.data.status,
      p_page: criteria.data.page,
    });
    if (error) return { ok: false };
    const result = directoryResponse.safeParse(data);
    if (!result.success) return { ok: false };

    return {
      ok: true,
      users: result.data.users.map(toSummary),
      hasMore: result.data.has_more,
    };
  } catch {
    return { ok: false };
  }
}

export async function getAdminUser(
  id: string,
): Promise<
  | { ok: true; user: AdminUserDetail }
  | { ok: false; kind: "error" | "not_found" }
> {
  if (!uuid.safeParse(id).success) return { ok: false, kind: "not_found" };
  try {
    const { userId } = await requireAdmin();
    if (!userId) return { ok: false, kind: "error" };

    const { data, error } = await createAdminClient().rpc("admin_get_user", {
      p_admin: userId,
      p_user_id: id,
    });
    if (error) return { ok: false, kind: "error" };
    const result = detailResponse.safeParse(data);
    if (!result.success || result.data.outcome === "unavailable")
      return { ok: false, kind: "error" };
    if (result.data.outcome !== "ok") return { ok: false, kind: "not_found" };

    const { user } = result.data;
    if (user.id !== id.toLowerCase()) return { ok: false, kind: "error" };
    return {
      ok: true,
      user: {
        ...toSummary(user),
        roles: user.roles,
        isAnonymous: user.is_anonymous,
        authPresent: user.auth_present,
        activeLeaseCount: user.active_lease_count,
        staffAssignmentCount: user.staff_assignment_count,
        ownedBuildingCount: user.owned_building_count,
        provider: user.provider
          ? {
              id: user.provider.id,
              name: user.provider.name?.trim() || "Provider account",
              status: user.provider.status,
              statusVersion: user.provider.status_version,
            }
          : null,
        banVersion: user.ban_version,
        banManaged: user.ban_managed,
        canChangeSignIn: user.can_change_sign_in,
        history: user.history,
      },
    };
  } catch {
    return { ok: false, kind: "error" };
  }
}

export async function manageAdminUserSignIn(
  id: string,
  input: unknown,
): Promise<z.infer<typeof signInResponse>["outcome"]> {
  const action = signInAction.safeParse(input);
  if (!uuid.safeParse(id).success || !action.success) return "invalid";
  try {
    const { userId } = await requireAdmin();
    if (!userId) return "unavailable";

    const { data, error } = await createAdminClient().rpc(
      "admin_manage_user_sign_in",
      {
        p_admin: userId,
        p_user_id: id,
        p_action: action.data.action,
        p_days: action.data.action === "block" ? action.data.days : null,
        p_expected_version: action.data.expectedVersion,
        p_reason: action.data.reason,
      },
    );
    return error
      ? "unavailable"
      : (signInResponse.safeParse(data).data?.outcome ?? "unavailable");
  } catch {
    return "unavailable";
  }
}

export async function saveAdminUserNote(
  id: string,
  input: unknown,
): Promise<z.infer<typeof noteResponse>["outcome"]> {
  const note = noteText.safeParse(input);
  if (!uuid.safeParse(id).success || !note.success) return "invalid";
  try {
    const { userId } = await requireAdmin();
    if (!userId) return "unavailable";

    const { data, error } = await createAdminClient().rpc("admin_note_user", {
      p_admin: userId,
      p_user_id: id,
      p_note: note.data,
    });
    return error
      ? "unavailable"
      : (noteResponse.safeParse(data).data?.outcome ?? "unavailable");
  } catch {
    return "unavailable";
  }
}
