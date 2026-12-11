import { render, screen } from "@testing-library/react";
import { requireAdmin } from "@/lib/identity/require-admin";
import { getDepositRefundDispatchAccounts } from "@/lib/payments/deposit-refund-dispatch-config";
import { createAdminClient } from "@/lib/supabase/admin";
import RefundCasePage from "./page";

jest.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/payments/deposit-refund-dispatch-config", () => ({
  getDepositRefundDispatchAccounts: jest.fn(),
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("server-only", () => ({}), { virtual: true });

const actor = "3dbf31bb-8aec-4e60-8c64-5cdd8db58cc5";
const authorizationId = "c9788bce-5c10-48f1-98da-cafda29cf48f";
const statementId = "5c53e653-679b-4bf9-8f79-3dcfba709f4e";
const lastActionId = "1986bc99-59ec-4be6-8ff3-1fcea1d308fb";
const merchantId = "582ef5db-4441-4c88-a0c2-ab9dfced9a5d";
const keyId = "984665dd-a3f5-41c1-b929-4dd49d8f1d37";
const binding = { merchant_id: merchantId, provider_key_id: keyId };
const rpc = jest.fn();
const response = jest.fn();
const recorded = "2026-12-08T08:00:00Z";
const item = {
  authorization_id: authorizationId,
  statement_id: statementId,
  reference: `DF-${authorizationId}`,
  amount: 3500,
  currency: "KES",
  state: "reopened",
  observed_at: recorded,
  revision: "a".repeat(32),
  evidence_count: 2,
  monitoring_review: true,
  dispatch_review_at: recorded,
  last_action_id: lastActionId,
  provider_key_id: "hidden-provider-key",
};
const saved = {
  id: lastActionId,
  actor_id: actor,
  note: "Provider handoff recorded under case 42.",
  decision: "close_provider_handoff",
  recorded_at: recorded,
};
const page = (id = authorizationId) =>
  RefundCasePage({
    params: Promise.resolve({ authorizationId: id }),
    searchParams: Promise.resolve({}),
  });

beforeAll(() => {
  if (!AbortSignal.timeout)
    Object.defineProperty(AbortSignal, "timeout", {
      configurable: true,
      value: () => new AbortController().signal,
    });
});
beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: actor, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal: response });
  response.mockResolvedValue({
    data: { case: item, count: 1, rows: [saved] },
    error: null,
  });
  jest.mocked(getDepositRefundDispatchAccounts).mockReturnValue([
    {
      merchantId,
      keyId,
      channelId: lastActionId,
      apiKey: "synthetic",
    },
  ]);
});

test("shows a reopened exact case, its evidence, workflow and operator history", async () => {
  render(await page());
  expect(rpc).toHaveBeenCalledWith("get_admin_lease_deposit_refund_case", {
    p_actor_id: actor,
    p_authorization_id: authorizationId,
    p_offset: 0,
  });
  expect(screen.getByText("Reopened")).toBeVisible();
  expect(screen.getByText(saved.note)).toBeVisible();
  expect(screen.getByText(actor)).toBeVisible();
  expect(screen.getByRole("combobox", { name: "Case outcome" })).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Case note" })).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Save case outcome" }),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: /statement’s payment evidence/ }),
  ).toHaveAttribute(
    "href",
    `/admin/deposit-refund-evidence?statement=${statementId}`,
  );
  expect(screen.queryByText("hidden-provider-key")).not.toBeInTheDocument();
});

test("keeps the audit visible and actions closed once admin work is completed", async () => {
  response.mockResolvedValue({
    data: { case: { ...item, state: "closed" }, count: 1, rows: [saved] },
    error: null,
  });
  render(await page());
  expect(screen.getByText("Closed")).toBeVisible();
  expect(screen.getByText(saved.note)).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Save case outcome" }),
  ).not.toBeInTheDocument();
});

test("distinguishes an uncertain payout from a verified outcome without offering another send", async () => {
  response.mockResolvedValue({
    data: {
      case: item,
      count: 0,
      rows: [],
      dispatch_recheck_available: true,
      dispatch_recheck_account: binding,
      dispatch_rechecked_at: recorded,
      dispatch_recovery: null,
    },
    error: null,
  });
  render(await page());
  const status = screen.getByRole("region", { name: "Payout status" });
  expect(status).toHaveTextContent("Transfer outcome unconfirmed");
  expect(status).toHaveTextContent(/hold stays in place/);
  expect(
    screen.getByText(/last inconclusive check/i).querySelector("time"),
  ).toHaveAttribute("datetime", recorded);
  expect(screen.queryByText(merchantId)).toBeNull();
  expect(screen.queryByText(keyId)).toBeNull();
  expect(
    screen.getByRole("button", { name: "Check PalPluss again" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", {
      name: "Close request and release payout hold",
    }),
  ).not.toBeInTheDocument();
});

test("shows an explicit release action only when durable evidence permits closure", async () => {
  const proof = {
    case: item,
    count: 0,
    rows: [],
    dispatch_recheck_available: false,
    dispatch_recovery: "EXPIRED",
    dispatch_release_available: true,
  };
  jest.mocked(getDepositRefundDispatchAccounts).mockReturnValue([]);
  response.mockResolvedValue({ data: proof, error: null });
  const view = render(await page());
  expect(screen.getByText("PalPluss confirmed no transfer")).toBeVisible();
  expect(screen.getByText(/separate authorization/)).toBeVisible();
  expect(
    screen.getByRole("button", {
      name: "Close request and release payout hold",
    }),
  ).toBeVisible();

  response.mockResolvedValue({
    data: { ...proof, dispatch_release_available: false },
    error: null,
  });
  view.rerender(await page());
  expect(screen.getByText("Non-send evidence needs review")).toBeVisible();
  expect(screen.getByText(/hold stays in place/)).toBeVisible();
  expect(
    screen.queryByRole("button", {
      name: "Close request and release payout hold",
    }),
  ).toBeNull();

  response.mockResolvedValue({
    data: {
      ...proof,
      case: { ...item, state: "closed" },
      count: 1,
      rows: [{ ...saved, decision: "close_confirmed_non_send" }],
      dispatch_closed: true,
      dispatch_release_available: false,
    },
    error: null,
  });
  view.rerender(await page());
  expect(screen.getByText(/hold was released/)).toBeVisible();
  expect(
    screen.getByText("Closed request and released payout hold"),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", {
      name: "Close request and release payout hold",
    }),
  ).toBeNull();
});

test("shows the queued check and pauses requests when the worker is unavailable", async () => {
  const waiting = {
    case: item,
    count: 0,
    rows: [],
    dispatch_recheck_available: true,
    dispatch_recheck_account: binding,
    dispatch_recheck_pending: true,
  };
  response.mockResolvedValue({ data: waiting, error: null });
  const view = render(await page());
  expect(screen.getByRole("status")).toHaveTextContent(
    "PalPluss status check queued.",
  );
  expect(
    screen.getByRole("link", { name: "Refresh payout status" }),
  ).toHaveAttribute(
    "href",
    `/admin/deposit-refund-evidence/cases/${authorizationId}`,
  );
  expect(
    screen.queryByRole("button", { name: "Check PalPluss again" }),
  ).toBeNull();

  jest.mocked(getDepositRefundDispatchAccounts).mockReturnValue([]);
  response.mockResolvedValue({
    data: { ...waiting, dispatch_recheck_pending: false },
    error: null,
  });
  view.rerender(await page());
  expect(
    screen.getByText("PalPluss checks are paused for this payout account."),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Check PalPluss again" }),
  ).toBeNull();
});

test("denies non-admin requests and rejects a database result for another case", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValueOnce({ userId: null, error: "admin required" });
  await expect(page()).rejects.toThrow("not found");
  await expect(page("invalid")).rejects.toThrow("not found");
  expect(rpc).not.toHaveBeenCalled();
  response.mockResolvedValue({
    data: {
      case: { ...item, authorization_id: actor, reference: `DF-${actor}` },
      count: 0,
      rows: [],
    },
    error: null,
  });
  render(await page());
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Couldn’t load the refund case.",
  );
  expect(screen.queryByText(`DF-${actor}`)).not.toBeInTheDocument();
});
