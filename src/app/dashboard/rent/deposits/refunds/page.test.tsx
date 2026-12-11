import type { ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { readDepositRefundDispatch } from "@/lib/landlord/lease-deposit-refund-dispatch";
import { readDepositRefundMonitoring } from "@/lib/landlord/lease-deposit-refund-monitoring";
import {
  readDepositRefundPayment,
  type DepositRefundPayment,
} from "@/lib/landlord/lease-deposit-refund-payment";
import { readDepositRefundReadiness } from "@/lib/landlord/lease-deposit-refund-report";
import type { DepositRefundReadiness } from "@/lib/landlord/lease-deposit-refunds";
import { createClient } from "@/lib/supabase/server";
import { confirmRefundRecipient } from "./actions";
import TenantDepositRefund from "./page";

jest.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(url);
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
jest.mock("@/lib/landlord/lease-deposit-refund-report", () => ({
  readDepositRefundReadiness: jest.fn(),
}));
jest.mock("@/lib/landlord/lease-deposit-refund-payment", () => ({
  readDepositRefundPayment: jest.fn(),
}));
jest.mock("@/lib/landlord/lease-deposit-refund-monitoring", () => ({
  readDepositRefundMonitoring: jest.fn(),
}));
jest.mock("@/lib/landlord/lease-deposit-refund-dispatch", () => ({
  readDepositRefundDispatch: jest.fn(),
}));
jest.mock("@/lib/services/dashboard", () => ({
  getCustomerUnreadMessageCount: async () => 0,
}));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("./actions", () => ({ confirmRefundRecipient: jest.fn() }));

const actor = "642bead1-58f8-4a06-90b2-1d349b2a04fc";
const lease = "8e7bdca4-aa54-408c-8ba5-0104060068be";
const statement = "76f8c1d2-ed10-4790-a53e-73d5d2d7250e";
const authorization = "ba4cf45b-9966-42a6-b413-a2ddd195ff06";
const token = "7".repeat(64);
const base: DepositRefundReadiness = {
  statement_id: statement,
  lease_id: lease,
  unit_label: "Birch Court · A3",
  amount: 15675.05,
  currency: "KES",
  status: "waiting_for_setup",
  recipient: "not_confirmed",
  source: "missing",
  masked_phone: "•••• 0199",
  authorization_id: null,
  authorized_at: null,
  can_confirm: true,
  can_authorize: false,
  can_cancel: false,
  recipient_token: token,
  authorization_token: null,
};
const paid: DepositRefundPayment = {
  statement_id: statement,
  lease_id: lease,
  unit_label: base.unit_label,
  amount: base.amount,
  currency: "KES",
  authorization_id: authorization,
  status: "confirmed",
  receipt: "REF123456A",
  paid_on: "2026-12-08",
  reference: "DREFUNDTESTTEST",
};
const page = (id: string | string[] = statement) =>
  TenantDepositRefund({ searchParams: Promise.resolve({ statement: id }) });
const refund = (overrides: Partial<DepositRefundReadiness> = {}) =>
  jest
    .mocked(readDepositRefundReadiness)
    .mockResolvedValue({ state: "ready", data: { ...base, ...overrides } });

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(readDepositRefundDispatch).mockResolvedValue(null);
  jest.mocked(readDepositRefundPayment).mockResolvedValue({ state: "missing" });
  jest
    .mocked(readDepositRefundMonitoring)
    .mockResolvedValue({ state: "missing" });
  jest.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () => ({ data: { user: { id: actor } }, error: null }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null }) }),
      }),
    }),
  } as unknown as Awaited<ReturnType<typeof createClient>>);
});

test.each([0.01, 9.99])(
  "shows the exact KES %s refund and a private support handoff",
  async (amount) => {
    refund({
      amount,
      status: "unsupported",
      can_confirm: false,
      recipient_token: null,
    });
    render(await page());

    expect(screen.getByText(`KES ${amount.toFixed(2)}`)).toBeVisible();
    expect(screen.getByText("Below the M-Pesa minimum")).toBeVisible();
    expect(screen.getByText(statement)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Get help with this refund" }),
    ).toHaveAttribute("href", "/contact?topic=support&issue=small-deposit-refund");
    expect(
      screen.getByRole("link", { name: "Move-out statement" }),
    ).toHaveAttribute("href", `/dashboard/rent/deposits/move-out?lease=${lease}`);
    expect(screen.queryByText("•••• 0199")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /receipt/i }),
    ).not.toBeInTheDocument();
    expect(readDepositRefundMonitoring).not.toHaveBeenCalled();
    expect(readDepositRefundDispatch).not.toHaveBeenCalled();
  },
);

test("leaves zero, non-KES and minimum-size refunds on their existing paths", async () => {
  refund({ amount: 0, status: "no_refund", can_confirm: false });
  const view = render(await page());
  expect(screen.getByText("No refund due")).toBeVisible();
  expect(
    screen.queryByRole("link", { name: "Get help with this refund" }),
  ).toBeNull();

  refund({
    amount: 9.99,
    currency: "USD",
    status: "unsupported",
    can_confirm: false,
  });
  view.rerender(await page());
  expect(screen.getByText("USD 9.99")).toBeVisible();
  expect(screen.getByText("Online refund unavailable")).toBeVisible();
  expect(screen.queryByText("Below the M-Pesa minimum")).toBeNull();
  expect(
    screen.queryByRole("link", { name: "Get help with this refund" }),
  ).toBeNull();

  refund({ amount: 10 });
  view.rerender(await page());
  expect(screen.getByText("KES 10")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Confirm this number" }),
  ).toBeVisible();
  expect(screen.queryByText("Below the M-Pesa minimum")).toBeNull();
});

test("does not offer the small-refund handoff while payment evidence is unavailable", async () => {
  refund({ amount: 9.99, status: "unsupported", can_confirm: false });
  jest
    .mocked(readDepositRefundPayment)
    .mockResolvedValue({ state: "unavailable" });
  render(await page());

  expect(screen.getByText("Couldn’t load the refund details.")).toBeVisible();
  expect(screen.queryByText("Below the M-Pesa minimum")).toBeNull();
  expect(
    screen.queryByRole("link", { name: "Get help with this refund" }),
  ).toBeNull();
});

test("shows a pending payout request without an approval link or refund receipt", async () => {
  refund({
    status: "authorized",
    authorization_id: authorization,
    can_confirm: false,
    recipient_token: null,
  });
  jest.mocked(readDepositRefundDispatch).mockResolvedValue({
    state: "pending_approval",
    requested_at: "2026-12-11T09:00:00Z",
    merchant_id: null,
  });
  render(await page());
  expect(screen.getByText("Awaiting Palpluss approval")).toBeVisible();
  expect(
    screen.queryByRole("link", { name: "Review in Palpluss" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "View refund receipt" }),
  ).not.toBeInTheDocument();
});

test("uses verified payment instead of the previous authorization and keeps the receipt scoped", async () => {
  refund({
    status: "paid",
    recipient: "confirmed",
    source: "verified",
    authorization_id: authorization,
    can_confirm: false,
  });
  jest
    .mocked(readDepositRefundPayment)
    .mockResolvedValue({ state: "ready", data: paid });
  render(await page());
  expect(readDepositRefundPayment).toHaveBeenCalledWith({
    actor,
    side: "tenant",
    statementId: statement,
  });
  expect(screen.getByText("Refund sent")).toBeVisible();
  expect(screen.getByText("KES 15,675.05")).toBeVisible();
  expect(screen.getByText(/Sent by M-Pesa on/)).toBeVisible();
  expect(
    screen.getByRole("link", { name: "View refund receipt" }),
  ).toHaveAttribute(
    "href",
    `/api/payments/deposits/refunds/receipts/${statement}`,
  );
  expect(
    screen.queryByRole("button", { name: "Confirm this number" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("•••• 0199")).not.toBeInTheDocument();
  expect(readDepositRefundMonitoring).not.toHaveBeenCalled();
});

test("preserves a historical receipt on review and removes all actions that could start another payment", async () => {
  refund();
  const review = { ...paid, status: "review" as const };
  jest
    .mocked(readDepositRefundPayment)
    .mockResolvedValue({ state: "ready", data: review });
  const view = render(await page());
  expect(screen.getByText("Refund needs review")).toBeVisible();
  expect(screen.getByText("The payment record needs review.")).toBeVisible();
  expect(
    screen.getByRole("link", { name: "View original refund receipt" }),
  ).toHaveAttribute(
    "href",
    `/api/payments/deposits/refunds/receipts/${statement}`,
  );
  expect(screen.queryByText("Refund sent")).not.toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();

  jest.mocked(readDepositRefundPayment).mockResolvedValue({
    state: "ready",
    data: { ...review, receipt: null, paid_on: null },
  });
  view.rerender(await page());
  expect(
    screen.queryByRole("link", { name: /refund receipt/ }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Get refund help" })).toHaveAttribute(
    "href",
    "/contact",
  );
});

test("pauses actions on an evidence outage, a conflicting amount, or a paid record without proof", async () => {
  refund();
  jest
    .mocked(readDepositRefundPayment)
    .mockResolvedValue({ state: "unavailable" });
  const view = render(await page());
  expect(screen.getByText("Couldn’t load the refund details.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
    "href",
    `/dashboard/rent/deposits/refunds?statement=${statement}`,
  );
  expect(screen.queryByRole("button")).not.toBeInTheDocument();

  jest.mocked(readDepositRefundPayment).mockResolvedValue({
    state: "ready",
    data: { ...paid, amount: paid.amount + 1 },
  });
  view.rerender(await page());
  expect(screen.queryByText("Refund sent")).not.toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();

  refund({ status: "paid", can_confirm: false });
  jest.mocked(readDepositRefundPayment).mockResolvedValue({ state: "missing" });
  view.rerender(await page());
  expect(screen.getByText("Couldn’t load the refund details.")).toBeVisible();
  expect(screen.queryByText("Refund sent")).not.toBeInTheDocument();
});

test("uses only the current masked number with an explicit scoped confirmation", async () => {
  refund();
  jest
    .mocked(confirmRefundRecipient)
    .mockResolvedValue({ message: "Your refund number is confirmed." });
  render(await page(statement.toUpperCase()));
  expect(readDepositRefundReadiness).toHaveBeenCalledWith({
    actor,
    side: "tenant",
    statementId: statement,
  });
  expect(screen.getByText("KES 15,675.05")).toBeVisible();
  expect(screen.getByText("•••• 0199")).toBeVisible();
  expect(
    screen.getByText("Your landlord still needs to set up the refund."),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Move-out statement" }),
  ).toHaveAttribute("href", `/dashboard/rent/deposits/move-out?lease=${lease}`);
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(confirmRefundRecipient).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm this number" }));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Your refund number is confirmed.",
  );
  expect(confirmRefundRecipient).toHaveBeenCalledWith(
    statement,
    token,
    {},
    expect.any(FormData),
  );
});

test("blocks repeated confirmation of stale details and offers explicit refresh", async () => {
  refund();
  jest
    .mocked(confirmRefundRecipient)
    .mockResolvedValue({ error: "The details changed.", refresh: true });
  render(await page());
  fireEvent.click(screen.getByRole("button", { name: "Confirm this number" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The details changed.",
  );
  expect(screen.getByRole("link", { name: "Refresh details" })).toHaveAttribute(
    "href",
    `/dashboard/rent/deposits/refunds?statement=${statement}`,
  );
  expect(
    screen.queryByRole("button", { name: "Confirm this number" }),
  ).not.toBeInTheDocument();
});

test("explains unverified phones and cancelled-authorization recovery without asking for a new account number", async () => {
  refund({
    recipient: "unverified",
    can_confirm: false,
    masked_phone: null,
    recipient_token: null,
  });
  const view = render(await page());
  expect(screen.getByText(/no verified Kenyan mobile number/)).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Get help with your account" }),
  ).toHaveAttribute("href", "/contact");
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  refund({
    status: "review",
    recipient: "changed",
    can_confirm: false,
    authorization_id: authorization,
    masked_phone: "•••• 2699",
    recipient_token: null,
  });
  view.rerender(await page());
  expect(screen.getByText(/cancel the earlier authorization/)).toBeVisible();
  expect(screen.getByText("•••• 2699")).toBeVisible();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  refund({
    status: "waiting_for_setup",
    recipient: "changed",
    masked_phone: "•••• 2699",
  });
  view.rerender(await page());
  expect(
    screen.getByRole("button", { name: "Confirm this number" }),
  ).toBeVisible();
});

test("reports authorization without claiming payment and hides scoped information from unrelated viewers", async () => {
  refund({
    status: "authorized",
    source: "verified",
    recipient: "confirmed",
    can_confirm: false,
    authorization_id: authorization,
    authorized_at: "2026-12-08T10:00:00+03:00",
    recipient_token: null,
  });
  const view = render(await page());
  expect(screen.getByText("Refund authorized")).toBeVisible();
  expect(screen.getByText(/no refund payment recorded here yet/)).toBeVisible();
  expect(screen.getByText("No provider check recorded")).toBeVisible();
  expect(screen.queryByText(/Last checked/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  jest
    .mocked(readDepositRefundReadiness)
    .mockResolvedValue({ state: "statement" });
  view.rerender(await page());
  expect(screen.getByText(/Open your agreed move-out statement/)).toBeVisible();
  expect(screen.queryByText("•••• 0199")).not.toBeInTheDocument();
  view.rerender(await page([statement, authorization]));
  expect(readDepositRefundReadiness).toHaveBeenCalledTimes(2);
  expect(readDepositRefundMonitoring).toHaveBeenCalledTimes(1);
  expect(readDepositRefundMonitoring).toHaveBeenCalledWith({
    actor,
    side: "tenant",
    statementId: statement,
  });
});

test("shows only actual provider observations and never reports pending as paid", async () => {
  refund({
    status: "authorized",
    source: "verified",
    recipient: "confirmed",
    authorization_id: authorization,
    authorized_at: "2026-12-08T10:00:00+03:00",
    can_confirm: false,
  });
  const checked = "2026-12-08T12:00:00+03:00";
  const monitor = jest.mocked(readDepositRefundMonitoring);
  monitor.mockResolvedValue({
    state: "ready",
    data: { provider_observation: "pending", last_checked_at: checked },
  });
  const view = render(await page());
  expect(screen.getByText("Palpluss transfer pending")).toBeVisible();
  expect(
    screen.getByText(/Last checked/).querySelector("time"),
  ).toHaveAttribute("datetime", checked);
  expect(screen.queryByText("Refund sent")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: /refund receipt/ }),
  ).not.toBeInTheDocument();
  monitor.mockResolvedValue({ state: "disabled" });
  view.rerender(await page());
  expect(screen.getByText("Automatic tracking is off")).toBeVisible();
  expect(screen.queryByText(/Last checked/)).not.toBeInTheDocument();
  monitor.mockResolvedValue({ state: "unavailable" });
  view.rerender(await page());
  expect(screen.getByRole("link", { name: "Refresh status" })).toHaveAttribute(
    "href",
    `/dashboard/rent/deposits/refunds?statement=${statement}`,
  );
});

test("explains an independently verified returned transfer while the refund is still due", async () => {
  const returned = "2026-12-09T10:06:00+03:00";
  refund({
    status: "ready",
    recipient: "confirmed",
    source: "verified",
    can_confirm: false,
    returned_at: returned,
  });
  const view = render(await page());
  const history = screen.getByRole("group", { name: "Previous transfer" });
  expect(history).toHaveTextContent("Previous transfer returned");
  expect(history).toHaveTextContent(
    "Your refund is still due. Your landlord can approve another attempt.",
  );
  expect(history.querySelector("time")).toHaveAttribute("datetime", returned);
  expect(screen.queryByRole("link", { name: /receipt/ })).toBeNull();
  expect(screen.queryByText("Refund sent")).toBeNull();
  expect(readDepositRefundMonitoring).not.toHaveBeenCalled();

  refund({
    status: "authorized",
    recipient: "confirmed",
    source: "verified",
    can_confirm: false,
    authorization_id: authorization,
    returned_at: returned,
  });
  view.rerender(await page());
  expect(screen.getByText("Refund authorized")).toBeVisible();
  expect(
    screen.getByRole("group", { name: "Previous transfer" }),
  ).toBeVisible();
  expect(screen.getByRole("group", { name: "Refund tracking" })).toBeVisible();
  expect(screen.queryByText(/can approve another attempt/)).toBeNull();
});

test("shows confirmed non-send without presenting a reversal, receipt, or admin data", async () => {
  refund({
    status: "ready",
    recipient: "confirmed",
    source: "verified",
    can_confirm: false,
    closed_non_send: "REJECTED",
  });
  render(await page());
  expect(screen.getByText("Previous payout wasn’t sent")).toBeVisible();
  expect(screen.getByText("Your refund is still due.")).toBeVisible();
  expect(screen.queryByText("Previous transfer returned")).toBeNull();
  expect(screen.queryByText("Refund sent")).toBeNull();
  expect(screen.queryByRole("link", { name: /receipt/ })).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});
