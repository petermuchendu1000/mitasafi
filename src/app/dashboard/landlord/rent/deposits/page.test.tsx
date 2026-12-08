import { render, screen, within } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import LandlordSecurityDeposits from "./page";

jest.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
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

const actor = "30000000-0000-4000-8000-000000000001";
const lease = "30000000-0000-4000-8000-00000000000a";
const historic = "30000000-0000-4000-8000-000000000004";
const verified = {
  lease_id: lease,
  unit_label: "Acacia Court · Unit A8",
  amount: 18000.25,
  currency: "KES",
  status: "held",
  held: 18000.25,
  refunded: 0,
  receipt: "MPS1293W8Q",
  paid_on: "2026-12-08",
  can_pay: false,
  needs_review: false,
};
const prior = {
  ...verified,
  lease_id: historic,
  unit_label: "Tamarind Court · Unit C4",
  currency: "USD",
  amount: 750,
  status: "partially_refunded",
  held: 300,
  refunded: 450,
  receipt: null,
  paid_on: null,
};

const rpc = jest.fn();
const respond = jest.fn();
const page = (query: { page?: string; lease?: string | string[] } = {}) =>
  LandlordSecurityDeposits({ searchParams: Promise.resolve(query) });

beforeAll(() => {
  Object.defineProperty(window.AbortSignal, "timeout", {
    configurable: true,
    value: () => new AbortController().signal,
  });
});

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: { id: actor }, error: null } as Awaited<
      ReturnType<typeof getCachedUser>
    >);
  jest
    .mocked(getCachedRoles)
    .mockResolvedValue({
      roles: [{ role: "landlord", isVerified: true }],
      error: null,
    });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal: respond });
});

test("keeps receipts and legacy refunds distinct, with separate totals for each currency", async () => {
  respond.mockResolvedValue({
    data: {
      count: 2,
      rows: [verified, prior],
      held_totals: [
        { currency: "KES", held: 18000.25 },
        { currency: "USD", held: 300 },
      ],
    },
    error: null,
  });
  render(await page());

  const totals = within(screen.getByRole("region", { name: "Deposits held" }));
  expect(totals.getByText("KES 18,000.25")).toBeVisible();
  expect(totals.getByText("USD 300")).toBeVisible();
  const records = within(
    screen.getByRole("region", { name: "Deposit records" }),
  );
  expect(records.getByText("Held by landlord")).toBeVisible();
  expect(records.getByText("Partly refunded")).toBeVisible();
  expect(records.getByText("Previously refunded")).toBeVisible();
  expect(records.getByText("Recorded by landlord")).toBeVisible();
  expect(records.getAllByRole("link", { name: /View receipt/ })).toHaveLength(
    1,
  );
  expect(
    records.getByRole("link", { name: /View receipt for Acacia/ }),
  ).toHaveAttribute("href", `/api/payments/deposits/receipts/${lease}`);
});

test("sends the landlord and lease scope to the server and carries it between pages", async () => {
  respond.mockResolvedValue({
    data: {
      count: 1,
      rows: [],
      held_totals: [{ currency: "KES", held: 18000.25 }],
    },
    error: null,
  });
  render(await page({ lease: lease.toUpperCase(), page: "2" }));

  expect(rpc).toHaveBeenCalledWith("get_lease_deposits", {
    p_actor_id: actor,
    p_side: "landlord",
    p_offset: 25,
    p_lease_id: lease,
  });
  expect(screen.getByText("No deposit records on this page.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
    "href",
    `/dashboard/landlord/rent/deposits?lease=${lease}#deposit-records`,
  );
  expect(screen.getByRole("link", { name: "All deposits" })).toHaveAttribute(
    "href",
    "/dashboard/landlord/rent/deposits",
  );
});

test("offers a status follow-up without another payment action or a receipt", async () => {
  const review = {
    ...verified,
    status: "review",
    currency: null,
    held: 0,
    receipt: null,
    paid_on: null,
    needs_review: true,
  };
  respond.mockResolvedValue({
    data: { count: 1, rows: [review] },
    error: null,
  });
  render(await page());

  expect(screen.getByText("Payment needs review")).toBeVisible();
  expect(screen.getByText("Currency unavailable")).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Get payment help" }),
  ).toHaveAttribute("href", "/dashboard/landlord/help");
  expect(
    screen.queryByRole("link", { name: /View receipt/ }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

test("does not widen a malformed or foreign lease scope and reports data errors separately", async () => {
  const view = render(await page({ lease: [lease, historic] }));
  expect(
    screen.getByRole("heading", { name: "Lease unavailable" }),
  ).toBeVisible();
  expect(rpc).not.toHaveBeenCalled();

  respond.mockResolvedValueOnce({ data: null, error: null });
  view.rerender(await page({ lease: historic }));
  expect(
    screen.getByRole("heading", { name: "Lease unavailable" }),
  ).toBeVisible();
  expect(rpc).toHaveBeenCalledTimes(1);

  respond.mockResolvedValueOnce({
    data: null,
    error: { message: "Unavailable" },
  });
  view.rerender(await page({ lease }));
  expect(
    screen.getByRole("heading", { name: "Couldn’t load security deposits" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
    "href",
    `/dashboard/landlord/rent/deposits?lease=${lease}`,
  );
});
