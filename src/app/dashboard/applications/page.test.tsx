import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { getCachedRoles } from "@/lib/cache/queries";
import { createClient } from "@/lib/supabase/server";
import DashboardPage from "../page";
import ApplicationsPage from "./page";
import { withdrawApplication } from "./actions";

jest.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));
jest.mock("@/lib/cache/queries", () => ({ getCachedRoles: jest.fn() }));
jest.mock("@/lib/services/dashboard", () => ({
  getCustomerDashboardData: jest.fn(),
}));
jest.mock("@/components/dashboard/services", () => ({
  CustomerDashboardShell: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
}));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("./actions", () => ({ withdrawApplication: jest.fn() }));

const actor = "30000000-0000-4000-8000-000000000001";
const existingHome = "30000000-0000-4000-8000-000000000002";
const listedHome = "30000000-0000-4000-8000-000000000003";
const unavailableHome = "30000000-0000-4000-8000-000000000004";
const getUser = jest.fn();
const profileSelect = jest.fn();
const historySelect = jest.fn();
const historyScope = jest.fn();
const decisionScope = jest.fn();
const decisionLimit = jest.fn();
const order = jest.fn();
const range = jest.fn();
const listingSelect = jest.fn();
const listingAvailability = jest.fn();
const listingIds = jest.fn();
const anyApplications = jest.fn();
const homes = jest.fn();

function application(status: string, sequence = 0, listing = listedHome) {
  return {
    id: `30000000-0000-4000-8000-000000001${String(sequence).padStart(3, "0")}`,
    listing_id: listing,
    status,
    created_at: "2026-12-07T22:01:00+00:00",
    updated_at:
      status === "new"
        ? "2026-12-07T22:01:00+00:00"
        : "2026-12-09T08:45:00+00:00",
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  getUser.mockResolvedValue({
    data: { user: { id: actor, email: "renter@example.test" } },
    error: null,
  });
  const profile = {
    data: {
      full_name: "Renter",
      email: "renter@example.test",
      avatar_url: null,
    },
  };
  profileSelect.mockReturnValue({
    eq: () => ({
      maybeSingle: async () => profile,
      single: async () => profile,
    }),
  });
  historySelect.mockReturnValue({ eq: historyScope });
  historyScope.mockReturnValue({ order, limit: anyApplications, eq: decisionScope });
  decisionScope.mockReturnValue({ limit: decisionLimit });
  decisionLimit.mockResolvedValue({ data: [], error: null });
  order.mockReturnValue({ order, range });
  range.mockResolvedValue({ data: [], error: null });
  listingSelect.mockReturnValue({ eq: listingAvailability });
  listingAvailability.mockReturnValue({ in: listingIds });
  listingIds.mockResolvedValue({
    data: [{ id: listedHome, title: "Cedar Court" }],
    error: null,
  });
  anyApplications.mockResolvedValue({ data: [] });
  homes.mockResolvedValue({ data: [] });
  jest.mocked(getCachedRoles).mockResolvedValue({ roles: [], error: null });
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser },
    from: (table: string) => {
      if (table === "profiles") return { select: profileSelect };
      if (table === "tenant_self") return { select: () => ({ limit: homes }) };
      if (table === "rental_applications") return { select: historySelect };
      if (table === "listings_public") return { select: listingSelect };
      if (table === "booking_messages") {
        const unread = { eq: () => unread, neq: async () => ({ count: 0 }) };
        return { select: () => unread };
      }
      throw new Error(`Unexpected relation ${table}`);
    },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
});

it("redirects a signed-out viewer to sign in with the history page preserved", async () => {
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  await expect(
    ApplicationsPage({ searchParams: Promise.resolve({ page: "2" }) }),
  ).rejects.toThrow("/login?redirectTo=%2Fdashboard%2Fapplications%3Fpage%3D2");
  expect(historySelect).not.toHaveBeenCalled();
});

it("preserves the selected application across sign-in", async () => {
  const { id } = application("approved", 62);
  getUser.mockResolvedValue({ data: { user: null }, error: null });

  await expect(
    ApplicationsPage({ searchParams: Promise.resolve({ application: id }) }),
  ).rejects.toThrow(`/login?redirectTo=%2Fdashboard%2Fapplications%3Fapplication%3D${id}`);
  expect(historySelect).not.toHaveBeenCalled();
});

it("opens an older decision by exact ID within the applicant's own records", async () => {
  const selected = application("approved", 62);
  decisionLimit.mockResolvedValue({ data: [selected], error: null });

  render(await ApplicationsPage({
    searchParams: Promise.resolve({ application: selected.id, page: "4" }),
  }));

  expect(historyScope).toHaveBeenCalledWith("applicant_id", actor);
  expect(decisionScope).toHaveBeenCalledWith("id", selected.id);
  expect(decisionLimit).toHaveBeenCalledWith(1);
  expect(range).not.toHaveBeenCalled();
  expect(screen.getByText("Approved", { selector: "p" })).toBeVisible();
  expect(screen.getByRole("link", { name: "All applications" })).toHaveAttribute("href", "/dashboard/applications");
  expect(screen.queryByRole("navigation", { name: "Application history pages" })).toBeNull();
});

it("presents unavailable and ambiguous links without showing a different application", async () => {
  const { id } = application("rejected", 62);
  const targeted = render(await ApplicationsPage({ searchParams: Promise.resolve({ application: id }) }));
  expect(screen.getByRole("heading", { name: "This application is unavailable" })).toBeVisible();
  expect(range).not.toHaveBeenCalled();
  targeted.unmount();
  decisionScope.mockClear();

  render(await ApplicationsPage({ searchParams: Promise.resolve({ application: [id, id] }) }));
  expect(screen.getByRole("heading", { name: "This application is unavailable" })).toBeVisible();
  expect(decisionScope).not.toHaveBeenCalled();
  expect(range).not.toHaveBeenCalled();
});

it("reads the signed-in renter's minimum fields and gives each decision its own label", async () => {
  range.mockResolvedValue({
    data: [
      "new",
      "reviewing",
      "shortlisted",
      "approved",
      "rejected",
      "withdrawn",
    ].map((status, index) =>
      application(status, index, index === 5 ? unavailableHome : listedHome),
    ),
    error: null,
  });
  render(await ApplicationsPage({}));
  expect(historySelect).toHaveBeenCalledWith(
    "id,listing_id,status,created_at,updated_at",
  );
  expect(historyScope).toHaveBeenCalledWith("applicant_id", actor);
  expect(order.mock.calls).toEqual([
    ["created_at", { ascending: false }],
    ["id", { ascending: false }],
  ]);
  expect(listingSelect).toHaveBeenCalledWith("id,title");
  expect(listingAvailability).toHaveBeenCalledWith("status", "active");
  expect(listingIds).toHaveBeenCalledWith("id", [listedHome, unavailableHome]);
  const cards = screen.getAllByRole("listitem");
  [
    "Sent",
    "In review",
    "Shortlisted",
    "Approved",
    "Declined",
    "Withdrawn",
  ].forEach((label, index) => {
    expect(
      within(cards[index]).getByText(label, { selector: "p" }),
    ).toBeVisible();
  });
  expect(cards[0]).toHaveAttribute(
    "id",
    `application-${application("new").id}`,
  );
  expect(within(cards[0]).getByText(/8 Dec 2026/)).toBeVisible();
  expect(within(cards[1]).getByText("Last updated")).toBeVisible();
  expect(
    within(cards[3]).getByText(/agree on the lease and move-in details/),
  ).toBeVisible();
  expect(
    within(cards[4]).queryByRole("button", { name: "Withdraw application" }),
  ).toBeNull();
  expect(
    within(cards[5]).getByRole("heading", { name: "Listing unavailable" }),
  ).toBeVisible();
  expect(
    within(cards[5]).queryByRole("link", { name: "View listing" }),
  ).toBeNull();
});

it("shows 20 records from a bounded, stable query and offers both directions of history", async () => {
  range.mockResolvedValue({
    data: Array.from({ length: 21 }, (_, index) =>
      application("withdrawn", index),
    ),
    error: null,
  });
  render(
    await ApplicationsPage({ searchParams: Promise.resolve({ page: "2" }) }),
  );
  expect(range).toHaveBeenCalledWith(20, 40);
  expect(screen.getAllByRole("listitem")).toHaveLength(20);
  expect(
    screen.getByRole("link", { name: "Newer applications" }),
  ).toHaveAttribute("href", "/dashboard/applications");
  expect(
    screen.getByRole("link", { name: "Older applications" }),
  ).toHaveAttribute("href", "/dashboard/applications?page=3");
});

it("distinguishes truly empty history from an unavailable query", async () => {
  const rendered = render(await ApplicationsPage({}));
  expect(
    screen.getByRole("heading", { name: "No applications yet" }),
  ).toBeVisible();
  expect(listingSelect).not.toHaveBeenCalled();
  rendered.unmount();
  range.mockResolvedValue({ data: null, error: { code: "PGRST205" } });
  render(await ApplicationsPage({}));
  expect(
    screen.getByRole("heading", { name: "We couldn’t load your applications" }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(screen.queryByText("No applications yet")).toBeNull();
});

it("keeps the application status accessible if listing details fail", async () => {
  range.mockResolvedValue({ data: [application("reviewing")], error: null });
  listingIds.mockResolvedValue({ data: null, error: { code: "PGRST000" } });
  render(await ApplicationsPage({}));
  expect(screen.getByText("We couldn’t load the listing names.")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Rental listing" })).toBeVisible();
  expect(screen.getByText("In review")).toBeVisible();
});

it("keeps cancel safe, then reports the confirmed withdrawal with accessible feedback", async () => {
  const row = application("approved");
  range.mockResolvedValue({ data: [row], error: null });
  jest.mocked(withdrawApplication).mockResolvedValue({ withdrawn: true });
  render(await ApplicationsPage({}));
  fireEvent.click(screen.getByRole("button", { name: "Withdraw application" }));
  const keep = screen.getByRole("button", { name: "Keep application" });
  expect(keep).toHaveFocus();
  fireEvent.click(keep);
  const open = screen.getByRole("button", { name: "Withdraw application" });
  expect(open).toHaveFocus();
  expect(withdrawApplication).not.toHaveBeenCalled();
  fireEvent.click(open);
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Confirm withdrawal" })),
  );
  const result = screen.getByText("Application withdrawn.");
  expect(result).toHaveFocus();
  expect(result).toHaveAttribute("role", "status");
  expect(withdrawApplication).toHaveBeenCalledWith(
    row.id,
    "approved",
    {},
    expect.any(FormData),
  );
});

it("shows a refresh path for a changed application without claiming a withdrawal", async () => {
  range.mockResolvedValue({ data: [application("new")], error: null });
  jest
    .mocked(withdrawApplication)
    .mockResolvedValue({
      reason: "changed",
      error: "Check its latest status.",
    });
  render(await ApplicationsPage({}));
  fireEvent.click(screen.getByRole("button", { name: "Withdraw application" }));
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Confirm withdrawal" })),
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Check its latest status.",
  );
  expect(
    screen.getByRole("button", { name: "Check latest status" }),
  ).toBeVisible();
  expect(screen.queryByText("Application withdrawn.")).toBeNull();
});

it("routes a roleless applicant back to history and preserves an existing home as the first destination", async () => {
  anyApplications.mockResolvedValue({ data: [{ id: application("new").id }] });
  await expect(
    DashboardPage({ searchParams: Promise.resolve({}) }),
  ).rejects.toThrow("/dashboard/applications");
  expect(historyScope).toHaveBeenCalledWith("applicant_id", actor);
  historyScope.mockClear();
  homes.mockResolvedValue({ data: [{ id: existingHome }] });
  await expect(
    DashboardPage({ searchParams: Promise.resolve({}) }),
  ).rejects.toThrow("/dashboard/rent");
  expect(historyScope).not.toHaveBeenCalled();
});
