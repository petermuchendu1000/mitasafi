import { fireEvent, render, screen } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { readDepositRefundDispatch } from "@/lib/landlord/lease-deposit-refund-dispatch";
import { readDepositRefundMonitoring } from "@/lib/landlord/lease-deposit-refund-monitoring";
import { readDepositRefundPayment } from "@/lib/landlord/lease-deposit-refund-payment";
import { readDepositRefundReadiness } from "@/lib/landlord/lease-deposit-refund-report";
import { type DepositRefundReadiness } from "@/lib/landlord/lease-deposit-refunds";
import { getDepositRefundDispatchAccounts } from "@/lib/payments/deposit-refund-dispatch-config";
import { authorizeDepositRefund, cancelDepositRefund } from "./actions";
import LandlordDepositRefund from "./page";

jest.mock("@/lib/landlord/lease-deposit-refund-payment", () => ({
  readDepositRefundPayment: jest.fn(),
}));
jest.mock("@/lib/landlord/lease-deposit-refund-monitoring", () => ({
  readDepositRefundMonitoring: jest.fn(),
}));
jest.mock("@/lib/landlord/lease-deposit-refund-dispatch", () => ({
  readDepositRefundDispatch: jest.fn(),
}));
jest.mock("@/lib/payments/deposit-refund-dispatch-config", () => ({
  getDepositRefundDispatchAccounts: jest.fn(),
}));

jest.mock("next/navigation", () => ({
  redirect: (location: string) => {
    throw new Error(location);
  },
}));
jest.mock("@/components/landing/home-font", () => ({
  homeFont: { variable: "font" },
}));
jest.mock("@/lib/cache/queries", () => ({
  getCachedRoles: jest.fn(),
  getCachedUser: jest.fn(),
}));
jest.mock("@/lib/landlord/lease-deposit-refund-report", () => ({
  readDepositRefundReadiness: jest.fn(),
}));
jest.mock("./actions", () => ({
  authorizeDepositRefund: jest.fn(),
  cancelDepositRefund: jest.fn(),
  requestDepositRefundPayout: jest.fn(),
}));

const landlord = "436f8883-b046-406e-ae60-4094acaeec6b";
const statement = "b0d1b174-88fa-4254-803b-c1dd742ccb33";
const lease = "53ebba23-34ad-4822-9b14-f6f9327574b5";
const authorization = "6d4ad415-b928-46d1-908d-dc57e4d0dd6e";
const token = "a".repeat(64);
const ready: DepositRefundReadiness = {
  statement_id: statement,
  lease_id: lease,
  unit_label: "Birch Court · A3",
  amount: 16900.25,
  currency: "KES",
  status: "ready",
  recipient: "confirmed",
  source: "verified",
  masked_phone: "•••• 5900",
  authorization_id: null,
  authorized_at: null,
  authorization_token: token,
  can_confirm: false,
  can_authorize: true,
  can_cancel: false,
};
const open = () =>
  LandlordDepositRefund({ searchParams: Promise.resolve({ statement }) });

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(readDepositRefundDispatch).mockResolvedValue(null);
  jest.mocked(getDepositRefundDispatchAccounts).mockReturnValue([]);
  jest.mocked(readDepositRefundPayment).mockResolvedValue({ state: "missing" });
  jest
    .mocked(readDepositRefundMonitoring)
    .mockResolvedValue({ state: "missing" });
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: { id: landlord }, error: null } as Awaited<
      ReturnType<typeof getCachedUser>
    >);
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: true }],
    error: null,
  });
});

test("offers a payout only for a configured owner and replaces it with the exact approval link", async () => {
  const merchant = "81206b54-b9c0-41ce-9a81-4b1e4cc5f3ed";
  jest.mocked(readDepositRefundReadiness).mockResolvedValue({
    state: "ready",
    data: {
      ...ready,
      status: "authorized",
      can_authorize: false,
      can_cancel: true,
      authorization_id: authorization,
    },
  });
  jest.mocked(readDepositRefundDispatch).mockResolvedValue({
    state: null,
    requested_at: null,
    merchant_id: merchant,
  });
  jest.mocked(getDepositRefundDispatchAccounts).mockReturnValue([
    {
      merchantId: merchant,
      channelId: statement,
      keyId: authorization,
      apiKey: "fixture",
    },
  ]);
  const { rerender } = render(await open());
  expect(screen.getByRole("button", { name: "Request payout" })).toBeVisible();

  jest.mocked(readDepositRefundReadiness).mockResolvedValue({
    state: "ready",
    data: {
      ...ready,
      status: "authorized",
      can_authorize: false,
      can_cancel: false,
      authorization_id: authorization,
    },
  });
  jest.mocked(readDepositRefundDispatch).mockResolvedValue({
    state: "pending_approval",
    requested_at: "2026-12-11T09:00:00Z",
    merchant_id: merchant,
    approval_id: authorization,
  });
  rerender(await open());
  expect(
    screen.getByRole("link", { name: "Review in Palpluss" }),
  ).toHaveAttribute(
    "href",
    `https://console.palpluss.com/approvals?request=${authorization}`,
  );
  expect(
    screen.queryByRole("button", { name: "Request payout" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Cancel authorization" }),
  ).not.toBeInTheDocument();
});

test("shows a verified receipt and removes authorization controls after a confirmed payment", async () => {
  jest
    .mocked(readDepositRefundReadiness)
    .mockResolvedValue({ state: "ready", data: { ...ready, status: "paid" } });
  jest.mocked(readDepositRefundPayment).mockResolvedValue({
    state: "ready",
    data: {
      status: "confirmed",
      statement_id: statement,
      lease_id: lease,
      authorization_id: authorization,
      unit_label: ready.unit_label,
      amount: ready.amount,
      currency: "KES",
      receipt: "RFDRECEIP1",
      paid_on: "2026-12-08",
      reference: `DF-${authorization}`,
    },
  });
  render(await open());
  expect(screen.getByText("Refund sent")).toBeVisible();
  expect(
    screen.getByRole("link", { name: "View refund receipt" }),
  ).toHaveAttribute(
    "href",
    `/api/payments/deposits/refunds/receipts/${statement}`,
  );
  expect(
    screen.queryByRole("button", { name: /authorization/ }),
  ).not.toBeInTheDocument();
  expect(readDepositRefundMonitoring).not.toHaveBeenCalled();
});

test("does not expose approval when the payment feed is unavailable", async () => {
  jest
    .mocked(readDepositRefundReadiness)
    .mockResolvedValue({ state: "ready", data: ready });
  jest
    .mocked(readDepositRefundPayment)
    .mockResolvedValue({ state: "unavailable" });
  render(await open());
  expect(screen.getByRole("link", { name: "Try again" })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: /authorization/ }),
  ).not.toBeInTheDocument();
});

test("reviews the exact agreed amount and confirmed masked number before saving one authorization", async () => {
  jest
    .mocked(readDepositRefundReadiness)
    .mockResolvedValue({ state: "ready", data: ready });
  jest
    .mocked(authorizeDepositRefund)
    .mockResolvedValue({ message: "Refund authorization saved." });
  render(await open());
  expect(readDepositRefundReadiness).toHaveBeenCalledWith({
    actor: landlord,
    side: "landlord",
    statementId: statement,
  });
  expect(screen.getByText("KES 16,900.25")).toBeVisible();
  expect(screen.getByText("•••• 5900")).toBeVisible();
  expect(authorizeDepositRefund).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Review authorization" }));
  fireEvent.click(screen.getByRole("button", { name: "Save authorization" }));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Refund authorization saved",
  );
  expect(
    jest
      .mocked(authorizeDepositRefund)
      .mock.calls[0][2].get("authorizationToken"),
  ).toBe(token);
});

test("withholds authorization when sender is suspended and lets owner cancel the existing approval", async () => {
  jest.mocked(readDepositRefundReadiness).mockResolvedValue({
    state: "ready",
    data: {
      ...ready,
      status: "review",
      source: "suspended",
      authorization_id: authorization,
      authorized_at: "2026-12-07T11:00:00+03:00",
      can_authorize: false,
      can_cancel: true,
    },
  });
  jest
    .mocked(cancelDepositRefund)
    .mockResolvedValue({ message: "Refund authorization cancelled." });
  render(await open());
  expect(screen.getByText("Suspended")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Review authorization" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cancel authorization" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm cancellation" }));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Refund authorization cancelled",
  );
  expect(jest.mocked(cancelDepositRefund).mock.calls[0][0]).toBe(authorization);
});

test("redirects a customer before reading owner refund data", async () => {
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "tenant", isVerified: true }],
    error: null,
  });
  await expect(open()).rejects.toThrow("/dashboard");
  expect(readDepositRefundReadiness).not.toHaveBeenCalled();
  expect(readDepositRefundMonitoring).not.toHaveBeenCalled();
});

test("protects an authorization when the provider reported a matching or ambiguous transfer", async () => {
  jest.mocked(readDepositRefundReadiness).mockResolvedValue({
    state: "ready",
    data: {
      ...ready,
      status: "authorized",
      authorization_id: authorization,
      authorized_at: "2026-12-07T11:00:00+03:00",
      can_authorize: false,
      can_cancel: true,
    },
  });
  const monitor = jest.mocked(readDepositRefundMonitoring);
  const checked = "2026-12-08T12:00:00+03:00";
  monitor.mockResolvedValue({
    state: "ready",
    data: { provider_observation: "not_found", last_checked_at: checked },
  });
  const view = render(await open());
  expect(screen.getByText("Waiting for a Palpluss transfer")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Cancel authorization" }),
  ).toBeVisible();
  expect(monitor).toHaveBeenCalledWith({
    actor: landlord,
    side: "landlord",
    statementId: statement,
  });
  monitor.mockResolvedValue({
    state: "ready",
    data: { provider_observation: "pending", last_checked_at: checked },
  });
  view.rerender(await open());
  expect(screen.getByText("Palpluss transfer pending")).toBeVisible();
  expect(screen.getByText(/A payout is being checked/)).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Cancel authorization" }),
  ).toBeNull();
  monitor.mockResolvedValue({
    state: "ready",
    data: { provider_observation: "review", last_checked_at: checked },
  });
  view.rerender(await open());
  expect(screen.getByText("Refund check needs review")).toBeVisible();
  expect(screen.getByRole("link", { name: "Get refund help" })).toHaveAttribute(
    "href",
    "/dashboard/landlord/help",
  );
  expect(screen.queryByText("Refund sent")).toBeNull();
  expect(cancelDepositRefund).not.toHaveBeenCalled();
});

test("offers a separate reviewed authorization after a verified return with current setup", async () => {
  const returned = "2026-12-09T10:06:00+03:00";
  const state = jest.mocked(readDepositRefundReadiness);
  state.mockResolvedValue({
    state: "ready",
    data: { ...ready, returned_at: returned },
  });
  const view = render(await open());
  const history = screen.getByRole("group", { name: "Previous transfer" });
  expect(history).toHaveTextContent("Previous transfer returned");
  expect(history).toHaveTextContent(
    "Approve another attempt to create a new refund reference.",
  );
  expect(history.querySelector("time")).toHaveAttribute("datetime", returned);
  expect(authorizeDepositRefund).not.toHaveBeenCalled();
  expect(readDepositRefundMonitoring).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Review another attempt" }),
  );
  expect(
    screen.getByRole("button", { name: "Save authorization" }),
  ).toBeVisible();
  expect(authorizeDepositRefund).not.toHaveBeenCalled();
  expect(screen.queryByRole("link", { name: /receipt/ })).toBeNull();

  state.mockResolvedValue({
    state: "ready",
    data: {
      ...ready,
      returned_at: returned,
      status: "review",
      can_authorize: false,
    },
  });
  view.rerender(await open());
  expect(
    screen.getByRole("group", { name: "Previous transfer" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Review another attempt" }),
  ).toBeNull();
  expect(screen.queryByText(/create a new refund reference/)).toBeNull();
});

test("explains a confirmed non-send and requires a new reviewed authorization", async () => {
  jest.mocked(readDepositRefundReadiness).mockResolvedValue({
    state: "ready",
    data: { ...ready, closed_non_send: "EXPIRED" },
  });
  render(await open());
  expect(screen.getByText("Previous payout wasn’t sent")).toBeVisible();
  expect(screen.getByText("The tenant’s refund is still due.")).toBeVisible();
  expect(
    screen.getByText("The PalPluss approval expired before the transfer."),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Review another attempt" }),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Request payout" })).toBeNull();
  expect(screen.queryByRole("link", { name: /receipt/ })).toBeNull();
  expect(authorizeDepositRefund).not.toHaveBeenCalled();
});

test.each([0.01, 9.99])(
  "keeps the exact KES %s amount and offers private support below the payout minimum",
  async (amount) => {
    jest.mocked(readDepositRefundReadiness).mockResolvedValue({
      state: "ready",
      data: {
        ...ready,
        amount,
        status: "unsupported",
        can_authorize: false,
      },
    });
    render(await open());

    expect(screen.getByText("Below the M-Pesa minimum")).toBeVisible();
    expect(screen.getByText(`KES ${amount}`)).toBeVisible();
    expect(screen.getByText(statement)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Get help with this refund" }),
    ).toHaveAttribute("href", "/contact?topic=support&issue=small-deposit-refund");
    expect(
      screen.queryByRole("button", { name: /payout|authorization/ }),
    ).toBeNull();
    expect(readDepositRefundDispatch).not.toHaveBeenCalled();
    expect(readDepositRefundMonitoring).not.toHaveBeenCalled();
  },
);

test.each([
  { amount: 0, currency: "KES", status: "no_refund", label: "No refund due" },
  { amount: 10, currency: "KES", status: "ready", label: "Ready for landlord review" },
  { amount: 9.99, currency: "USD", status: "unsupported", label: "Online refund unavailable" },
] as const)(
  "keeps $currency $amount in its existing refund flow",
  async ({ amount, currency, status, label }) => {
    jest.mocked(readDepositRefundReadiness).mockResolvedValue({
      state: "ready",
      data: { ...ready, amount, currency, status, can_authorize: status === "ready" },
    });
    render(await open());

    expect(screen.getByText(label)).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "Get help with this refund" }),
    ).toBeNull();
    if (status === "ready") {
      expect(
        screen.getByRole("button", { name: "Review authorization" }),
      ).toBeVisible();
    }
  },
);
