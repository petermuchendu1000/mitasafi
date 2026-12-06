import { render, screen, within } from "@testing-library/react";
import { redirect } from "next/navigation";
import { getVerificationQueue } from "@/lib/services/admin-verification";
import VerificationQueuePage from "../page";
import { queueHref, readQueueView, type QueueParams } from "../queue-view";

jest.mock("@/lib/services/admin-verification", () => ({
  getVerificationQueue: jest.fn(),
}));
jest.mock("next/navigation", () => ({
  redirect: jest.fn(() => {
    throw new Error("redirect");
  }),
}));

const getQueue = jest.mocked(getVerificationQueue);
const empty = { data: [], pagination: { total: 0, totalPages: 0 } };

function load(params: QueueParams = {}) {
  return VerificationQueuePage({ searchParams: Promise.resolve(params) });
}

beforeEach(() => {
  jest.clearAllMocks();
});

it("defaults to the review queue when the URL parameters are malformed", () => {
  expect(readQueueView({ filter: ["rejected", "all"], page: "4.5" })).toEqual({
    filter: "pending",
    page: 1,
  });
  expect(readQueueView({ filter: "all", page: "1e6" })).toEqual({
    filter: "all",
    page: 1,
  });
  expect(queueHref("rejected", 3, "provider-id")).toBe(
    "/admin/verifications/provider-id?filter=rejected&page=3",
  );
});

it.each([
  ["pending", "No submissions need review"],
  ["rejected", "No submissions are waiting for corrections"],
  ["all", "No verification submissions yet"],
])("shows an accurate empty state for %s", async (filter, message) => {
  getQueue.mockResolvedValue(empty);
  render(await load({ filter }));
  expect(screen.getByRole("heading", { name: message })).toBeVisible();
});

it("keeps the selected filter in a retry after a failed query", async () => {
  getQueue.mockResolvedValue({ ...empty, error: true });
  render(await load({ filter: "rejected", page: "3" }));
  expect(
    screen.getByRole("heading", { name: "Couldn’t load submissions" }),
  ).toBeVisible();
  const retry = screen.getByRole("button", { name: "Try again" });
  expect(retry.closest("form")).toHaveFormValues({
    filter: "rejected",
    page: "3",
  });
  expect(redirect).not.toHaveBeenCalled();
});

it("links to a case, its filter and page, and accurately labels an approved review", async () => {
  getQueue.mockResolvedValue({
    data: [
      {
        providerName: "Juja Home Care",
        providerId: "provider-id",
        businessType: "company",
        reviewStatus: "approved",
        pendingCount: null,
        submittedAt: "2026-12-06T10:00:00.000Z",
      },
    ],
    pagination: { total: 21, totalPages: 2 },
  });
  render(await load({ filter: "all", page: "2" }));
  expect(getQueue).toHaveBeenCalledWith(2, 20, "all");
  const row = screen.getByRole("link", { name: /Juja Home Care/ });
  expect(row).toHaveAttribute(
    "href",
    "/admin/verifications/provider-id?filter=all&page=2",
  );
  expect(within(row).getByText("Approved")).toBeVisible();
  expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
    "href",
    "/admin/verifications?filter=all",
  );
});

it("returns to the last available page if the queue shrinks", async () => {
  getQueue.mockResolvedValue({
    data: [],
    pagination: { total: 28, totalPages: 2 },
  });
  await expect(load({ filter: "all", page: "3" })).rejects.toThrow("redirect");
  expect(redirect).toHaveBeenCalledWith(
    "/admin/verifications?filter=all&page=2",
  );
});
