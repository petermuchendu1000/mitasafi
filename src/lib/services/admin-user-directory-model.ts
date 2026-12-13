const categories = [
  "customer",
  "renter",
  "landlord",
  "provider",
  "staff",
  "admin",
  "unassigned",
] as const;
const statuses = [
  "active",
  "sign_in_blocked",
  "deletion_requested",
  "erased",
  "auth_missing",
] as const;

export const adminUserCategoryFilters = ["all", ...categories] as const;
export const adminUserStatusFilters = ["all", ...statuses] as const;

export type AdminUserCategory = (typeof categories)[number];
export type AdminUserStatus = (typeof statuses)[number];
export type AdminUserCategoryFilter = (typeof adminUserCategoryFilters)[number];
export type AdminUserStatusFilter = (typeof adminUserStatusFilters)[number];

export const categoryLabels = {
  customer: "Marketplace customer",
  renter: "Renter",
  landlord: "Landlord",
  provider: "Service provider",
  staff: "Property staff",
  admin: "Administrator",
  unassigned: "Unassigned",
} satisfies Record<AdminUserCategory, string>;

export const statusLabels = {
  active: "Active",
  sign_in_blocked: "Sign-in blocked",
  deletion_requested: "Deletion requested",
  erased: "Erased",
  auth_missing: "Sign-in record missing",
} satisfies Record<AdminUserStatus, string>;

export type AdminUserSummary = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  createdAt: string | null;
  status: AdminUserStatus;
  categories: AdminUserCategory[];
};

export const adminUsersPath = "/admin/users";
export const maxAdminUserQueryLength = 100;
export const maxAdminUserPage = 10_000;

type QueryValue = string | string[] | undefined;

function singleValue(value: QueryValue) {
  return Array.isArray(value) && value.length === 1 ? value[0] : value;
}

export function normalizeAdminUserSearch(params: {
  q?: QueryValue;
  category?: QueryValue;
  status?: QueryValue;
  page?: QueryValue;
}) {
  const search = singleValue(params.q);
  const rawQuery = typeof search === "string" ? search.trim() : "";
  const query = /[<>\u0000-\u001f\u007f]/u.test(rawQuery)
    ? ""
    : Array.from(rawQuery).slice(0, maxAdminUserQueryLength).join("").trimEnd();
  const category =
    adminUserCategoryFilters.find(
      (value) => value === singleValue(params.category),
    ) ?? "all";
  const status =
    adminUserStatusFilters.find(
      (value) => value === singleValue(params.status),
    ) ?? "all";
  const pageValue = singleValue(params.page);
  const requestedPage =
    typeof pageValue === "string" && /^\d{1,5}$/.test(pageValue)
      ? Number(pageValue)
      : 1;
  const page =
    requestedPage >= 1 && requestedPage <= maxAdminUserPage ? requestedPage : 1;

  return { query, category, status, page };
}

export type AdminUserSearch = ReturnType<typeof normalizeAdminUserSearch>;

function withSearch(path: string, search?: AdminUserSearch) {
  if (!search) return path;
  const params = new URLSearchParams();
  if (search.query) params.set("q", search.query);
  if (search.category !== "all") params.set("category", search.category);
  if (search.status !== "all") params.set("status", search.status);
  if (search.page > 1) params.set("page", String(search.page));
  const query = params.toString();
  return query ? path + "?" + query : path;
}

export function adminUsersHref(search?: AdminUserSearch) {
  return withSearch(adminUsersPath, search);
}

export function adminUserHref(id: string, search?: AdminUserSearch) {
  return withSearch(adminUsersPath + "/" + encodeURIComponent(id), search);
}
