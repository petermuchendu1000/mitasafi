import { render, screen, within } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import LandlordTaxInvoices from "./page";

jest.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(url);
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
const bill = "30000000-0000-4000-8000-000000000002";
const issued = {
  id: "30000000-0000-4000-8000-000000000003",
  bill_id: bill,
  month: "2026-11",
  amount: 10_400.25,
  currency: "KES",
  unit_label: "A8",
  state: "issued",
  invoice_number: "INV-TST-020",
  bill_issued_on: "2026-11-05",
  issued_on: "2026-12-02",
};
const queued = {
  ...issued,
  id: "30000000-0000-4000-8000-000000000004",
  bill_id: "30000000-0000-4000-8000-000000000005",
  state: "queued",
  invoice_number: null,
  issued_on: null,
};
const inReview = {
  ...queued,
  id: "30000000-0000-4000-8000-000000000006",
  bill_id: "30000000-0000-4000-8000-000000000007",
  state: "review",
};
const processing = {
  ...queued,
  id: "30000000-0000-4000-8000-000000000008",
  bill_id: "30000000-0000-4000-8000-000000000009",
  state: "processing",
};
const rpc = jest.fn();
const response = jest.fn();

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
  rpc.mockReturnValue({ abortSignal: response });
  response.mockResolvedValue({
    data: {
      configured_leases: 3,
      count: 4,
      rows: [issued, queued, inReview, processing],
    },
    error: null,
  });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

test("keeps the rent bill date, fiscal issue date and authenticated tax document distinct", async () => {
  render(await LandlordTaxInvoices());
  expect(rpc).toHaveBeenCalledWith("get_landlord_rent_etims", {
    p_actor_id: actor,
    p_limit: 25,
    p_offset: 0,
  });
  expect(
    screen.getByRole("region", { name: "Leases configured for eTIMS" }),
  ).toHaveTextContent("3");
  const [document, pending, review, active] = screen.getAllByRole("listitem");
  expect(document).toHaveTextContent("Rent bill issued5 Nov 2026");
  expect(document).toHaveTextContent("Tax invoice issued2 Dec 2026");
  expect(document).toHaveTextContent("Invoice numberINV-TST-020");
  expect(
    within(document).getByRole("link", { name: /Download tax invoice/ }),
  ).toHaveAttribute("href", `/api/payments/rent/tax-invoices/${bill}`);
  expect(
    within(document).getByRole("link", { name: /Credit notes for invoice/ }),
  ).toHaveAttribute(
    "href",
    `/dashboard/landlord/rent/tax-invoices/${issued.id}/credit-notes`,
  );
  expect(within(pending).getByText("Queued")).toBeVisible();
  expect(within(review).getByText("Needs review")).toBeVisible();
  expect(within(active).getByText("Awaiting confirmation")).toBeVisible();
  expect(
    screen.getAllByRole("link", { name: /Download tax invoice/ }),
  ).toHaveLength(1);
  expect(
    screen.getAllByRole("link", { name: /Credit notes for invoice/ }),
  ).toHaveLength(1);
  expect(
    screen.queryByRole("link", { name: /receipt/i }),
  ).not.toBeInTheDocument();
});

test("paginates scoped records and leaves a way back for empty distant pages", async () => {
  response.mockResolvedValueOnce({
    data: { configured_leases: 0, count: 2, rows: [] },
    error: null,
  });
  render(
    await LandlordTaxInvoices({ searchParams: Promise.resolve({ page: "3" }) }),
  );
  expect(rpc).toHaveBeenCalledWith("get_landlord_rent_etims", {
    p_actor_id: actor,
    p_limit: 25,
    p_offset: 50,
  });
  expect(
    screen.getByText("No leases are set up for new eTIMS invoices."),
  ).toBeVisible();
  expect(screen.getByText("No tax invoices on this page.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
    "href",
    "/dashboard/landlord/rent/tax-invoices?page=2#invoice-activity",
  );
  expect(screen.queryByRole("link", { name: "Next" })).not.toBeInTheDocument();
});

test("shows a retry rather than empty data when the scoped report fails", async () => {
  response.mockResolvedValueOnce({
    data: null,
    error: { message: "private diagnostic" },
  });
  render(await LandlordTaxInvoices());
  expect(
    screen.getByRole("heading", { name: "Couldn’t load tax invoices" }),
  ).toBeVisible();
  expect(
    screen.queryByText("No tax invoice activity yet."),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("private diagnostic")).not.toBeInTheDocument();
});

test("blocks unsigned visitors and non-landlord roles before the service call", async () => {
  jest
    .mocked(getCachedUser)
    .mockResolvedValueOnce({ user: null, error: "missing session" });
  await expect(LandlordTaxInvoices()).rejects.toThrow("/login?redirectTo=");
  jest.mocked(getCachedRoles).mockResolvedValueOnce({
    roles: [{ role: "service_provider", isVerified: true }],
    error: null,
  });
  await expect(LandlordTaxInvoices()).rejects.toThrow("/dashboard");
  expect(rpc).not.toHaveBeenCalled();
});
