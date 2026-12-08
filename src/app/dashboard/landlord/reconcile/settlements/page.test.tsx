import { fireEvent, render, screen, within } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import {
  rentSettlementMonth,
  rentSettlementPath,
} from "@/lib/landlord/rent-settlements";
import { createAdminClient } from "@/lib/supabase/admin";
import LandlordRentSettlements from "./page";

jest.mock("next/navigation", () => ({
  redirect: (target: string) => {
    throw new Error(`Redirect to ${target}`);
  },
}));
jest.mock("@/components/landing/home-font", () => ({
  homeFont: { variable: "font" },
}));
jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: jest.fn(),
  getCachedRoles: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const landlord = "30000000-0000-4000-8000-000000000001";
const attempt = "30000000-0000-4000-8000-000000000002";
const entry = "30000000-0000-4000-8000-000000000003";
const rpc = jest.fn();
const response = {
  month: "2026-12-01",
  totals: {
    payments: 51,
    collected: 10200.25,
    bank_matches: 5,
    bank_amount: 1500,
    paybill_matches: 4,
    paybill_amount: 1200,
    needs_attention: 1,
  },
  sources: { bank: 1, paybill: 1 },
  feed: {
    bank_matched: 3,
    bank_matched_amount: 1350,
    paybill_matched: 8,
    paybill_matched_amount: 2400,
    unmatched: 2,
  },
  snapshot: {
    closed_at: "2026-12-31T21:05:00Z",
    payments: 50,
    collected: 10000,
  },
  rows: [
    {
      attempt_id: attempt,
      paid_on: "2026-12-31",
      period: "2026-11",
      amount: 875.25,
      receipt: "RCP001TEST",
      currency: "KES",
      bank_posted_on: "2027-01-02",
      paybill_posted_on: null,
      needs_attention: true,
    },
  ],
  exceptions: [
    {
      entry_id: entry,
      posted_on: "2026-12-24",
      amount: 420,
      currency: "KES",
      source_kind: "bank",
      reason: "amount_mismatch",
    },
  ],
  count: 51,
};

function show(month: string | string[] = "2026-12", page?: string) {
  return LandlordRentSettlements({
    searchParams: Promise.resolve({ month, page }),
  });
}

beforeAll(() => {
  // The server uses Node's native timeout; jsdom 20 has no equivalent method.
  Object.defineProperty(window.AbortSignal, "timeout", {
    configurable: true,
    value: () => new AbortController().signal,
  });
});

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers().setSystemTime(new Date("2026-12-31T21:10:00Z"));
  jest.mocked(getCachedUser).mockResolvedValue({
    user: { id: landlord },
    error: null,
  } as Awaited<ReturnType<typeof getCachedUser>>);
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: false }],
    error: null,
  });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockImplementation(() => ({
    abortSignal: async () => ({ data: response, error: null }),
  }));
});

afterEach(() => jest.useRealTimers());

test("uses independent dates and totals for verified rent and statement postings", async () => {
  render(await show());
  expect(rpc).toHaveBeenCalledWith("get_landlord_rent_settlements", {
    p_actor_id: landlord,
    p_month: "2026-12-01",
    p_limit: 25,
    p_offset: 0,
  });
  const summary = within(screen.getByRole("region", { name: "December 2026" }));
  expect(summary.getByText("KES 10,200.25")).toBeVisible();
  expect(summary.getByText("51 payments by payment date")).toBeVisible();
  expect(summary.getByText("KES 1,350")).toBeVisible();
  expect(summary.getByText("KES 2,400")).toBeVisible();
  expect(summary.queryByText("KES 1,500")).not.toBeInTheDocument();
  expect(summary.queryByText("KES 1,200")).not.toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "View receipt RCP001TEST" }),
  ).toHaveAttribute("href", `/api/payments/rent/receipts/${attempt}`);
  expect(
    screen.getByRole("region", { name: "Verified payments" }),
  ).toHaveTextContent("Paid 31 Dec 2026 · November 2026 rent");
  expect(
    screen.getByRole("region", { name: "Verified payments" }),
  ).toHaveTextContent("Bank · Posted 2 Jan 2027");
  expect(
    screen.getByRole("region", { name: "Needs attention" }),
  ).toHaveTextContent("Amount differs from the payment receipt");
  expect(
    screen.getByRole("region", { name: "Needs attention" }),
  ).toHaveTextContent("2 unmatched statement entries");
  expect(
    screen.getByRole("link", { name: "View verified payments" }),
  ).toHaveAttribute("href", "#settlement-payments");
  expect(
    screen.getByRole("region", { name: "Verified payments" }),
  ).toHaveAttribute("id", "settlement-payments");
  expect(
    screen.getByRole("region", { name: "Month snapshot" }),
  ).toHaveTextContent("Saved 1 Jan 2027");
  expect(
    screen.getByRole("region", { name: "Month snapshot" }),
  ).toHaveTextContent("Changes since snapshot · +KES 200.25 · +1 payment");
  expect(screen.getByRole("link", { name: "Export CSV" })).toHaveAttribute(
    "href",
    `${rentSettlementPath}/export?month=2026-12`,
  );
});

test("keeps pagination on an explicitly selected month", async () => {
  render(await show("2026-12", "2"));
  expect(rpc).toHaveBeenCalledWith("get_landlord_rent_settlements", {
    p_actor_id: landlord,
    p_month: "2026-12-01",
    p_limit: 25,
    p_offset: 25,
  });
  expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
    "href",
    `${rentSettlementPath}?month=2026-12#settlement-payments`,
  );
  expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
    "href",
    `${rentSettlementPath}?month=2026-12&page=3#settlement-payments`,
  );
  expect(screen.getByLabelText("Month")).toHaveValue("2026-12");
  fireEvent.change(screen.getByLabelText("Month"), {
    target: { value: "2026-11" },
  });
  expect(screen.getByLabelText("Month")).toHaveValue("2026-11");
});

test("reports a conflicting statement even when it already has a receipt link", async () => {
  rpc.mockImplementationOnce(() => ({
    abortSignal: async () => ({
      data: {
        ...response,
        totals: { ...response.totals, needs_attention: 0 },
        feed: { ...response.feed, unmatched: 0, exceptions: 1 },
        exceptions: [
          { ...response.exceptions[0], reason: "provider_id_conflict" },
        ],
      },
      error: null,
    }),
  }));
  render(await show());
  const review = within(
    screen.getByRole("region", { name: "Needs attention" }),
  );
  expect(
    review.getByText("The statement source sent conflicting details"),
  ).toBeVisible();
  expect(review.getByText(/1 statement entry needs review/)).toBeVisible();
  expect(
    review.queryByRole("link", { name: "View verified payments" }),
  ).not.toBeInTheDocument();
});

test("distinguishes a disconnected feed, an empty feed and a failed load", async () => {
  rpc.mockImplementationOnce(() => ({
    abortSignal: async () => ({
      data: {
        ...response,
        sources: { bank: 0, paybill: 1 },
        feed: {
          bank_matched: 0,
          bank_matched_amount: 0,
          paybill_matched: 0,
          paybill_matched_amount: 0,
          unmatched: 0,
        },
        rows: [],
        exceptions: [],
        count: 0,
        snapshot: null,
      },
      error: null,
    }),
  }));
  const empty = render(await show());
  expect(screen.getByText("Feed not connected")).toBeVisible();
  expect(screen.getByText("No matched entries")).toBeVisible();
  expect(
    screen.getByText("No verified rent payments this month."),
  ).toBeVisible();
  empty.unmount();
  rpc.mockImplementationOnce(() => ({
    abortSignal: async () => ({
      data: null,
      error: { message: "Database diagnostic" },
    }),
  }));
  render(await show());
  expect(
    screen.getByRole("heading", { name: "Couldn’t load rent settlements" }),
  ).toBeVisible();
  expect(screen.queryByText("Database diagnostic")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Export CSV" }),
  ).not.toBeInTheDocument();
});

test("uses the current Nairobi month for an unsafe query and blocks unsigned or unrelated roles", async () => {
  expect(rentSettlementMonth("1999-12", "2027-01")).toBeNull();
  expect(rentSettlementMonth("2027-02", "2027-01")).toBeNull();
  expect(rentSettlementMonth("2027-01", "2027-01")).toBe("2027-01");
  const view = render(await show(["2026-12", "2027-01"], "3"));
  expect(rpc).toHaveBeenLastCalledWith("get_landlord_rent_settlements", {
    p_actor_id: landlord,
    p_month: "2027-01-01",
    p_limit: 25,
    p_offset: 0,
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    "Showing the current month.",
  );
  view.unmount();
  rpc.mockClear();
  jest
    .mocked(getCachedUser)
    .mockResolvedValueOnce({ user: null, error: "not signed in" });
  await expect(show()).rejects.toThrow("/login?redirectTo=");
  jest.mocked(getCachedRoles).mockResolvedValueOnce({
    roles: [{ role: "service_provider", isVerified: false }],
    error: null,
  });
  await expect(show()).rejects.toThrow("Redirect to /dashboard");
  expect(rpc).not.toHaveBeenCalled();
});
