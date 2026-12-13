import { render, screen, within } from "@testing-library/react";
import AdminDashboardPage from "@/app/admin/page";
import { getAdminOverview } from "@/lib/services/admin-overview";

jest.mock("@/lib/services/admin-overview", () => ({
  getAdminOverview: jest.fn(),
}));

const loadOverview = jest.mocked(getAdminOverview);
const complete = {
  kind: "authorized",
  verification: {
    count: 22,
    href: "/admin/verifications",
    cases: [
      {
        providerId: "case-1",
        providerName: "Juja Home Care",
        businessType: "company",
        pendingCount: 2,
        submittedAt: "2026-12-01T09:00:00Z",
        href: "/admin/verifications/case-1",
      },
      {
        providerId: "case-2",
        providerName: "Sam’s repairs",
        businessType: "individual",
        pendingCount: null,
        submittedAt: "2026-12-01T11:00:00Z",
        href: "/admin/verifications/case-2",
      },
    ],
  },
  disputes: { count: 7, href: "/admin/disputes" },
  reviews: { count: 3, href: "/admin/reviews" },
  privacy: { count: 5, href: "/admin/privacy" },
  payouts: { count: 12, href: "/admin/payouts?status=review" },
} as const;

function populated() {
  return {
    ...complete,
    verification: {
      ...complete.verification,
      cases: [...complete.verification.cases],
    },
  };
}

beforeEach(() => {
  loadOverview.mockReset();
});

it("withholds the entire dashboard when the admin overview gate denies access", async () => {
  loadOverview.mockResolvedValue({ kind: "denied" });

  expect(await AdminDashboardPage()).toBeNull();
});

it("places four real queue totals and their destinations together", async () => {
  loadOverview.mockResolvedValue(populated());
  render(await AdminDashboardPage());

  expect(
    screen.getByRole("heading", { name: "Admin dashboard" }),
  ).toBeVisible();
  const queues = within(screen.getByRole("region", { name: "Open queues" }));
  const links = [
    ["Provider verification", "22", "/admin/verifications"],
    ["Booking disputes", "7", "/admin/disputes"],
    ["Review reports", "3", "/admin/reviews"],
    ["Privacy requests", "5", "/admin/privacy"],
  ];
  for (const [label, count, href] of links) {
    const tile = queues.getByRole("link", { name: new RegExp(label) });
    expect(tile).toHaveAttribute("href", href);
    expect(within(tile).getByText(count)).toBeVisible();
  }
  expect(queues.getByRole("link", { name: "View analytics" })).toHaveAttribute(
    "href",
    "/admin/analytics",
  );
});

it("searches the full user directory and links to exact verification cases", async () => {
  loadOverview.mockResolvedValue(populated());
  render(await AdminDashboardPage());

  const search = screen.getByRole("search", { name: "Find a user" });
  expect(search).toHaveAttribute("action", "/admin/users");
  expect(search).toHaveAttribute("method", "get");
  expect(
    within(search).getByRole("searchbox", { name: "Find a user" }),
  ).toHaveAttribute("name", "q");
  expect(
    within(search).getByRole("button", { name: "Search users" }),
  ).toBeEnabled();
  expect(
    within(search).getByRole("link", { name: "Open user directory" }),
  ).toHaveAttribute("href", "/admin/users");

  const work = within(screen.getByRole("region", { name: "Next to review" }));
  expect(
    work.getByRole("link", { name: "Open verification queue" }),
  ).toHaveAttribute("href", "/admin/verifications");
  expect(
    work.getByRole("link", { name: "Corrections requested" }),
  ).toHaveAttribute("href", "/admin/verifications?filter=rejected");
  const cases = within(
    work.getByRole("list", { name: "Pending verification cases" }),
  ).getAllByRole("link");
  expect(cases.map((row) => row.getAttribute("href"))).toEqual([
    "/admin/verifications/case-1",
    "/admin/verifications/case-2",
  ]);
  expect(cases[0]).toHaveTextContent("Registered business · 2 documents");
  expect(cases[1]).toHaveTextContent("Individual");
  expect(cases[1]).not.toHaveTextContent("0 documents");
});

it("keeps operational destinations available in compact navigation groups", async () => {
  loadOverview.mockResolvedValue(populated());
  render(await AdminDashboardPage());

  const shortcuts = within(
    screen.getByRole("navigation", { name: "Quick access" }),
  );
  expect(
    shortcuts.getByRole("link", {
      name: /Provider payouts 12 flagged for review/i,
    }),
  ).toHaveAttribute("href", "/admin/payouts?status=review");
  expect(
    shortcuts.getByRole("link", { name: /Contact review/ }),
  ).toHaveAttribute("href", "/admin/contact-review");
  expect(shortcuts.getByRole("link", { name: /Social posts/ })).toHaveAttribute(
    "href",
    "/admin/social-posts",
  );
  expect(shortcuts.getByRole("link", { name: /Audit log/ })).toHaveAttribute(
    "href",
    "/admin/audit",
  );
  const tools = within(
    screen.getByRole("navigation", { name: "Management tools" }),
  );
  expect(
    tools.getByRole("link", { name: "Provider management" }),
  ).toHaveAttribute("href", "/admin/providers");
  expect(tools.getByRole("link", { name: "Service catalog" })).toHaveAttribute(
    "href",
    "/admin/services",
  );
  expect(tools.getByRole("link", { name: "Deposit refunds" })).toHaveAttribute(
    "href",
    "/admin/deposit-refund-evidence",
  );
});

it("preserves an actual zero and reports a bounded count as a lower bound", async () => {
  loadOverview.mockResolvedValue({
    ...populated(),
    verification: { ...complete.verification, count: 0, cases: [] },
    privacy: { ...complete.privacy, count: 25, isMinimum: true },
  });
  render(await AdminDashboardPage());

  expect(screen.getByText("0")).toBeVisible();
  expect(screen.getByText("25+")).toBeVisible();
  expect(screen.getByText("No submissions need review")).toBeVisible();
  expect(screen.queryByText("Count unavailable")).not.toBeInTheDocument();
});

it("preserves successful sources and offers a reload during a partial outage", async () => {
  loadOverview.mockResolvedValue({
    ...populated(),
    verification: { ...complete.verification, count: null, cases: null },
    reviews: { ...complete.reviews, count: null },
  });
  render(await AdminDashboardPage());

  expect(screen.getAllByText("Count unavailable")).toHaveLength(2);
  expect(screen.getByText("7")).toBeVisible();
  expect(screen.queryByText("0")).not.toBeInTheDocument();
  expect(screen.getByText("Couldn’t load submissions")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Reload counts" }).closest("form"),
  ).toHaveAttribute("action", "/admin");
});
