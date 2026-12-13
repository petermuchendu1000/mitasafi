import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { AdminUserDetail } from "@/lib/services/admin-users";
import AdminUserPage from "./page";

const getUser = jest.fn();
const changeSignIn = jest.fn();
const addNote = jest.fn();
const refresh = jest.fn();

jest.mock("@/lib/services/admin-users", () => ({
  getAdminUser: (...args: unknown[]) => getUser(...args),
}));

jest.mock("@/app/admin/users/actions", () => ({
  changeAdminUserSignIn: (...args: unknown[]) => changeSignIn(...args),
  addAdminUserNote: (...args: unknown[]) => addNote(...args),
}));

jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
  notFound: () => { throw new Error("Account not found"); },
}));

const accountId = "aa1ceac5-73a7-4d32-9de3-88d216269564";
const providerId = "eff8fc07-995b-401a-83e4-5719b52dc319";
const timestamp = "2026-12-08T08:00:00Z";
const user = {
  id: accountId,
  name: "Synthetic Account",
  email: "account@example.test",
  phone: "+254700000000",
  createdAt: timestamp,
  status: "active",
  categories: ["customer", "renter", "landlord", "provider", "staff"],
  roles: [{ name: "tenant", active: false }, { name: "landlord", active: true }],
  isAnonymous: false,
  authPresent: true,
  activeLeaseCount: 1,
  staffAssignmentCount: 2,
  ownedBuildingCount: 4,
  provider: { id: providerId, name: "Synthetic Repairs", status: "suspended", statusVersion: timestamp },
  banVersion: null,
  banManaged: false,
  canChangeSignIn: true,
  history: [{ kind: "note", at: timestamp, note: "Booking records reviewed." }],
} satisfies AdminUserDetail;

function page(searchParams: Record<string, string | string[]> = {}, id = accountId) {
  return AdminUserPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(searchParams) });
}

function button(name: string) {
  return screen.getByRole("button", { name });
}

function state(overrides: Partial<AdminUserDetail>) {
  getUser.mockResolvedValue({ ok: true, user: { ...user, ...overrides } });
}

beforeEach(() => {
  jest.resetAllMocks();
  state({});
});

it("shows the account's categories, assigned role state, relationships and separate provider status", async () => {
  render(await page({ q: " ruiru & juja ", category: "staff", status: "active", page: "2" }));

  expect(getUser).toHaveBeenCalledWith(accountId);
  expect(screen.getByRole("heading", { level: 1, name: user.name })).toBeVisible();
  expect(screen.getByText(user.email)).toBeVisible();
  expect(screen.getByText(user.phone)).toBeVisible();
  expect(screen.getByRole("link", { name: "Back to users" })).toHaveAttribute(
    "href", "/admin/users?q=ruiru+%26+juja&category=staff&status=active&page=2",
  );
  const categories = within(screen.getByRole("list", { name: "User categories" }));
  for (const name of ["Marketplace customer", "Renter", "Landlord", "Service provider", "Property staff"]) {
    expect(categories.getByText(name)).toBeVisible();
  }
  const memberships = within(screen.getByRole("region", { name: "Roles and relationships" }));
  expect(memberships.getByText("Tenant (legacy role)").closest("li")).toHaveTextContent("Inactive");
  expect(memberships.getByText("Landlord").closest("li")).toHaveTextContent("Active");
  expect(memberships.getByText("Active leases").nextElementSibling).toHaveTextContent("1");
  expect(memberships.getByText("Property staff assignments").nextElementSibling).toHaveTextContent("2");
  expect(memberships.getByText("Buildings owned").nextElementSibling).toHaveTextContent("4");
  const provider = within(screen.getByRole("region", { name: "Provider profile" }));
  expect(provider.getByText("Suspended")).toBeVisible();
  expect(provider.getByRole("link", { name: "Manage provider profile" })).toHaveAttribute(
    "href", `/admin/providers?provider=${providerId}`,
  );
  expect(screen.getByText("Internal note added")).toBeVisible();
  expect(screen.getByText("Booking records reviewed.")).toBeVisible();
});

it("falls back to a neutral detail for an unassigned Auth-only anonymous account", async () => {
  state({ name: null, email: null, phone: null, roles: [], categories: ["unassigned"], isAnonymous: true, provider: null });
  render(await page());

  expect(screen.getByRole("heading", { name: "User account", level: 1 })).toBeVisible();
  expect(screen.getByText("Unassigned")).toBeVisible();
  expect(screen.getByText("No assigned roles")).toBeVisible();
  expect(screen.getByText("Uses anonymous sign-in.")).toBeVisible();
  expect(button("Block new sign-ins")).toBeEnabled();
  expect(button("Add note")).toBeEnabled();
});

it("rejects malformed and missing account IDs and keeps filters on a safe retry", async () => {
  await expect(page({}, "bad-id")).rejects.toThrow("Account not found");
  expect(getUser).not.toHaveBeenCalled();
  getUser.mockResolvedValueOnce({ ok: false, kind: "not_found" });
  await expect(page()).rejects.toThrow("Account not found");
  getUser.mockResolvedValueOnce({ ok: false, kind: "error" });
  render(await page({ category: "renter" }));
  expect(screen.getByRole("heading", { name: "Couldn’t load this account" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
    "href", `/admin/users/${accountId}?category=renter`,
  );
  expect(screen.queryByRole("button")).toBeNull();
});

it.each([
  [{ status: "active", categories: ["admin"], canChangeSignIn: false }, "is protected"],
  [{ status: "sign_in_blocked", banManaged: false, canChangeSignIn: false }, "outside the admin dashboard"],
  [{ status: "auth_missing", authPresent: false, canChangeSignIn: false }, "no sign-in identity"],
] satisfies [Partial<AdminUserDetail>, string][])("withholds sign-in controls for %j", async (overrides, message) => {
  state(overrides);
  render(await page());

  expect(screen.getByRole("region", { name: "Sign-in access" })).toHaveTextContent(message);
  expect(screen.queryByRole("button", { name: "Block new sign-ins" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Restore sign-in" })).toBeNull();
});

it("links pending deletion to the exact request and keeps erased identity and notes private", async () => {
  state({ status: "deletion_requested", canChangeSignIn: false });
  const { rerender } = render(await page());
  expect(screen.getByRole("link", { name: "Review account deletion request" })).toHaveAttribute(
    "href", `/admin/privacy/${accountId}`,
  );
  expect(screen.queryByRole("button")).toBeNull();

  state({ status: "erased", authPresent: false, canChangeSignIn: false });
  rerender(await page());
  expect(screen.getByRole("heading", { name: "Erased account", level: 1 })).toBeVisible();
  expect(screen.queryByText(user.name)).toBeNull();
  expect(screen.queryByText(user.email)).toBeNull();
  expect(screen.queryByText(user.phone)).toBeNull();
  expect(screen.queryByText("Booking records reviewed.")).toBeNull();
  expect(screen.queryByRole("link", { name: "Manage provider profile" })).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it("confirms a timed block, guards pending submissions, and shows the refreshed restore action", async () => {
  let finish: (result: { ok: true }) => void = () => {};
  changeSignIn.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const { rerender } = render(await page());

  fireEvent.click(button("Block new sign-ins"));
  expect(screen.getByRole("heading", { name: "Block new sign-ins for this account?" })).toHaveFocus();
  expect(screen.getByText("Existing sessions can continue until they expire.")).toBeVisible();
  expect(changeSignIn).not.toHaveBeenCalled();
  fireEvent.click(button("Cancel"));
  expect(button("Block new sign-ins")).toHaveFocus();

  fireEvent.click(button("Block new sign-ins"));
  const reason = screen.getByRole("textbox", { name: "Reason" });
  fireEvent.change(reason, { target: { value: "   " } });
  fireEvent.click(button("Confirm block"));
  expect(screen.getByRole("alert")).toHaveTextContent("Enter a reason");
  expect(reason).toHaveFocus();
  fireEvent.change(reason, { target: { value: "x".repeat(501) } });
  fireEvent.click(button("Confirm block"));
  expect(screen.getByRole("alert")).toHaveTextContent("500 characters or fewer");
  expect(changeSignIn).not.toHaveBeenCalled();
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["1 day", "7 days", "30 days"]);

  fireEvent.change(screen.getByRole("combobox", { name: "Duration" }), { target: { value: "7" } });
  fireEvent.change(reason, { target: { value: "  Review suspected account misuse.  " } });
  fireEvent.click(button("Confirm block"));
  fireEvent.click(button("Saving…"));
  expect(changeSignIn).toHaveBeenCalledTimes(1);
  expect(changeSignIn).toHaveBeenCalledWith(accountId, {
    action: "block", days: 7, expectedVersion: null, reason: "Review suspected account misuse.",
  });
  await act(async () => finish({ ok: true }));
  expect(screen.getByRole("status")).toHaveFocus();
  expect(screen.getByRole("status")).toHaveTextContent("New sign-ins blocked.");
  expect(refresh).toHaveBeenCalledTimes(1);

  state({ status: "sign_in_blocked", banManaged: true, banVersion: timestamp });
  rerender(await page());
  expect(button("Restore sign-in")).toBeEnabled();
  expect(screen.getByText("Blocked until").nextElementSibling?.firstElementChild).toHaveAttribute("datetime", timestamp);
  expect(screen.getByRole("status")).toHaveFocus();
});

it("pins restoration to the saved version and requires loading the latest account after a stale response", async () => {
  state({ status: "sign_in_blocked", banManaged: true, banVersion: timestamp });
  changeSignIn.mockResolvedValueOnce({ ok: false, stale: true, error: "Sign-in access changed." });
  render(await page({ category: "provider", status: "sign_in_blocked" }));
  fireEvent.click(button("Restore sign-in"));
  expect(screen.queryByRole("combobox", { name: "Duration" })).toBeNull();

  const reason = screen.getByRole("textbox", { name: "Reason" });
  fireEvent.change(reason, { target: { value: "Support review cleared the issue." } });
  fireEvent.click(button("Confirm restoration"));
  expect(changeSignIn).toHaveBeenCalledWith(accountId, {
    action: "restore", expectedVersion: timestamp, reason: "Support review cleared the issue.",
  });
  expect(await screen.findByRole("alert")).toHaveTextContent("Sign-in access changed.");
  expect(reason).toHaveValue("Support review cleared the issue.");
  expect(screen.queryByRole("button", { name: "Confirm restoration" })).toBeNull();
  const reload = screen.getByRole("link", { name: "Reload account" });
  expect(reload).toHaveAttribute("href", `/admin/users/${accountId}?category=provider&status=sign_in_blocked`);
  expect(reload).toHaveFocus();
  expect(refresh).not.toHaveBeenCalled();
});

it("keeps internal note text on failure and clears it after a saved retry", async () => {
  addNote.mockResolvedValueOnce({ ok: false, error: "Note unavailable." }).mockResolvedValueOnce({ ok: true });
  render(await page());
  const note = screen.getByRole("textbox", { name: "Internal note" });

  fireEvent.click(button("Add note"));
  expect(note).toHaveFocus();
  expect(addNote).not.toHaveBeenCalled();
  fireEvent.change(note, { target: { value: "  Review completed.  " } });
  fireEvent.click(button("Add note"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Note unavailable.");
  expect(note).toHaveValue("  Review completed.  ");

  fireEvent.click(button("Add note"));
  expect(addNote).toHaveBeenCalledWith(accountId, "Review completed.");
  expect(await screen.findByRole("status")).toHaveTextContent("Note saved.");
  expect(screen.getByRole("status")).toHaveFocus();
  expect(note).toHaveValue("");
  expect(refresh).toHaveBeenCalledTimes(1);
});
