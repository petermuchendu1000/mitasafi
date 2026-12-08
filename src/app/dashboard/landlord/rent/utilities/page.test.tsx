import { fireEvent, render, screen, within } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import LandlordUtilityInvoices from "./page";
import { issueUtilityInvoice, voidUtilityInvoice } from "./utility-actions";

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
jest.mock("./utility-actions", () => ({
  issueUtilityInvoice: jest.fn(),
  voidUtilityInvoice: jest.fn(),
}));

const actor = "30000000-0000-4000-8000-000000000001";
const lease = "30000000-0000-4000-8000-00000000000a";
const foreign = "30000000-0000-4000-8000-000000000004";
const paidId = "30000000-0000-4000-8000-000000000005";
const unpaidId = "30000000-0000-4000-8000-000000000006";
const processingId = "30000000-0000-4000-8000-000000000007";
const baseline = {
  id: paidId,
  lease_id: lease,
  unit_label: "Acacia Court · Unit A8",
  category: "water",
  period: "2026-11",
  due_on: "2026-11-28",
  amount: 260,
  status: "paid",
  needs_review: true,
  paid_on: "2026-11-29",
  receipt: "TEST11",
  previous: 100,
  current: 120,
  rate: 13,
};
const unpaid = {
  ...baseline,
  id: unpaidId,
  category: "internet",
  status: "unpaid",
  needs_review: false,
  paid_on: null,
  receipt: null,
  previous: null,
  current: null,
  rate: null,
};
const processing = {
  ...unpaid,
  id: processingId,
  category: "electricity",
  status: "processing",
};
const rpc = jest.fn();
const respond = jest.fn();
const report = {
  count: 26,
  rows: [baseline, unpaid, processing],
  eligible_leases: [{ id: lease, unit_label: baseline.unit_label }],
};
const page = (query: { page?: string; lease?: string | string[] } = {}) =>
  LandlordUtilityInvoices({ searchParams: Promise.resolve(query) });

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
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: false }],
    error: null,
  });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal: respond });
  respond.mockResolvedValue({ data: report, error: null });
});

test("preselects an explicitly scoped lease and preserves scope on pagination", async () => {
  render(await page({ lease: lease.toUpperCase(), page: "2" }));
  expect(rpc).toHaveBeenCalledWith("get_utility_invoices", {
    p_actor_id: actor,
    p_side: "landlord",
    p_limit: 25,
    p_offset: 25,
    p_lease_id: lease,
  });
  expect(screen.getByRole("combobox", { name: "Lease" })).toHaveValue(lease);
  expect(screen.getByRole("link", { name: "Monthly billing" })).toHaveAttribute(
    "href",
    `/dashboard/landlord/rent/utilities/schedules?lease=${lease}`,
  );
  expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
    "href",
    `/dashboard/landlord/rent/utilities?lease=${lease}#utility-invoices`,
  );
});

test("shows a paid receipt, processing state and confirmed cancel affordance for unpaid only", async () => {
  render(await page());
  const history = within(
    screen.getByRole("region", { name: "Issued invoices" }),
  );
  expect(
    history.getByRole("link", { name: /View receipt TEST11/ }),
  ).toHaveAttribute("href", `/api/payments/utilities/receipts/${paidId}`);
  expect(history.getByText("100 → 120 m³")).toBeVisible();
  expect(history.getByText("Payment in progress")).toBeVisible();
  expect(history.getByText("Needs review")).toBeVisible();
  expect(
    history.getAllByRole("button", { name: "Cancel invoice" }),
  ).toHaveLength(1);
  fireEvent.click(history.getByRole("button", { name: "Cancel invoice" }));
  expect(history.getByText("Cancel this unpaid charge?")).toHaveFocus();
  expect(
    history.getByRole("button", { name: "Confirm cancellation" }),
  ).toBeVisible();
  expect(voidUtilityInvoice).not.toHaveBeenCalled();
});

test("requires review of exact metered amount and does not offer metering for internet", async () => {
  render(await page({ lease }));
  const form = within(
    screen.getByRole("region", { name: "Issue a utility invoice" }),
  );
  const category = form.getByRole("combobox", { name: "Utility" });
  fireEvent.change(category, { target: { value: "internet" } });
  expect(
    form.queryByRole("radio", { name: "Meter readings" }),
  ).not.toBeInTheDocument();
  fireEvent.change(category, { target: { value: "water" } });
  fireEvent.click(form.getByRole("radio", { name: "Meter readings" }));
  fireEvent.change(form.getByLabelText("Billing month"), {
    target: { value: "2026-11" },
  });
  fireEvent.change(form.getByLabelText("Due date"), {
    target: { value: "2026-11-24" },
  });
  fireEvent.change(form.getByLabelText("Previous reading (m³)"), {
    target: { value: "100" },
  });
  fireEvent.change(form.getByLabelText("Current reading (m³)"), {
    target: { value: "101.005" },
  });
  fireEvent.change(form.getByLabelText("Rate (KES per m³)"), {
    target: { value: "1" },
  });
  fireEvent.click(form.getByRole("button", { name: "Review invoice" }));
  expect(
    form.getByRole("heading", { name: "Confirm utility invoice" }),
  ).toHaveFocus();
  expect(form.getByText("KES 1.01")).toBeVisible();
  expect(form.getByText("1.005 m³ × KES 1 per m³")).toBeVisible();
  expect(issueUtilityInvoice).not.toHaveBeenCalled();
});

test("does not fall back to an all-lease invoice view on invalid or unauthorized scope", async () => {
  const view = render(await page({ lease: [lease, foreign] }));
  expect(
    screen.getByRole("heading", { name: "Lease unavailable" }),
  ).toBeVisible();
  expect(rpc).not.toHaveBeenCalled();
  respond.mockResolvedValueOnce({ data: null, error: null });
  view.rerender(await page({ lease: foreign }));
  expect(
    screen.getByRole("heading", { name: "Lease unavailable" }),
  ).toBeVisible();
  view.rerender(await page({ lease: foreign }));
  expect(
    screen.getByRole("heading", { name: "Couldn’t load utility invoices" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("region", { name: "Issued invoices" }),
  ).not.toBeInTheDocument();
});
