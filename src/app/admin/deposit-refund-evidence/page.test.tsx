import { render, screen, within } from "@testing-library/react";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import AdminRefundEvidence from "./page";

jest.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const admin = "3dbf31bb-8aec-4e60-8c64-5cdd8db58cc5";
const statement = "5c53e653-679b-4bf9-8f79-3dcfba709f4e";
const authorization = "c9788bce-5c10-48f1-98da-cafda29cf48f";
const rpc = jest.fn();
const response = jest.fn();
const trackingRow = {
  authorization_id: authorization,
  statement_id: statement,
  state: "returned",
  observed_at: "2026-12-08T08:00:00Z",
  amount: 10000,
  currency: "KES",
  reference: `DF-${authorization}`,
};

beforeAll(() => {
  if (!AbortSignal.timeout)
    Object.defineProperty(AbortSignal, "timeout", {
      configurable: true,
      value: () => new AbortController().signal,
    });
});

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: admin, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal: response });
  response.mockResolvedValue({ data: { count: 0, rows: [] }, error: null });
});

test("shows returned money and unresolved checks without exposing connector data", async () => {
  response.mockResolvedValueOnce({ data: { count: 0, rows: [] }, error: null });
  response.mockResolvedValueOnce({
    data: {
      count: 2,
      rows: [
        {
          ...trackingRow,
          phone: "254700311920",
          merchant_id: "merchant-private",
          transaction_id: "txn-private",
          credit_id: "credit-private",
          recipient_mac: "hmac-private",
        },
        {
          ...trackingRow,
          state: "review",
          authorization_id: admin,
          reference: `DF-${admin}`,
        },
      ],
    },
    error: null,
  });
  render(
    await AdminRefundEvidence({ searchParams: Promise.resolve({ statement }) }),
  );

  expect(rpc).toHaveBeenCalledWith(
    "get_admin_lease_deposit_refund_monitoring",
    {
      p_actor_id: admin,
      p_statement_id: statement,
      p_offset: 0,
    },
  );
  const tracking = within(
    screen.getByRole("region", { name: "Automatic tracking" }),
  );
  expect(
    tracking.getByRole("heading", { name: "Funds returned to funding wallet" }),
  ).toBeVisible();
  expect(tracking.getByRole("heading", { name: "Needs review" })).toBeVisible();
  expect(tracking.getByText(`DF-${authorization}`)).toBeVisible();
  expect(tracking.getByText("Return recorded")).toBeVisible();
  expect(tracking.getByText("Last checked")).toBeVisible();
  expect(
    tracking.queryByText(
      /254700311920|merchant-private|txn-private|credit-private|hmac-private/,
    ),
  ).not.toBeInTheDocument();
  expect(tracking.queryByRole("button")).not.toBeInTheDocument();
});

test("keeps independent paging and the exact statement filter in both sections", async () => {
  response.mockResolvedValueOnce({
    data: { count: 100, rows: [] },
    error: null,
  });
  response.mockResolvedValueOnce({
    data: { count: 100, rows: [trackingRow] },
    error: null,
  });
  render(
    await AdminRefundEvidence({
      searchParams: Promise.resolve({
        statement,
        page: "2",
        monitoringPage: "3",
      }),
    }),
  );

  expect(rpc).toHaveBeenCalledWith("get_admin_lease_deposit_refund_evidence", {
    p_actor_id: admin,
    p_statement_id: statement,
    p_offset: 25,
  });
  expect(rpc).toHaveBeenCalledWith(
    "get_admin_lease_deposit_refund_monitoring",
    { p_actor_id: admin, p_statement_id: statement, p_offset: 50 },
  );
  const flagged = within(
    screen.getByRole("navigation", { name: "Flagged payment pages" }),
  );
  const tracking = within(
    screen.getByRole("navigation", { name: "Automatic tracking pages" }),
  );
  const base = `/admin/deposit-refund-evidence?statement=${statement}`;
  expect(flagged.getByRole("link", { name: "Next" })).toHaveAttribute(
    "href",
    `${base}&page=3&monitoringPage=3`,
  );
  expect(tracking.getByRole("link", { name: "Previous" })).toHaveAttribute(
    "href",
    `${base}&page=2&monitoringPage=2`,
  );
});

test("handles independent read failures and discards a result outside the statement filter", async () => {
  response.mockRejectedValueOnce(new Error("private error"));
  response.mockResolvedValueOnce({
    data: { count: 1, rows: [trackingRow] },
    error: null,
  });
  const view = render(
    await AdminRefundEvidence({ searchParams: Promise.resolve({ statement }) }),
  );
  expect(screen.getByText("Couldn’t load flagged payouts.")).toBeVisible();
  expect(
    screen.getByRole("heading", { name: "Funds returned to funding wallet" }),
  ).toBeVisible();
  expect(screen.queryByText("private error")).not.toBeInTheDocument();

  response.mockResolvedValueOnce({ data: { count: 0, rows: [] }, error: null });
  response.mockResolvedValueOnce({
    data: { count: 1, rows: [{ ...trackingRow, statement_id: admin }] },
    error: null,
  });
  view.rerender(
    await AdminRefundEvidence({ searchParams: Promise.resolve({ statement }) }),
  );
  expect(screen.getByText("No flagged payouts found.")).toBeVisible();
  expect(screen.getByText("Couldn’t load automatic tracking.")).toBeVisible();
  expect(screen.queryByText(admin)).not.toBeInTheDocument();
});

test("shows the accounting effect of a flagged reversal and keeps connector fields private", async () => {
  response.mockResolvedValueOnce({
    error: null,
    data: {
      count: 1,
      rows: [
        {
          id: admin,
          statement_id: statement,
          transaction_id: authorization,
          rationale: "provider_reversed",
          status: "REVERSED",
          amount: 10000,
          currency: "KES",
          occurred_at: "2026-12-08T08:00:00Z",
          reversal_applied: true,
          reference: `DF-${authorization}`,
          phone: "254700311920",
          wallet_entry: "wallet-proof-should-be-private",
        },
      ],
    },
  });
  render(
    await AdminRefundEvidence({ searchParams: Promise.resolve({ statement }) }),
  );
  expect(rpc).toHaveBeenCalledWith("get_admin_lease_deposit_refund_evidence", {
    p_actor_id: admin,
    p_statement_id: statement,
    p_offset: 0,
  });
  expect(
    screen.getByRole("heading", { name: "Provider reported a reversal" }),
  ).toBeVisible();
  expect(screen.getByText("Held balance restored")).toBeVisible();
  expect(
    screen.queryByText(/254700311920|wallet-proof-should-be-private/),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /approve|pay|mark/i }),
  ).not.toBeInTheDocument();
});

test("requires an admin before calling the database and treats invalid UUIDs as local input errors", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValueOnce({ userId: null, error: "Admin access required." });
  await expect(
    AdminRefundEvidence({ searchParams: Promise.resolve({}) }),
  ).rejects.toThrow("not found");
  expect(rpc).not.toHaveBeenCalled();
  render(
    await AdminRefundEvidence({
      searchParams: Promise.resolve({ statement: ["first", "second"] }),
    }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Enter one complete statement ID.",
  );
  expect(rpc).not.toHaveBeenCalled();
});

test("filters and pages refund cases while preserving the evidence and tracking views", async () => {
  response.mockResolvedValueOnce({
    data: { count: 100, rows: [] },
    error: null,
  });
  response.mockResolvedValueOnce({
    data: { count: 100, rows: [] },
    error: null,
  });
  response.mockResolvedValueOnce({
    data: { count: 55, rows: [{ ...trackingRow, state: "closed" }] },
    error: null,
  });
  render(
    await AdminRefundEvidence({
      searchParams: Promise.resolve({
        statement,
        cases: "closed",
        casePage: "2",
        page: "2",
        monitoringPage: "3",
      }),
    }),
  );
  expect(rpc).toHaveBeenCalledWith("get_admin_lease_deposit_refund_cases", {
    p_actor_id: admin,
    p_statement_id: statement,
    p_state: "closed",
    p_offset: 25,
  });
  const cases = within(
    screen.getByRole("region", { name: "Refund exception cases" }),
  );
  expect(cases.getByRole("link", { name: "Closed cases" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(cases.getByRole("link", { name: /DF-/ })).toHaveAttribute(
    "href",
    `/admin/deposit-refund-evidence/cases/${authorization}`,
  );
  const base = `/admin/deposit-refund-evidence?statement=${statement}&page=2&monitoringPage=3`;
  expect(cases.getByRole("link", { name: "Next" })).toHaveAttribute(
    "href",
    `${base}&casePage=3&cases=closed`,
  );
  expect(cases.getByRole("link", { name: "Open cases" })).toHaveAttribute(
    "href",
    base,
  );
});

test("links to payout and funding administration and opens the exception queue by default", async () => {
  render(await AdminRefundEvidence({ searchParams: Promise.resolve({}) }));

  expect(
    screen.getByRole("heading", { name: "Refund payment review" }),
  ).toBeVisible();
  expect(
    within(
      screen.getByRole("region", { name: "Refund exception cases" }),
    ).getByRole("link", { name: "Open cases" }),
  ).toHaveAttribute("aria-current", "page");
  expect(rpc).toHaveBeenCalledTimes(3);
  expect(rpc).toHaveBeenCalledWith("get_admin_lease_deposit_refund_cases", {
    p_actor_id: admin,
    p_state: "open",
    p_offset: 0,
  });

  const nav = within(
    screen.getByRole("navigation", { name: "Refund administration" }),
  );
  expect(nav.getByRole("link", { name: "Provider payouts" })).toHaveAttribute(
    "href",
    "/admin/payouts",
  );
  expect(
    nav.getByRole("link", { name: "Deposit refund funding" }),
  ).toHaveAttribute("href", "/admin/deposit-refund-sources");
});
