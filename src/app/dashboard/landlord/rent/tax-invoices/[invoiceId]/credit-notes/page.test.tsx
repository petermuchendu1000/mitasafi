import { fireEvent, render, screen, within } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { requestCreditNote } from "./actions";
import LandlordCreditNotes from "./page";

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
jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: jest.fn(),
  getCachedRoles: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("./actions", () => ({
  requestCreditNote: jest.fn(),
  cancelCreditNote: jest.fn(),
}));

const actor = "30000000-0000-4000-8000-000000000001";
const invoiceId = "30000000-0000-4000-8000-00000000000a";
const billId = "30000000-0000-4000-8000-000000000003";
const noteId = "30000000-0000-4000-8000-000000000004";
const queuedId = "30000000-0000-4000-8000-000000000005";
const processingId = "30000000-0000-4000-8000-000000000006";
const reviewId = "30000000-0000-4000-8000-000000000007";
const report = {
  invoice: {
    id: invoiceId,
    bill_id: billId,
    month: "2026-12",
    amount: 1000.15,
    currency: "KES",
    unit_label: "B2",
    invoice_number: "INV-20",
    issued_on: "2026-12-01",
  },
  remaining: 800.15,
  can_request_partial: false,
  can_request_full: true,
  notes: [
    {
      id: noteId,
      kind: "partial",
      reason: "billing_error",
      amount: 200,
      state: "issued",
      requested_on: "2026-12-02",
      note_number: "CN-1",
      issued_on: "2026-12-03",
    },
  ],
};
const rpc = jest.fn();
const response = jest.fn();
const page = (id = invoiceId) =>
  LandlordCreditNotes({ params: Promise.resolve({ invoiceId: id }) });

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
  rpc.mockReturnValue({ abortSignal: response });
  response.mockResolvedValue({ data: report, error: null });
});

test("shows the original invoice and prepares an exact full residual without submitting", async () => {
  render(await page(invoiceId.toUpperCase()));
  expect(rpc).toHaveBeenCalledWith("get_landlord_rent_etims_credit_notes", {
    p_actor_id: actor,
    p_invoice_id: invoiceId,
  });
  expect(
    screen.getByRole("link", { name: "Download original invoice" }),
  ).toHaveAttribute("href", `/api/payments/rent/tax-invoices/${billId}`);
  const form = within(
    screen.getByRole("region", { name: "Request a credit note" }),
  );
  expect(
    form.queryByRole("radio", { name: "Partial amount" }),
  ).not.toBeInTheDocument();
  expect(
    form.getByRole("radio", { name: /Full remaining amount.*KES 800.15/ }),
  ).toBeChecked();
  fireEvent.change(form.getByLabelText("Reason"), {
    target: { value: "supply_cancelled" },
  });
  fireEvent.click(form.getByRole("button", { name: "Review request" }));
  expect(
    form.getByRole("heading", { name: "Confirm credit note request" }),
  ).toHaveFocus();
  expect(form.getByText("KES 800.15")).toBeVisible();
  expect(
    form.getByRole("button", { name: "Submit credit note request" }),
  ).toBeDisabled();
  expect(requestCreditNote).not.toHaveBeenCalled();
  const consent = form.getByRole("checkbox");
  fireEvent.click(consent);
  const submit = form.getByRole("button", {
    name: "Submit credit note request",
  });
  expect(submit).toBeEnabled();
  submit.closest("form")?.reset();
  expect(consent).toBeChecked();
  expect(submit).toBeEnabled();
});

test("offers downloads only for issued notes and cancellation only for queued notes", async () => {
  const pendingNote = {
    ...report.notes[0],
    id: queuedId,
    state: "queued",
    note_number: null,
    issued_on: null,
  };
  response.mockResolvedValueOnce({
    data: {
      ...report,
      can_request_full: false,
      notes: [
        ...report.notes,
        { ...pendingNote, id: reviewId, state: "review" },
        pendingNote,
        { ...pendingNote, id: processingId, state: "processing" },
      ],
    },
    error: null,
  });
  render(await page());
  expect(
    screen.getByText("A credit note request is already in progress."),
  ).toBeVisible();
  const history = within(
    screen.getByRole("region", { name: "Credit note history" }),
  );
  expect(
    history.getAllByRole("link", { name: /download credit note/i }),
  ).toHaveLength(1);
  expect(
    history.getByRole("link", { name: /download credit note/i }),
  ).toHaveAttribute("href", `/api/payments/rent/tax-credit-notes/${noteId}`);
  expect(
    history.getAllByRole("button", { name: "Cancel request" }),
  ).toHaveLength(1);
  expect(history.getByText("Awaiting confirmation")).toBeVisible();
});

test("rejects a partial request for the full amount before preview", async () => {
  response.mockResolvedValueOnce({
    data: {
      ...report,
      remaining: 1000.15,
      can_request_partial: true,
      notes: [],
    },
    error: null,
  });
  render(await page());
  fireEvent.change(screen.getByLabelText("Reason"), {
    target: { value: "billing_error" },
  });
  const amount = screen.getByLabelText("Amount (KES)");
  fireEvent.change(amount, { target: { value: "1000.15" } });
  const review = screen.getByRole("button", { name: "Review request" });
  fireEvent.click(review);
  expect(screen.getByRole("alert")).toHaveTextContent("below KES 1,000.15");
  fireEvent.change(amount, { target: { value: "1000.14" } });
  fireEvent.click(review);
  expect(
    screen.getByRole("heading", { name: "Confirm credit note request" }),
  ).toBeVisible();
  expect(screen.getByText("KES 1,000.14")).toBeVisible();
});

test("handles role denial and a missing owned invoice separately from outage", async () => {
  jest.mocked(getCachedRoles).mockResolvedValueOnce({
    roles: [{ role: "service_provider", isVerified: true }],
    error: null,
  });
  await expect(page()).rejects.toThrow("/dashboard");
  expect(rpc).not.toHaveBeenCalled();
  response.mockResolvedValueOnce({ data: null, error: null });
  await expect(page()).rejects.toThrow("not found");
  response.mockResolvedValueOnce({ data: null, error: { message: "private" } });
  render(await page());
  expect(
    screen.getByRole("heading", { name: "Couldn’t load this tax invoice" }),
  ).toBeVisible();
  expect(screen.queryByText("private")).not.toBeInTheDocument();
});
