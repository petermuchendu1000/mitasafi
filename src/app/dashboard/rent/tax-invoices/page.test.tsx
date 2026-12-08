import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { readTenantTaxInvoices } from "./read";
import TenantTaxInvoicesPage from "./page";

jest.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));
jest.mock("@/components/landing/home-font", () => ({
  homeFont: { variable: "font" },
}));
jest.mock("@/components/dashboard/services", () => ({
  CustomerDashboardShell: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
}));
jest.mock("@/lib/services/dashboard", () => ({
  getCustomerUnreadMessageCount: jest.fn(async () => 0),
}));
jest.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: { getUser: mockGetUser },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null }) }),
      }),
    }),
  }),
}));
jest.mock("./read", () => ({ readTenantTaxInvoices: jest.fn() }));

const mockGetUser = jest.fn();
const actor = "7612a8a1-e903-4aa4-b5b6-028a0a91cc8c";
const bill = "c30d22f9-fcc8-42cc-a399-58930aa5b544";
const issued = {
  id: "b9d60cee-bccf-42c1-98c9-25e289f58e40",
  bill_id: bill,
  month: "2026-11",
  amount: 11000.25,
  currency: "KES" as const,
  unit_label: "C4",
  bill_issued_on: "2026-11-01",
  state: "issued" as const,
  invoice_number: "FIXTURE/26-3",
  issued_on: "2026-11-02",
};
const reviewing = {
  ...issued,
  id: "5695be28-2f41-4c33-9896-cd6264d80b56",
  bill_id: "4201b45f-dcf3-4f35-9fa1-5fa387afcf57",
  month: "2026-12",
  state: "review" as const,
  invoice_number: null,
  issued_on: null,
  bill_issued_on: "2026-12-03",
};

beforeEach(() => {
  mockGetUser.mockReset().mockResolvedValue({ data: { user: { id: actor } } });
  jest.mocked(readTenantTaxInvoices).mockReset();
});

test("uses only the signed-in tenant and offers a download only for an issued document", async () => {
  jest
    .mocked(readTenantTaxInvoices)
    .mockResolvedValue({ count: 2, rows: [reviewing, issued] });
  render(await TenantTaxInvoicesPage({}));
  expect(readTenantTaxInvoices).toHaveBeenCalledWith(actor, 25, 0);
  expect(screen.getByText("Needs review")).toBeVisible();
  expect(screen.getByText("FIXTURE/26-3")).toBeVisible();
  const downloads = screen.getAllByRole("link", {
    name: /download tax invoice/i,
  });
  expect(downloads).toHaveLength(1);
  expect(downloads[0]).toHaveAttribute(
    "href",
    `/api/payments/rent/tax-invoices/${bill}`,
  );
});

test("supports older records, and a failed read offers a retry instead of an empty list", async () => {
  jest.mocked(readTenantTaxInvoices).mockResolvedValue(null);
  render(
    await TenantTaxInvoicesPage({
      searchParams: Promise.resolve({ page: "3" }),
    }),
  );
  expect(readTenantTaxInvoices).toHaveBeenCalledWith(actor, 25, 50);
  expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
    "href",
    "/dashboard/rent/tax-invoices?page=3",
  );
  expect(
    screen.queryByText("No tax invoices are available yet."),
  ).not.toBeInTheDocument();
});

test("redirects signed-out visitors before any invoice lookup", async () => {
  mockGetUser.mockResolvedValue({ data: { user: null } });
  await expect(TenantTaxInvoicesPage({})).rejects.toThrow(
    "/login?redirectTo=%2Fdashboard%2Frent%2Ftax-invoices",
  );
  expect(readTenantTaxInvoices).not.toHaveBeenCalled();
});
