import { act, fireEvent, render, screen, within } from "@testing-library/react";
import AdminProvidersPage from "../page";

const getProviders = jest.fn();
const getHistory = jest.fn();
const changeStatus = jest.fn();
const refresh = jest.fn();

jest.mock("@/lib/services/admin-providers", () => ({
  getAdminProviders: (...args: unknown[]) => getProviders(...args),
  getAdminProviderHistory: (...args: unknown[]) => getHistory(...args),
  setAdminProviderStatus: (...args: unknown[]) => changeStatus(...args),
}));

jest.mock("next/navigation", () => ({
  redirect: (href: string) => {
    throw new Error(href);
  },
  useRouter: () => ({ refresh }),
}));

const provider = {
  id: "385457b0-2eb0-40b4-be62-fd88aa0fb43a",
  name: "Juja Home Care",
  location: "Juja, Kiambu",
  status: "active",
  statusVersion: "2026-12-07T09:00:00Z",
  available: true,
  completedJobs: 10,
  reviewCount: 8,
  rating: 4.8,
  verified: true,
};

function page(searchParams: Record<string, string | string[]> = {}) {
  return AdminProvidersPage({ searchParams: Promise.resolve(searchParams) });
}

function button(name: string) {
  return screen.getByRole("button", { name });
}

beforeEach(() => {
  jest.resetAllMocks();
  getProviders.mockResolvedValue({
    items: [provider],
    total: 1,
    page: 1,
    totalPages: 1,
  });
  getHistory.mockResolvedValue({ items: [], hasMore: false });
});

it("shows account status, independent availability, and provider stats for each row", async () => {
  getProviders.mockResolvedValue({
    items: [
      provider,
      {
        ...provider,
        id: "disabled-profile",
        name: "Hidden profile",
        available: false,
      },
      {
        ...provider,
        id: "suspended-profile",
        name: "Suspended profile",
        status: "suspended",
        available: true,
      },
      {
        ...provider,
        id: "legacy-profile",
        name: "Legacy profile",
        status: "inactive",
        available: true,
      },
      {
        ...provider,
        id: "unknown-profile",
        name: "Unknown profile",
        status: null,
        location: null,
        rating: null,
        verified: false,
      },
    ],
    total: 5,
    page: 1,
    totalPages: 1,
  });
  render(await page());
  const enabled = within(screen.getByRole("article", { name: provider.name }));
  for (const content of [
    provider.location,
    "Active",
    "Available",
    "Jobs completed",
    "Reviews",
    "4.8 / 5",
    "Verified",
  ]) {
    expect(enabled.getByText(content, { exact: true })).toBeVisible();
  }
  const unavailable = within(
    screen.getByRole("article", { name: "Hidden profile" }),
  );
  expect(unavailable.getByText("Active", { exact: true })).toBeVisible();
  expect(unavailable.getByText("Unavailable", { exact: true })).toBeVisible();
  const suspended = within(
    screen.getByRole("article", { name: "Suspended profile" }),
  );
  expect(suspended.getByText("New requests paused")).toBeVisible();
  expect(
    suspended.getByRole("button", { name: "Reactivate account" }),
  ).toBeEnabled();
  const other = within(screen.getByRole("article", { name: "Legacy profile" }));
  expect(other.getByText("Inactive", { exact: true })).toBeVisible();
  expect(other.getByText("New requests paused")).toBeVisible();
  expect(other.queryByRole("button")).toBeNull();
  expect(other.getByText("Account history")).toBeVisible();
  const unknown = within(
    screen.getByRole("article", { name: "Unknown profile" }),
  );
  for (const content of [
    "Status unavailable",
    "Location unavailable",
    "Unrated",
    "Unverified",
  ]) {
    expect(unknown.getByText(content, { exact: true })).toBeVisible();
  }
  expect(getHistory).not.toHaveBeenCalled();
});

it("preserves the search and selected status across tabs, pages, and retries", async () => {
  getProviders.mockResolvedValue({
    items: [provider],
    total: 30,
    page: 2,
    totalPages: 3,
  });
  const filters = { q: "  Juja & Kiambu ", status: "active", page: "2" };
  const { rerender } = render(await page(filters));
  expect(getProviders).toHaveBeenCalledWith({
    query: "Juja & Kiambu",
    page: 2,
    status: "active",
  });
  expect(
    screen.getByRole("searchbox", { name: "Search providers" }),
  ).toHaveValue("Juja & Kiambu");
  expect(screen.getByRole("link", { name: "Active" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(screen.getByRole("link", { name: "Clear search" })).toHaveAttribute(
    "href",
    "/admin/providers?status=active",
  );
  expect(screen.getByRole("link", { name: "Suspended" })).toHaveAttribute(
    "href",
    "/admin/providers?q=Juja+%26+Kiambu&status=suspended",
  );
  expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
    "href",
    "/admin/providers?q=Juja+%26+Kiambu&status=active&page=3",
  );

  getProviders.mockResolvedValue({
    items: [],
    total: 0,
    page: 2,
    totalPages: 0,
    error: true,
  });
  rerender(await page(filters));
  expect(
    screen.getByRole("heading", { name: "Couldn’t load providers" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
    "href",
    "/admin/providers?q=Juja+%26+Kiambu&status=active&page=2",
  );

  getProviders.mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    totalPages: 0,
  });
  rerender(
    await page({ q: filters.q, status: filters.status, page: "1000001" }),
  );
  expect(getProviders).toHaveBeenLastCalledWith({
    query: "Juja & Kiambu",
    page: 1,
    status: "active",
  });
  expect(
    screen.getByRole("heading", { name: "No matching providers" }),
  ).toBeVisible();
  await expect(page(filters)).rejects.toThrow(
    "/admin/providers?q=Juja+%26+Kiambu&status=active",
  );
});

it("requires confirmation and a bounded suspension reason, preserving the active state on failure", async () => {
  changeStatus.mockResolvedValueOnce({
    success: false,
    error: "Request failed.",
  });
  let finish: (result: { success: boolean }) => void = () => {};
  changeStatus.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const { rerender } = render(await page({ status: "active" }));

  fireEvent.click(button("Suspend account"));
  expect(
    screen.getByRole("heading", { name: "Suspend this provider?" }),
  ).toHaveFocus();
  expect(screen.getByText(/Confirmed bookings can continue/)).toBeVisible();
  expect(changeStatus).not.toHaveBeenCalled();
  fireEvent.click(button("Cancel"));
  expect(button("Suspend account")).toHaveFocus();

  fireEvent.click(button("Suspend account"));
  const reason = screen.getByRole("textbox", { name: "Reason" });
  expect(reason).toHaveAccessibleDescription(
    "Shared with the provider and saved to the audit log. Up to 500 characters.",
  );
  fireEvent.change(reason, { target: { value: "   " } });
  fireEvent.click(button("Confirm suspension"));
  expect(screen.getByRole("alert")).toHaveTextContent("Enter a reason");
  expect(reason).toHaveFocus();
  fireEvent.change(reason, { target: { value: "x".repeat(501) } });
  fireEvent.click(button("Confirm suspension"));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "500 characters or fewer",
  );
  expect(changeStatus).not.toHaveBeenCalled();

  const message = "  Follow up on reported booking issues.  ";
  fireEvent.change(reason, { target: { value: message } });
  fireEvent.click(button("Confirm suspension"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Request failed.");
  expect(reason).toHaveValue(message);
  expect(
    screen.getByText("Active", { selector: "p", exact: true }),
  ).toBeVisible();
  expect(refresh).not.toHaveBeenCalled();

  fireEvent.click(button("Confirm suspension"));
  expect(button("Suspending…")).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(button("Suspending…"));
  expect(changeStatus).toHaveBeenCalledTimes(2);
  expect(changeStatus).toHaveBeenLastCalledWith(
    provider.id,
    "suspended",
    message.trim(),
    "active",
    provider.statusVersion,
  );
  await act(async () => {
    finish({ success: true });
  });
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Provider suspended.",
  );
  expect(refresh).toHaveBeenCalledTimes(1);

  getProviders.mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    totalPages: 0,
  });
  rerender(await page({ status: "active" }));
  expect(
    screen.getByRole("heading", { name: "No active providers" }),
  ).toBeVisible();
  expect(screen.getByRole("status")).toHaveFocus();
});

it("refreshes stale status before permitting a decision and confirms reactivation separately", async () => {
  changeStatus.mockResolvedValueOnce({
    success: false,
    error: "The account changed.",
    stale: true,
  });
  changeStatus.mockResolvedValueOnce({ success: true });
  const { rerender } = render(await page());
  fireEvent.click(button("Suspend account"));
  fireEvent.change(screen.getByRole("textbox", { name: "Reason" }), {
    target: { value: "Investigate a report." },
  });
  fireEvent.click(button("Confirm suspension"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The account changed.",
  );
  expect(button("Refresh providers")).toHaveFocus();
  expect(
    screen.queryByRole("button", { name: "Confirm suspension" }),
  ).toBeNull();
  fireEvent.click(button("Refresh providers"));
  expect(refresh).toHaveBeenCalledTimes(1);

  getProviders.mockResolvedValue({
    items: [{ ...provider, status: "suspended" }],
    total: 1,
    page: 1,
    totalPages: 1,
  });
  rerender(await page());
  expect(screen.getByRole("status")).toHaveFocus();
  fireEvent.click(button("Reactivate account"));
  fireEvent.change(screen.getByRole("textbox", { name: "Reason" }), {
    target: { value: "The report was resolved." },
  });
  fireEvent.click(button("Confirm reactivation"));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Provider reactivated.",
  );
  expect(changeStatus).toHaveBeenLastCalledWith(
    provider.id,
    "active",
    "The report was resolved.",
    "suspended",
    provider.statusVersion,
  );
});

it("loads newest decisions on disclosure, retries the same page, and focuses older results", async () => {
  const newer = {
    id: "newer-decision",
    status: "active",
    reason: "The provider addressed the issue.",
    at: "2026-12-07T09:00:00Z",
  };
  const older = {
    id: "older-decision",
    status: "suspended",
    reason: "Booking safety review.",
    at: "2026-12-06T12:00:00Z",
  };
  getHistory
    .mockResolvedValueOnce({ items: [], hasMore: false, error: true })
    .mockResolvedValueOnce({ items: [newer], hasMore: true })
    .mockResolvedValueOnce({ items: [older], hasMore: false });
  render(await page());
  expect(getHistory).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Account history"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn’t load account history.",
  );
  expect(getHistory).toHaveBeenCalledWith(provider.id, 1);

  fireEvent.click(button("Try again"));
  const current = await screen.findByRole("list", {
    name: "Account decisions",
  });
  const first = within(current).getByRole("listitem");
  expect(first).toHaveTextContent("Reactivated");
  expect(first).toHaveTextContent(newer.reason);
  expect(first.querySelector("time")).toHaveAttribute("datetime", newer.at);
  expect(first).toHaveFocus();
  expect(getHistory).toHaveBeenLastCalledWith(provider.id, 1);
  fireEvent.click(button("Load more decisions"));
  expect(await within(current).findByText(older.reason)).toBeVisible();
  const records = within(current).getAllByRole("listitem");
  expect(records[1]).toHaveTextContent("Suspended");
  expect(records[1]).toHaveFocus();
  expect(getHistory).toHaveBeenLastCalledWith(provider.id, 2);
  expect(
    screen.queryByRole("button", { name: "Load more decisions" }),
  ).toBeNull();
});

it("refreshes a changed version even when the account returns to the same status", async () => {
  const currentVersion = "2026-12-07T10:00:00Z";
  changeStatus.mockResolvedValueOnce({ success: false, stale: true });
  changeStatus.mockResolvedValueOnce({ success: true });
  const { rerender } = render(await page());
  fireEvent.click(button("Suspend account"));
  fireEvent.change(screen.getByRole("textbox", { name: "Reason" }), {
    target: { value: "First decision." },
  });
  fireEvent.click(button("Confirm suspension"));
  await screen.findByRole("button", { name: "Refresh providers" });
  fireEvent.click(button("Refresh providers"));
  getProviders.mockResolvedValue({
    items: [{ ...provider, statusVersion: currentVersion }],
    total: 1,
    page: 1,
    totalPages: 1,
  });
  rerender(await page());
  expect(button("Suspend account")).toBeEnabled();
  expect(screen.getByRole("status")).toHaveFocus();
  fireEvent.click(button("Suspend account"));
  fireEvent.change(screen.getByRole("textbox", { name: "Reason" }), {
    target: { value: "Updated decision." },
  });
  fireEvent.click(button("Confirm suspension"));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Provider suspended.",
  );
  expect(changeStatus).toHaveBeenLastCalledWith(
    provider.id,
    "suspended",
    "Updated decision.",
    "active",
    currentVersion,
  );
});

it("opens the exact provider from Users and offers the list as a separate destination", async () => {
  render(await page({ provider: provider.id, q: "different provider", status: "suspended", page: "8" }));

  expect(getProviders).toHaveBeenCalledWith({
    query: "", status: "all", page: 1, providerId: provider.id,
  });
  expect(screen.getByRole("article", { name: provider.name })).toBeVisible();
  expect(screen.getByRole("link", { name: "All providers" })).toHaveAttribute("href", "/admin/providers");
  expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
});
