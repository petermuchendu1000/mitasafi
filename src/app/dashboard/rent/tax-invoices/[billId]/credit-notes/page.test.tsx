import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import TenantCreditNotesPage from "./page";

jest.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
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
  getCustomerUnreadMessageCount: async () => 0,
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
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: mockRpc }),
}));

const actor = "7612a8a1-e903-4aa4-b5b6-028a0a91cc8c";
const bill = "c30d22f9-fcc8-42cc-a399-58930aa5b544";
const invoice = {
  id: "b9d60cee-bccf-42c1-98c9-25e289f58e40",
  bill_id: bill,
  month: "2026-11",
  amount: 11000.25,
  currency: "KES",
  unit_label: "C4",
  bill_issued_on: "2026-11-01",
  state: "issued",
  invoice_number: "TEST/INVOICE/3",
  issued_on: "2026-11-02",
};
const note = {
  id: "70aeffd4-253b-40fa-8c72-c8e7d4f5633a",
  kind: "partial",
  amount: 1950.15,
  reason: "agreed_reduction",
  requested_on: "2026-12-01",
  state: "issued",
  note_number: "TEST/CREDIT/3",
  issued_on: "2026-12-02",
};
const mockGetUser = jest.fn();
const mockRpc = jest.fn();
const nodeTimeout = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");

function show(notes: unknown, original: unknown = invoice) {
  mockRpc.mockImplementation((name: string) => ({
    abortSignal: jest.fn().mockResolvedValue({
      data: name === "get_tenant_rent_etims_credit_notes" ? notes : original,
      error: null,
    }),
  }));
  return TenantCreditNotesPage({ params: Promise.resolve({ billId: bill }) });
}

beforeAll(() => {
  Object.defineProperty(AbortSignal, "timeout", {
    configurable: true,
    value: () => new AbortController().signal,
  });
});
afterAll(() => {
  if (nodeTimeout) Object.defineProperty(AbortSignal, "timeout", nodeTimeout);
  else Reflect.deleteProperty(AbortSignal, "timeout");
});
beforeEach(() => {
  mockGetUser.mockReset().mockResolvedValue({ data: { user: { id: actor } } });
  mockRpc.mockReset();
});

test("shows the original and issued credit note as separately authorized documents", async () => {
  render(await show({ notes: [note] }));
  expect(mockRpc).toHaveBeenCalledWith("get_tenant_rent_etims_credit_notes", {
    p_actor_id: actor,
    p_bill_id: bill,
  });
  expect(screen.getByText("Original invoice TEST/INVOICE/3")).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Download original invoice" }),
  ).toHaveAttribute("href", `/api/payments/rent/tax-invoices/${bill}`);
  expect(
    screen.getByRole("link", { name: /download credit note/i }),
  ).toHaveAttribute("href", `/api/payments/rent/tax-credit-notes/${note.id}`);
});

test("shows the authorized empty state without showing a download", async () => {
  render(await show({ notes: [] }));
  expect(
    screen.getByText("No credit notes have been issued for this invoice."),
  ).toBeVisible();
  expect(
    screen.queryByRole("link", { name: /download credit note/i }),
  ).not.toBeInTheDocument();
});

test("rejects unissued rows and hides unavailable invoices", async () => {
  await expect(show(null)).rejects.toThrow("not found");
  render(
    await show({
      notes: [{ ...note, state: "queued", note_number: null, issued_on: null }],
    }),
  );
  expect(screen.getByText("Couldn’t load the credit notes.")).toBeVisible();
  expect(
    screen.queryByRole("link", { name: /download/i }),
  ).not.toBeInTheDocument();
});
