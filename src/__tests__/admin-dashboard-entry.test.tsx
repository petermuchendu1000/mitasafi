import { render, screen, within } from "@testing-library/react";
import AdminDashboardPage from "@/app/admin/page";
import { requireAdmin } from "@/lib/identity/require-admin";
import { getVerificationQueue } from "@/lib/services/admin-verification";
import { getPendingReviewReportCount } from "@/lib/services/review-moderation";

jest.mock("@/lib/identity/require-admin");
jest.mock("@/lib/services/admin-verification", () => ({
  getVerificationQueue: jest.fn(),
}));

jest.mock("@/lib/services/review-moderation", () => ({
  getPendingReviewReportCount: jest.fn(),
}));

const gate = jest.mocked(requireAdmin);
const queue = jest.mocked(getVerificationQueue);
const reportCount = jest.mocked(getPendingReviewReportCount);

beforeEach(() => {
  jest.resetAllMocks();
  gate.mockResolvedValue({ userId: "admin-id", error: null });
  reportCount.mockResolvedValue(3);
});

it("authorizes the dashboard before reading verification submissions", async () => {
  gate.mockResolvedValue({ userId: null, error: "Admin access required." });

  expect(await AdminDashboardPage()).toBeNull();
  expect(queue).not.toHaveBeenCalled();
  expect(reportCount).not.toHaveBeenCalled();
});

it("shows the actual pending count and links to the next cases and their queue", async () => {
  queue.mockResolvedValue({
    data: [
      {
        providerId: "case-1",
        providerName: "Juja Home Care",
        businessType: "company",
        reviewStatus: "pending",
        pendingCount: 2,
        submittedAt: "2026-12-01T09:00:00Z",
      },
      {
        providerId: "case-2",
        providerName: "Sam’s repairs",
        businessType: "individual",
        reviewStatus: "pending",
        pendingCount: null,
        submittedAt: "2026-12-01T11:00:00Z",
      },
    ],
    pagination: { total: 22, totalPages: 5 },
  });
  render(await AdminDashboardPage());

  expect(queue).toHaveBeenCalledWith(1, 5, "pending");
  const overview = screen.getByRole("region", {
    name: "Provider verification",
  });
  expect(within(overview).getByText("22")).toBeVisible();
  expect(within(overview).getByText("awaiting review")).toBeVisible();
  expect(
    within(overview).getByRole("link", { name: "Open verification queue" }),
  ).toHaveAttribute("href", "/admin/verifications");
  expect(
    within(overview).getByRole("link", { name: "Corrections requested" }),
  ).toHaveAttribute("href", "/admin/verifications?filter=rejected");

  const reviews = screen.getByRole("region", { name: "Review moderation" });
  expect(within(reviews).getByText("3")).toBeVisible();
  expect(
    within(reviews).getByRole("link", { name: "Open review reports" }),
  ).toHaveAttribute("href", "/admin/reviews");

  const providers = screen.getByRole("region", { name: "Provider management" });
  expect(
    within(providers).getByRole("link", { name: "Manage providers" }),
  ).toHaveAttribute("href", "/admin/providers");

  const catalog = screen.getByRole("region", { name: "Service catalog" });
  expect(
    within(catalog).getByRole("link", { name: "Manage catalog" }),
  ).toHaveAttribute("href", "/admin/services");

  const list = screen.getByRole("list", { name: "Pending verification cases" });
  const cases = within(list).getAllByRole("link");
  expect(cases.map((row) => row.getAttribute("href"))).toEqual([
    "/admin/verifications/case-1",
    "/admin/verifications/case-2",
  ]);
  expect(cases[0]).toHaveTextContent("Registered business · 2 documents");
  expect(cases[1]).toHaveTextContent("Individual");
  expect(cases[1]).not.toHaveTextContent("0 documents");
});

it("shows a truthful empty state when no cases are pending", async () => {
  queue.mockResolvedValue({
    data: [],
    pagination: { total: 0, totalPages: 0 },
  });
  render(await AdminDashboardPage());

  expect(screen.getByText("0")).toBeVisible();
  expect(screen.getByText("No submissions need review")).toBeVisible();
  expect(
    screen.queryByRole("list", { name: "Pending verification cases" }),
  ).toBeNull();
});

it("shows a retry without presenting an outage as a zero-case count", async () => {
  queue.mockResolvedValue({
    data: [],
    error: true,
    pagination: { total: 0, totalPages: 0 },
  });
  reportCount.mockResolvedValue(null);
  render(await AdminDashboardPage());

  expect(screen.queryByText("reports awaiting review")).toBeNull();
  expect(screen.getByText("Couldn’t load submissions")).toBeVisible();
  expect(screen.queryByText("awaiting review")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Try again" }).closest("form"),
  ).toHaveAttribute("action", "/admin");
});
