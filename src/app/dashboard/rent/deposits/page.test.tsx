import type { ReactNode } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import TenantDeposits from "./page";

const router = { refresh: jest.fn() };
jest.mock("next/navigation", () => ({
  useRouter: () => router,
  redirect: (location: string) => {
    throw new Error(location);
  },
}));
jest.mock("@/components/dashboard/services", () => ({
  CustomerDashboardShell: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
}));
jest.mock("@/components/landing/home-font", () => ({
  homeFont: { variable: "font" },
}));
jest.mock("@/lib/services/dashboard", () => ({
  getCustomerUnreadMessageCount: async () => 0,
}));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const tenant = "1f077a23-4cb6-42f0-b667-1ba909ea07c7";
const lease = "5ea81494-6880-4efa-b31e-930b0cae3140";
const olderLease = "8f5ec552-fff3-4659-9ff5-1878464cd57d";
const thirdLease = "964cbbef-1820-4909-b0e0-ef315f40a579";
const allowed = {
  lease_id: lease,
  unit_label: "Dahlia Court · A2",
  lease_start: "2027-01-01",
  amount: 18000.25,
  status: "pending",
  currency: "KES",
  held: 0,
  refunded: 0,
  receipt: null,
  paid_on: null,
  can_pay: true,
  can_check: false,
};
const rpc = jest.fn();
const report = jest.fn();
const fetchMock = jest.fn();
const originalFetch = global.fetch;

function reply(data: Record<string, unknown>) {
  return { ok: true, json: async () => ({ success: true, ...data }) };
}

beforeAll(() => {
  if (typeof AbortSignal.timeout !== "function") {
    Object.defineProperty(AbortSignal, "timeout", {
      configurable: true,
      value: () => new AbortController().signal,
    });
  }
});

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({
        data: { user: { id: tenant, email: "tenant@example.test" } },
        error: null,
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null }) }),
      }),
    }),
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal: report });
  global.fetch = fetchMock;
});

afterAll(() => {
  global.fetch = originalFetch;
});

test("shows the lease amount and asks for M-Pesa consent before sending one deposit prompt", async () => {
  report.mockResolvedValueOnce({
    data: { count: 1, rows: [allowed] },
    error: null,
  });
  fetchMock
    .mockResolvedValueOnce(
      reply({
        quote: { amount: allowed.amount, currency: "KES" },
        attempt: null,
      }),
    )
    .mockResolvedValueOnce(
      reply({
        quote: null,
        attempt: {
          id: "3fecd325-5aff-410e-9c20-7250e3204c64",
          status: "pending",
          amount: allowed.amount,
          receipt: null,
        },
      }),
    );
  render(await TenantDeposits({ searchParams: Promise.resolve({ lease }) }));

  expect(rpc).toHaveBeenCalledWith("get_lease_deposits", {
    p_actor_id: tenant,
    p_side: "tenant",
    p_lease_id: lease,
    p_offset: 0,
  });
  expect(screen.getByText("KES 18,000.25")).toBeVisible();
  expect(screen.queryByLabelText("M-Pesa number")).not.toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Pay by M-Pesa" }));
  fireEvent.change(await screen.findByLabelText("M-Pesa number"), {
    target: { value: "0712 345 678" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Send prompt for/ }));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Check your phone",
  );
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[0][0]).toBe(
    `/api/payments/deposits?leaseId=${lease}`,
  );
  expect(fetchMock.mock.calls[1][0]).toBe("/api/payments/deposits");
  expect(fetchMock.mock.calls[1][1]).toMatchObject({
    method: "POST",
    body: JSON.stringify({
      leaseId: lease,
      amount: allowed.amount,
      phoneNumber: "0712345678",
    }),
  });
});

test("preserves old balances and exposes a receipt only for verified evidence", async () => {
  report.mockResolvedValueOnce({
    data: {
      count: 3,
      rows: [
        {
          ...allowed,
          can_pay: false,
          status: "held",
          held: allowed.amount,
          receipt: "DPS1293W8Q",
          paid_on: "2026-12-08",
        },
        {
          ...allowed,
          can_pay: false,
          lease_id: olderLease,
          status: "partially_refunded",
          unit_label: "Previous home",
          held: 8000.25,
          refunded: 10000,
        },
        {
          ...allowed,
          can_pay: false,
          lease_id: thirdLease,
          status: "review",
          unit_label: "First home",
        },
      ],
    },
    error: null,
  });
  render(await TenantDeposits({ searchParams: Promise.resolve({}) }));

  const records = screen.getAllByRole("listitem");
  expect(
    within(records[0]).getByRole("link", { name: /View deposit receipt/ }),
  ).toHaveAttribute("href", `/api/payments/deposits/receipts/${lease}`);
  expect(
    within(records[1]).getByText("Recorded by your landlord."),
  ).toBeVisible();
  expect(within(records[1]).getByText("KES 8,000.25")).toBeVisible();
  expect(
    within(records[1]).queryByRole("link", { name: /receipt/ }),
  ).not.toBeInTheDocument();
  expect(
    within(records[2]).getByRole("link", { name: "Contact support" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: /Pay by M-Pesa|Check payment/ }),
  ).not.toBeInTheDocument();
});

test("fails closed if a scoped deposit read includes a row from a different lease", async () => {
  report.mockResolvedValueOnce({
    data: { count: 1, rows: [allowed] },
    error: null,
  });
  render(
    await TenantDeposits({
      searchParams: Promise.resolve({ lease: olderLease }),
    }),
  );

  expect(
    screen.getByText("Couldn’t load your security deposits."),
  ).toBeVisible();
  expect(screen.queryByText(allowed.unit_label)).not.toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
});
