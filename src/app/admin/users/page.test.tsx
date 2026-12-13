import { render, screen, within } from "@testing-library/react";
import Link from "next/link";
import { getAdminUsers } from "@/lib/services/admin-users";
import {
  adminUserCategoryFilters,
  adminUserStatusFilters,
  categoryLabels,
  statusLabels,
} from "@/lib/services/admin-user-directory-model";
import AdminUsersPage from "./page";

jest.mock("@/lib/services/admin-users", () => ({
  getAdminUsers: jest.fn(),
}));

jest.mock("next/link", () => ({
  __esModule: true,
  default: jest.fn((props: React.ComponentProps<typeof Link>) => {
    const ActualLink =
      jest.requireActual<typeof import("next/link")>("next/link").default;
    return <ActualLink {...props} />;
  }),
}));

type SearchParams = Awaited<
  Parameters<typeof AdminUsersPage>[0]["searchParams"]
>;
type User = Extract<
  Awaited<ReturnType<typeof getAdminUsers>>,
  { ok: true }
>["users"][number];

const user: User = {
  id: "c9788bce-5c10-48f1-98da-cafda29cf48f",
  name: "Jo Kilonzo",
  email: "jo@example.test",
  phone: "+254700000001",
  categories: ["customer", "renter", "landlord", "provider", "staff", "admin"],
  createdAt: "2026-01-01T00:00:00Z",
  status: "sign_in_blocked",
};

async function renderDirectory(searchParams: SearchParams = {}) {
  render(await AdminUsersPage({ searchParams: Promise.resolve(searchParams) }));
}

beforeEach(() => {
  jest.mocked(getAdminUsers).mockReset();
  jest.mocked(Link).mockClear();
});

it("includes every category and account status in the directory controls", async () => {
  jest
    .mocked(getAdminUsers)
    .mockResolvedValue({ ok: true, users: [], hasMore: false });
  await renderDirectory();

  const form = screen.getByRole("search", { name: "Find users" });
  expect(form).toHaveAttribute("method", "get");
  expect(form).toHaveAttribute("action", "/admin/users");
  expect(
    within(form).getByRole("searchbox", { name: "Search users" }),
  ).toHaveAttribute("name", "q");
  const categories = within(form).getByRole("combobox", { name: "Category" });
  expect(
    within(categories)
      .getAllByRole("option")
      .map((option) => (option as HTMLOptionElement).value),
  ).toEqual([
    "all",
    "customer",
    "renter",
    "landlord",
    "provider",
    "staff",
    "admin",
    "unassigned",
  ]);
  expect(adminUserCategoryFilters).toHaveLength(8);
  const statuses = within(form).getByRole("combobox", {
    name: "Account status",
  });
  expect(
    within(statuses)
      .getAllByRole("option")
      .map((option) => (option as HTMLOptionElement).value),
  ).toEqual([
    "all",
    "active",
    "sign_in_blocked",
    "deletion_requested",
    "erased",
    "auth_missing",
  ]);
  expect(adminUserStatusFilters).toHaveLength(6);
  expect(screen.getByRole("heading", { name: "No users yet" })).toBeVisible();
});

it("shows all categories on one linked account and retains the filtered page", async () => {
  jest
    .mocked(getAdminUsers)
    .mockResolvedValue({ ok: true, users: [user], hasMore: true });
  await renderDirectory({
    q: "  Jo + Li  ",
    category: "staff",
    status: "sign_in_blocked",
    page: "3",
  });

  expect(getAdminUsers).toHaveBeenCalledWith({
    query: "Jo + Li",
    category: "staff",
    status: "sign_in_blocked",
    page: 3,
  });
  const accounts = screen.getByRole("region", { name: "User accounts" });
  const account = within(accounts).getByRole("link", { name: /Jo Kilonzo/ });
  const search = "q=Jo+%2B+Li&category=staff&status=sign_in_blocked&page=3";
  const detail = `/admin/users/${user.id}?${search}`;
  expect(account).toHaveAttribute("href", detail);
  expect(jest.mocked(Link).mock.calls.map(([props]) => props)).toContainEqual(
    expect.objectContaining({ href: detail, prefetch: false }),
  );
  expect(within(accounts).getByText("jo@example.test")).toBeVisible();
  expect(within(accounts).getByText("+254700000001")).toBeVisible();
  expect(
    within(accounts).getByText(statusLabels.sign_in_blocked),
  ).toBeVisible();
  for (const category of user.categories) {
    expect(within(accounts).getByText(categoryLabels[category])).toBeVisible();
  }
  const pagination = within(accounts).getByRole("navigation", {
    name: "User directory pages",
  });
  expect(
    within(pagination).getByRole("link", { name: "Previous" }),
  ).toHaveAttribute(
    "href",
    "/admin/users?q=Jo+%2B+Li&category=staff&status=sign_in_blocked&page=2",
  );
  expect(
    within(pagination).getByRole("link", { name: "Next" }),
  ).toHaveAttribute(
    "href",
    "/admin/users?q=Jo+%2B+Li&category=staff&status=sign_in_blocked&page=4",
  );
  expect(screen.getByRole("link", { name: "Clear filters" })).toHaveAttribute(
    "href",
    "/admin/users",
  );
});

it("shows erased and unassigned accounts with enough information to open the intended record", async () => {
  const erased: User = {
    ...user,
    name: null,
    email: null,
    phone: null,
    status: "erased",
    categories: ["unassigned"],
  };
  jest
    .mocked(getAdminUsers)
    .mockResolvedValue({ ok: true, users: [erased], hasMore: false });
  await renderDirectory();

  const accounts = screen.getByRole("region", { name: "User accounts" });
  const account = within(accounts).getByRole("link", {
    name: "Erased account",
  });
  expect(account).toHaveAttribute("href", `/admin/users/${user.id}`);
  expect(account).toHaveAccessibleDescription(user.id);
  expect(within(accounts).getByText(user.id)).toBeVisible();
  expect(within(accounts).getByText(categoryLabels.unassigned)).toBeVisible();
  expect(within(accounts).getByText(statusLabels.erased)).toBeVisible();
});

it("makes a failed read retryable using the same normalized filters", async () => {
  jest.mocked(getAdminUsers).mockResolvedValue({ ok: false });
  await renderDirectory({ category: "provider", page: "4" });

  expect(
    screen.getByRole("heading", { name: "Couldn’t load users" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Retry" })).toHaveAttribute(
    "href",
    "/admin/users?category=provider&page=4",
  );
  expect(
    screen.queryByRole("navigation", { name: "User directory pages" }),
  ).not.toBeInTheDocument();
});

it("shows a first-page recovery when the filtered directory no longer has that page", async () => {
  jest
    .mocked(getAdminUsers)
    .mockResolvedValue({ ok: true, users: [], hasMore: false });
  await renderDirectory({ status: "erased", page: "2" });

  expect(
    screen.getByRole("heading", { name: "No users on this page" }),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Return to first page" }),
  ).toHaveAttribute("href", "/admin/users?status=erased");
});

it("distinguishes an empty filtered search from an empty directory", async () => {
  jest
    .mocked(getAdminUsers)
    .mockResolvedValue({ ok: true, users: [], hasMore: false });
  await renderDirectory({ category: "landlord" });

  expect(
    screen.getByRole("heading", { name: "No users match your search" }),
  ).toBeVisible();
  expect(screen.queryByRole("link", { name: "Retry" })).not.toBeInTheDocument();
});
