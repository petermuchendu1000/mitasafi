import { render, screen, within } from "@testing-library/react";
import { redirect } from "next/navigation";
import { listAdminDisputes } from "@/lib/services/admin-disputes";
import AdminDisputesPage from "../page";
import {
  disputeQueueHref,
  readDisputeQueueView,
  type DisputeQueueParams,
} from "../queue-view";

jest.mock("@/lib/services/admin-disputes", () => ({
  listAdminDisputes: jest.fn(),
}));
jest.mock("next/navigation", () => ({
  redirect: jest.fn(() => {
    throw new Error("redirect");
  }),
}));

const list = jest.mocked(listAdminDisputes);
const caseId = "61a07561-69b9-4b8e-b3dd-e51f207ef453";
const bookingId = "2121d838-2328-4704-a560-eefb2210d815";

function load(params: DisputeQueueParams = {}) {
  return AdminDisputesPage({ searchParams: Promise.resolve(params) });
}

beforeEach(() => {
  jest.clearAllMocks();
});

it("shows the empty open queue with exact filters", async () => {
  list.mockResolvedValue({ data: [], total: 0, error: null });
  render(await load());

  expect(list).toHaveBeenCalledWith({
    status: "active",
    priority: "all",
    page: 1,
    pageSize: 20,
  });
  expect(
    screen.getByRole("heading", { name: "No open disputes" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Open cases" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

it("preserves validated queue state through the case link and pagination", async () => {
  list.mockResolvedValue({
    data: [
      {
        id: caseId,
        bookingId,
        bookingStatus: "disputed",
        serviceName: "Kitchen pipe repair",
        customerName: "Sam Kariuki",
        providerName: "Town Plumbing",
        disputeType: "safety",
        severity: "high",
        status: "investigating",
        refundStatus: null,
        createdAt: "2026-11-24T10:00:00Z",
      },
    ],
    total: 21,
    error: null,
  });
  const params = {
    status: "investigating",
    priority: "urgent",
    page: "2",
    reference: bookingId,
  };
  render(await load(params));

  const row = screen.getByRole("link", { name: /Safety concern/ });
  expect(within(row).getByText("Safety")).toBeVisible();
  expect(within(row).getByText("Under review")).toBeVisible();
  expect(screen.getByText("21 disputes")).toBeVisible();
  expect(row).toHaveAttribute(
    "href",
    "/admin/disputes/" +
      caseId +
      "?status=investigating&priority=urgent&reference=" +
      bookingId +
      "&page=2",
  );
  expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
    "href",
    "/admin/disputes?status=investigating&priority=urgent&reference=" +
      bookingId,
  );
});

it("shows an invalid ID without loading an unfiltered list", async () => {
  render(await load({ reference: "not-a-reference" }));

  expect(screen.getByRole("alert")).toHaveTextContent(
    "Enter the full booking or case ID.",
  );
  expect(list).not.toHaveBeenCalled();
});

it("offers a retry with the same validated queue state on query failure", async () => {
  list.mockResolvedValue({ data: [], total: 0, error: "Failed to load" });
  render(await load({ status: "resolved", priority: "urgent", page: "3" }));

  expect(
    screen.getByRole("heading", { name: "Couldn’t load disputes" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
    "href",
    "/admin/disputes?status=resolved&priority=urgent&page=3",
  );
  expect(redirect).not.toHaveBeenCalled();
});

it("redirects to the last page after reports leave the queue", async () => {
  list.mockResolvedValue({ data: [], total: 21, error: null });

  await expect(load({ status: "open", page: "4" })).rejects.toThrow("redirect");
  expect(redirect).toHaveBeenCalledWith("/admin/disputes?status=open&page=2");
});

it("rejects duplicated and invalid route params when reconstructing queue links", () => {
  const view = readDisputeQueueView({
    status: ["active", "closed"],
    priority: ["all", "urgent"],
    reference: "external address",
    page: "1e6",
  });

  expect(disputeQueueHref(view)).toBe("/admin/disputes");
});

it("marks a closed case whose booking still needs follow-up", async () => {
  list.mockResolvedValue({
    data: [
      {
        id: caseId,
        bookingId,
        bookingStatus: "disputed",
        serviceName: "Kitchen pipe repair",
        customerName: null,
        providerName: null,
        disputeType: "pricing",
        severity: "medium",
        status: "closed",
        refundStatus: null,
        createdAt: null,
      },
    ],
    total: 1,
    error: null,
  });
  render(await load({ status: "follow-up" }));

  const activeTab = screen.getByRole("link", { name: "Booking follow-up" });
  expect(activeTab).toHaveAttribute("aria-current", "page");
  const row = screen.getByRole("link", { name: /Price or charge/ });
  expect(within(row).getByText("Closed")).toBeVisible();
  expect(within(row).getByText("Booking follow-up")).toBeVisible();
  expect(row).toHaveAttribute(
    "href",
    "/admin/disputes/" + caseId + "?status=follow-up",
  );
});

it.each([
  ["all", "pending", "Refund pending"],
  ["refund-review", "approved", "Refund approved"],
] as const)(
  "shows a %s refund cue and preserves the queue context",
  async (status, refundStatus, cue) => {
    list.mockResolvedValue({
      data: [
        {
          id: caseId,
          bookingId,
          bookingStatus: "resolved",
          serviceName: "Kitchen pipe repair",
          customerName: null,
          providerName: null,
          disputeType: "pricing",
          severity: "medium",
          status: "resolved",
          refundStatus,
          createdAt: null,
        },
      ],
      total: 23,
      error: null,
    });
    render(
      await load({
        status,
        priority: "urgent",
        reference: bookingId,
        page: "2",
      }),
    );

    const row = screen.getByRole("link", { name: /Price or charge/ });
    expect(within(row).getByText(cue)).toBeVisible();
    expect(row).toHaveAttribute(
      "href",
      "/admin/disputes/" +
        caseId +
        "?status=" +
        status +
        "&priority=urgent&reference=" +
        bookingId +
        "&page=2",
    );
    expect(list).toHaveBeenCalledWith({
      status,
      priority: "urgent",
      reference: bookingId,
      page: 2,
      pageSize: 20,
    });
    if (status === "refund-review") {
      expect(
        screen.getByRole("link", { name: "Booking refunds" }),
      ).toHaveAttribute("aria-current", "page");
      expect(screen.getByText("Oldest first")).toBeVisible();
    }
  },
);
