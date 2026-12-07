import { render, screen, within } from "@testing-library/react";
import { redirect } from "next/navigation";
import {
  listAdminPayments,
  type AdminPaymentQueueItem,
} from "@/lib/services/admin-payments";
import { sanitizeRedirectUrl } from "@/lib/security/url-sanitizer";
import AdminPaymentsPage from "../page";
import {
  paymentQueueHref,
  readPaymentQueueView,
  type PaymentQueueParams,
} from "../queue-view";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/services/admin-payments", () => ({
  ...jest.requireActual("@/lib/services/admin-payments"),
  listAdminPayments: jest.fn(),
}));
jest.mock("next/navigation", () => ({
  redirect: jest.fn(() => {
    throw new Error("redirect");
  }),
}));

const list = jest.mocked(listAdminPayments);
const id = "61a07561-69b9-4b8e-b3dd-e51f207ef453";
const checkout = "ws_CO_12345";
const fixture: AdminPaymentQueueItem = {
  id,
  amount: 1250,
  currency: "KES",
  paymentStatus: "completed",
  createdAt: "2026-12-06T08:00:00Z",
  receipt: "RDA44BC2F9",
  checkoutReference: checkout,
  serviceName: "Kitchen pipe repair",
  providerName: "Town Plumbing",
  isStale: false,
  amountMismatch: false,
  bookingOutOfSync: true,
  needsReview: true,
  reviewedAt: null,
};

function load(params: PaymentQueueParams = {}) {
  return AdminPaymentsPage({ searchParams: Promise.resolve(params) });
}

beforeEach(() => {
  jest.clearAllMocks();
});

it("defaults to the exception queue and shows a clear empty state", async () => {
  list.mockResolvedValue({ data: [], total: 0, error: null });
  render(await load());

  expect(list).toHaveBeenCalledWith({
    status: "needs-review",
    page: 1,
    pageSize: 20,
  });
  expect(
    screen.getByRole("heading", { name: "Booking payments" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Needs review" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(
    screen.getByRole("heading", { name: "No payments need review" }),
  ).toBeVisible();
});

it("shows a booking sync exception and keeps queue context through case links", async () => {
  list.mockResolvedValue({ data: [fixture], total: 21, error: null });
  render(
    await load({ status: "booking-sync", reference: checkout, page: "2" }),
  );

  const row = screen.getByRole("link", { name: /KES 1,250/ });
  const url =
    "/admin/payments/" +
    id +
    "?status=booking-sync&reference=" +
    checkout +
    "&page=2";
  expect(within(row).getByText("Booking sync needed")).toBeVisible();
  expect(within(row).getByText("Completed")).toBeVisible();
  expect(row).toHaveAttribute("href", url);
  expect(sanitizeRedirectUrl(url)).toBe(url);
  expect(screen.getByText("21 payments")).toBeVisible();
  expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
    "href",
    "/admin/payments?status=booking-sync&reference=" + checkout,
  );
});

it("shows the decision date for historical reviewed payments", async () => {
  const reviewedAt = "2026-12-07T10:05:00Z";
  list.mockResolvedValue({
    data: [
      { ...fixture, needsReview: false, bookingOutOfSync: false, reviewedAt },
    ],
    total: 1,
    error: null,
  });
  render(await load({ status: "reviewed" }));

  const row = screen.getByRole("link", { name: /KES 1,250/ });
  expect(within(row).getByText("Reviewed")).toBeVisible();
  expect(row.querySelector("time")).toHaveAttribute("datetime", reviewedAt);
});

it("rejects invalid exact references without querying all payment rows", async () => {
  render(await load({ reference: "x),amount.gt.0" }));

  expect(screen.getByRole("alert")).toHaveTextContent(
    "Use letters, numbers, hyphens or underscores.",
  );
  expect(list).not.toHaveBeenCalled();
});

it("keeps the reference when broadening an empty filtered search", async () => {
  list.mockResolvedValue({ data: [], total: 0, error: null });
  render(await load({ status: "stale", reference: checkout }));

  expect(
    screen.getByRole("heading", { name: "No matching payments" }),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Search all payments" }),
  ).toHaveAttribute("href", "/admin/payments?status=all&reference=" + checkout);
});

it("preserves the queue on retry and redirects out of range after changes", async () => {
  const params = { status: "mismatch", reference: checkout, page: "3" };
  list.mockResolvedValue({ data: [], total: 0, error: "Unavailable" });
  render(await load(params));

  expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
    "href",
    "/admin/payments?status=mismatch&reference=" + checkout + "&page=3",
  );
  list.mockResolvedValue({ data: [], total: 21, error: null });
  await expect(load(params)).rejects.toThrow("redirect");
  expect(redirect).toHaveBeenCalledWith(
    "/admin/payments?status=mismatch&reference=" + checkout + "&page=2",
  );
});

it("falls back to the default when route context has invalid or duplicated values", () => {
  const view = readPaymentQueueView({
    status: ["all", "pending"],
    reference: ["A1", "A2"],
    page: "1e6",
  });

  expect(paymentQueueHref(view)).toBe("/admin/payments");
});
