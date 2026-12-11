import { fireEvent, render, screen, within } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { readMoveOutSettlements } from "@/lib/landlord/lease-move-out-report";
import { readDepositRefundPayment } from "@/lib/landlord/lease-deposit-refund-payment";
import type {
  MoveOutRecord,
  MoveOutStatement,
} from "@/lib/landlord/lease-move-out";
import { publishMoveOutStatement } from "./actions";
import LandlordMoveOutPage from "./page";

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
jest.mock("@/lib/landlord/lease-move-out-report", () => ({
  readMoveOutSettlements: jest.fn(),
}));
jest.mock("@/lib/landlord/lease-deposit-refund-payment", () => ({
  readDepositRefundPayment: jest.fn(),
}));
jest.mock("./actions", () => ({
  postMoveOutDeductions: jest.fn(),
  publishMoveOutStatement: jest.fn(),
}));

const actor = "30000000-0000-4000-8000-000000000001";
const lease = "30000000-0000-4000-8000-00000000000a";
const older = "30000000-0000-4000-8000-000000000004";
const latestId = "30000000-0000-4000-8000-000000000005";
const draftScope = "7".repeat(64);
const base = {
  lease_id: lease,
  unit_label: "Acacia Court · Unit A8",
  ended_on: "2026-11-30",
  held: 200.25,
  currency: "KES",
  can_publish: true,
  draft_scope: draftScope,
  latest: null,
  blocked_reason: null,
};
const first = {
  id: older,
  lease_id: lease,
  held: 200.25,
  currency: "KES",
  version: 1,
  status: "superseded" as const,
  deductions: 100.5,
  return_amount: 99.75,
  note: "Original note",
  request_reason: null,
  published_at: "2026-12-01T08:00:00+00:00",
  decided_at: null,
  items: [
    {
      category: "repairs" as const,
      description: "Patio gate hinge",
      amount: 100.5,
      evidence_reference: "JOB-408",
    },
  ],
};
const requested = {
  ...first,
  id: latestId,
  version: 2,
  status: "changes_requested" as const,
  request_reason: "The hinge had already been repaired.",
  note: "Revised note",
  decided_at: "2026-12-02T10:00:00+00:00",
};

function read(rows: MoveOutRecord[], history: MoveOutStatement[] = []) {
  jest.mocked(readMoveOutSettlements).mockResolvedValue({
    state: "ready",
    data: { count: rows.length, rows, history },
  });
}

const page = (query: { lease?: string; page?: string } = { lease }) =>
  LandlordMoveOutPage({ searchParams: Promise.resolve(query) });

test("shows a landlord posting control for eligible agreed deductions and the posted audit status after settlement", async () => {
  const latest: MoveOutStatement = {
    ...first,
    status: "agreed",
    decided_at: "2026-12-02T10:00:00+00:00",
  };
  read([{ ...base, latest, can_publish: false, can_post_deductions: true }]);
  const view = render(await page());
  expect(
    screen.getByRole("button", { name: "Record agreed deductions" }),
  ).toBeVisible();
  expect(
    screen.getByText(
      "Apply KES 100.50 in agreed deductions to the held deposit.",
    ),
  ).toBeVisible();

  read([
    {
      ...base,
      latest,
      can_publish: false,
      held: 0,
      deductions_posted_at: "2026-12-02T14:00:00+00:00",
    },
  ]);
  view.rerender(await page());
  expect(
    screen.queryByRole("button", { name: "Record agreed deductions" }),
  ).not.toBeInTheDocument();
  expect(screen.getByText(/Agreed deductions recorded on/)).toHaveTextContent(
    "Deposit settled.",
  );
});

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(readDepositRefundPayment).mockResolvedValue({ state: "missing" });
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: { id: actor }, error: null } as Awaited<
      ReturnType<typeof getCachedUser>
    >);
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: true }],
    error: null,
  });
  jest.mocked(publishMoveOutStatement).mockResolvedValue({ success: true });
  read([base]);
});

test("supports a full deposit return with an explicit review and share step", async () => {
  render(await page());
  expect(readMoveOutSettlements).toHaveBeenCalledWith({
    actor,
    side: "landlord",
    leaseId: lease,
    page: 1,
  });
  fireEvent.click(screen.getByRole("button", { name: "Review statement" }));
  const preview = within(
    screen.getByRole("region", { name: "Review before sharing" }),
  );
  expect(preview.getByRole("heading")).toHaveFocus();
  expect(preview.getByText("No deductions.")).toBeVisible();
  expect(preview.getByText("Proposed refund")).toBeVisible();
  expect(publishMoveOutStatement).not.toHaveBeenCalled();

  fireEvent.click(preview.getByRole("button", { name: "Share with tenant" }));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Statement shared",
  );
  const submitted = jest.mocked(publishMoveOutStatement).mock.calls[0][1];
  expect(JSON.parse(String(submitted.get("statement")))).toEqual({
    lease,
    draftScope,
    previous: "",
    held: 200.25,
    items: [],
    note: "",
  });
});

test("loads a requested revision, keeps previous versions, and rejects excess or link evidence", async () => {
  read([{ ...base, latest: requested }], [requested, first]);
  render(await page());
  expect(
    screen.getByText("The hinge had already been repaired."),
  ).toBeVisible();
  expect(screen.getByText("Version 1")).toHaveTextContent(
    "Replaced by a newer version",
  );
  const editor = within(
    screen.getByRole("region", { name: "Revise statement" }),
  );
  const amount = editor.getByLabelText("Amount (KES) for deduction 1");
  expect(amount).toHaveValue("100.5");
  fireEvent.change(amount, { target: { value: "200.26" } });
  expect(editor.getByText("Deductions exceed the deposit held.")).toBeVisible();
  expect(
    editor.getByRole("button", { name: "Review statement" }),
  ).toBeDisabled();
  fireEvent.change(amount, { target: { value: "31.05" } });
  const evidence = editor.getByLabelText(
    "Evidence reference (optional) for deduction 1",
  );
  fireEvent.change(evidence, { target: { value: "https://example.test/doc" } });
  expect(
    editor.getByRole("button", { name: "Review statement" }),
  ).toBeDisabled();
  fireEvent.change(evidence, { target: { value: "JOB-408" } });
  fireEvent.click(editor.getByRole("button", { name: "Review statement" }));
  const preview = within(
    screen.getByRole("region", { name: "Review before sharing" }),
  );
  expect(preview.getByText("KES 169.20")).toBeVisible();
  fireEvent.click(
    preview.getByRole("button", { name: "Share revised statement" }),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Statement shared",
  );
  const submitted = jest.mocked(publishMoveOutStatement).mock.calls[0][1];
  expect(JSON.parse(String(submitted.get("statement")))).toMatchObject({
    previous: latestId,
    draftScope,
    items: [{ amount: 31.05 }],
  });
});

test("keeps an agreed refund due and hides revision and payout controls", async () => {
  read([
    {
      ...base,
      can_publish: false,
      latest: { ...requested, status: "agreed", request_reason: null },
    },
  ]);
  render(await page());
  expect(screen.getByText("Refund due")).toBeVisible();
  expect(
    screen.getByText(
      "The tenant agreed to this amount. The refund is still due.",
    ),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Open statement copy version 2" }),
  ).toHaveAttribute("href", `/api/leases/move-out/${latestId}?lease=${lease}`);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

test("preserves the agreed amount and flags a changed deposit for review", async () => {
  read([
    {
      ...base,
      held: 100,
      can_publish: false,
      refund_needs_review: true,
      latest: { ...requested, status: "agreed", request_reason: null },
    },
  ]);
  render(await page());
  expect(screen.getByText("Refund needs review")).toBeVisible();
  expect(
    screen.getByText("Deposit records changed after this agreement."),
  ).toBeVisible();
  expect(screen.getByText("Agreed refund")).toBeVisible();
  expect(screen.getByText("KES 99.75")).toBeVisible();
  expect(screen.queryByText("Refund due")).not.toBeInTheDocument();
});

test("explains an open or inaccessible lease without offering to share", async () => {
  read([
    {
      ...base,
      can_publish: false,
      ended_on: null,
      blocked_reason: "lease_open",
    },
  ]);
  const view = render(await page());
  expect(
    screen.getByText("A statement can be shared after the lease ends."),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Review statement" }),
  ).not.toBeInTheDocument();
  view.rerender(await page({ lease: "bad" }));
  expect(
    screen.getByRole("heading", { name: "Lease unavailable" }),
  ).toBeVisible();
  expect(readMoveOutSettlements).toHaveBeenCalledTimes(1);
});
