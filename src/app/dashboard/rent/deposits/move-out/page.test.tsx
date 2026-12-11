import type { ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { readDepositRefundPayment } from "@/lib/landlord/lease-deposit-refund-payment";
import { readMoveOutSettlements } from "@/lib/landlord/lease-move-out-report";
import { createClient } from "@/lib/supabase/server";
import { respondToMoveOut } from "./actions";
import TenantMoveOut from "./page";

jest.mock("next/navigation", () => ({
  redirect: (target: string) => {
    throw new Error(target);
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
jest.mock("@/lib/landlord/lease-move-out-report", () => ({
  readMoveOutSettlements: jest.fn(),
}));
jest.mock("@/lib/landlord/lease-deposit-refund-payment", () => ({
  readDepositRefundPayment: jest.fn(),
}));
jest.mock("@/lib/services/dashboard", () => ({
  getCustomerUnreadMessageCount: async () => 0,
}));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("./actions", () => ({ respondToMoveOut: jest.fn() }));

const actor = "642bead1-58f8-4a06-90b2-1d349b2a04fc";
const lease = "8e7bdca4-aa54-408c-8ba5-0104060068be";
const statementId = "76f8c1d2-ed10-4790-a53e-73d5d2d7250e";
const firstId = "1a23970c-437e-4163-9542-828e0f5797a0";
const published = {
  id: statementId,
  lease_id: lease,
  version: 2,
  status: "proposed" as const,
  held: 16000.25,
  currency: "KES",
  deductions: 325.25,
  return_amount: 15675,
  items: [
    {
      category: "keys" as const,
      description: "Replace the missing key",
      amount: 325.25,
      evidence_reference: "Inventory #14",
    },
  ],
  note: null,
  request_reason: null,
  published_at: "2026-12-08T10:00:00+03:00",
  decided_at: null,
};
const history = {
  ...published,
  id: firstId,
  version: 1,
  status: "superseded" as const,
  request_reason: "Please check the invoice amount.",
};
const record = {
  lease_id: lease,
  unit_label: "Birch Court · A3",
  ended_on: "2026-12-02",
  held: 16000.25,
  currency: "KES",
  can_publish: false,
  latest: published,
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(readDepositRefundPayment).mockResolvedValue({ state: "missing" });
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

test("shows the tenant posted deductions and the remaining held balance", async () => {
  const latest = {
    ...published,
    status: "agreed" as const,
    decided_at: "2026-12-08T11:00:00+03:00",
  };
  jest.mocked(readMoveOutSettlements).mockResolvedValue({
    state: "ready",
    data: {
      count: 1,
      rows: [
        {
          ...record,
          latest,
          held: 15675,
          refund_needs_review: false,
          deductions_posted_at: "2026-12-08T12:00:00+03:00",
        },
      ],
      history: [latest],
    },
  });
  render(await TenantMoveOut({ searchParams: Promise.resolve({ lease }) }));
  expect(screen.getByText(/Agreed deductions recorded on/)).toHaveTextContent(
    "KES 15,675 still held.",
  );
  expect(
    screen.queryByRole("button", { name: "Record agreed deductions" }),
  ).not.toBeInTheDocument();
});

test("checks scoped agreed payment evidence before claiming a refund is due", async () => {
  const agreed = {
    ...published,
    status: "agreed" as const,
    decided_at: "2026-12-08T11:00:00+03:00",
  };
  jest.mocked(readMoveOutSettlements).mockResolvedValue({
    state: "ready",
    data: {
      count: 1,
      rows: [{ ...record, latest: agreed }],
      history: [agreed],
    },
  });
  const data = {
    statement_id: statementId,
    lease_id: lease,
    unit_label: record.unit_label,
    authorization_id: firstId,
    status: "confirmed" as const,
    amount: agreed.return_amount,
    currency: "KES" as const,
    receipt: "REF123456A",
    paid_on: "2026-12-08",
    reference: "DREFUNDTESTTEST",
  };

  jest
    .mocked(readDepositRefundPayment)
    .mockResolvedValue({ state: "ready", data });
  const view = render(
    await TenantMoveOut({ searchParams: Promise.resolve({ lease }) }),
  );
  expect(readDepositRefundPayment).toHaveBeenCalledWith({
    actor,
    side: "tenant",
    statementId,
  });
  expect(screen.getByText("Refund sent")).toBeVisible();
  expect(screen.queryByText("Refund due")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Refund details" })).toHaveAttribute(
    "href",
    `/dashboard/rent/deposits/refunds?statement=${statementId}`,
  );

  jest
    .mocked(readDepositRefundPayment)
    .mockResolvedValue({ state: "ready", data: { ...data, status: "review" } });
  view.rerender(
    await TenantMoveOut({ searchParams: Promise.resolve({ lease }) }),
  );
  expect(screen.getByText("Refund needs review")).toBeVisible();
  expect(screen.queryByText("Refund sent")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Refund details" })).toBeVisible();

  jest
    .mocked(readDepositRefundPayment)
    .mockResolvedValue({ state: "unavailable" });
  view.rerender(
    await TenantMoveOut({ searchParams: Promise.resolve({ lease }) }),
  );
  expect(screen.getByText("Couldn’t check your refund status.")).toBeVisible();
  expect(screen.queryByText("Refund due")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Refund details" }),
  ).not.toBeInTheDocument();
});

test("shows itemized deductions and protected history and sends the change reason for the displayed version", async () => {
  jest.mocked(readMoveOutSettlements).mockResolvedValue({
    state: "ready",
    data: { count: 1, rows: [record], history: [published, history] },
  });
  jest.mocked(respondToMoveOut).mockResolvedValue({
    message: "Your request was shared with your landlord.",
  });
  render(await TenantMoveOut({ searchParams: Promise.resolve({ lease }) }));

  expect(readMoveOutSettlements).toHaveBeenCalledWith({
    actor,
    side: "tenant",
    leaseId: lease,
    page: 1,
  });
  expect(
    screen.getAllByText("Inventory #14", { exact: false })[0],
  ).toBeVisible();
  expect(screen.getAllByText("KES 15,675")[0]).toBeVisible();
  expect(
    screen.getByText("Version 1 · Replaced by a newer version"),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: /View statement document version 2/ }),
  ).toHaveAttribute(
    "href",
    `/api/leases/move-out/${statementId}?lease=${lease}`,
  );
  fireEvent.click(screen.getByRole("button", { name: "Request changes" }));
  fireEvent.change(screen.getByLabelText("What needs to change?"), {
    target: { value: "I returned two keys." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send change request" }));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "shared with your landlord",
  );
  const [statement, , form] = jest.mocked(respondToMoveOut).mock.calls[0];
  expect(statement).toBe(statementId);
  expect(form.get("action")).toBe("request_changes");
  expect(form.get("reason")).toBe("I returned two keys.");
});

test("an accepted statement shows refund due and cannot be accepted again from the screen", async () => {
  const agreed = {
    ...published,
    status: "agreed" as const,
    decided_at: "2026-12-08T11:00:00+03:00",
  };
  jest.mocked(readMoveOutSettlements).mockResolvedValue({
    state: "ready",
    data: {
      count: 1,
      rows: [{ ...record, latest: agreed }],
      history: [agreed],
    },
  });
  render(await TenantMoveOut({ searchParams: Promise.resolve({ lease }) }));
  expect(screen.getByText("Refund due")).toBeVisible();
  expect(screen.getByText("No refund payment is recorded here.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Refund details" })).toHaveAttribute(
    "href",
    `/dashboard/rent/deposits/refunds?statement=${statementId}`,
  );
  expect(
    screen.queryByRole("button", { name: "Accept statement" }),
  ).not.toBeInTheDocument();
  expect(respondToMoveOut).not.toHaveBeenCalled();
});

test("foreign lease scope has no controls or statement", async () => {
  jest.mocked(readMoveOutSettlements).mockResolvedValue({ state: "lease" });
  render(await TenantMoveOut({ searchParams: Promise.resolve({ lease }) }));
  expect(screen.getByText("This lease is unavailable.")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Accept statement" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: /View statement document/ }),
  ).not.toBeInTheDocument();
});

test("keeps the agreed amount visible as historical when the current deposit requires review", async () => {
  const agreed = {
    ...published,
    status: "agreed" as const,
    decided_at: "2026-12-08T11:00:00+03:00",
  };
  jest.mocked(readMoveOutSettlements).mockResolvedValue({
    state: "ready",
    data: {
      count: 1,
      rows: [
        {
          ...record,
          held: 15500.25,
          latest: agreed,
          refund_needs_review: true,
        },
      ],
      history: [agreed],
    },
  });
  render(await TenantMoveOut({ searchParams: Promise.resolve({ lease }) }));
  expect(screen.getByText("Refund needs review")).toBeVisible();
  expect(screen.getByText("Agreed refund")).toBeVisible();
  expect(screen.queryByText("Refund due")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Refund details" }),
  ).not.toBeInTheDocument();
  expect(screen.getByText("KES 15,675")).toBeVisible();
});
