import { act, fireEvent, render, screen } from "@testing-library/react";
import { RentCheckout } from "../RentCheckout";

const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}));

const quote = {
  leaseId: "lease-1",
  period: "2026-11",
  amount: 30250.25,
  currency: "KES",
};
const attempt = {
  id: "attempt-1",
  status: "pending",
  amount: quote.amount,
  period: quote.period,
  receipt: null,
};
const novemberBill = {
  id: "bill-11",
  period: "2026-11",
  amount: 30250.25,
  paid: 30_500,
  balance: 0,
  dueOn: "2026-11-05",
  graceEndsOn: "2026-11-08",
  currency: "KES",
};
const olderBill = {
  ...novemberBill,
  id: "bill-10",
  period: "2026-10",
  amount: 25000,
  paid: 22500,
  balance: 2500,
  dueOn: "2026-10-05",
  graceEndsOn: "2026-10-08",
};
const fetchMock = jest.fn();
const originalFetch = global.fetch;

function response(body: unknown, status = 200) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}

function ready() {
  return response({ success: true, quote, attempt: null });
}

function show(initialPeriod?: string) {
  const viewHistory = jest.fn();
  const component = render(
    <RentCheckout
      leaseId={quote.leaseId}
      defaultPhone="+254712345678"
      onViewPayments={viewHistory}
      initialPeriod={initialPeriod}
    />,
  );
  return { ...component, viewHistory };
}

async function showForm() {
  fireEvent.click(await screen.findByRole("button", { name: "Pay by M-Pesa" }));
  return screen.getByLabelText("M-Pesa phone number");
}

function send() {
  fireEvent.click(screen.getByRole("button", { name: "Send M-Pesa prompt" }));
}

function posts() {
  return fetchMock.mock.calls.filter(
    ([, options]) => options.method === "POST",
  );
}

beforeEach(() => {
  mockRefresh.mockReset();
  fetchMock.mockReset();
  global.fetch = fetchMock;
});

const planBillId = "3f92bd4a-46e3-42d0-8646-3f31ac45ef98";
const planId = "c84abcc4-51c5-449c-bba3-6498386f43fb";
const plan = { id: planId, amount: 8_000.25, dueOn: "2026-12-05" };

function queuePlan({ balance = quote.amount, installment = plan.amount } = {}) {
  fetchMock
    .mockResolvedValueOnce(
      response({
        success: true,
        quote: {
          ...quote,
          amount: balance,
          billId: planBillId,
          plan: { ...plan, amount: installment },
        },
        attempt: null,
      }),
    )
    .mockResolvedValueOnce(
      response({ success: true, quote: null, attempt: null }),
    );
}

it("starts at the selected plan month and sends the exact installment only after explicit confirmation", async () => {
  queuePlan();
  show(quote.period);
  expect(
    await screen.findByText("Next installment KES 8,000.25"),
  ).toBeVisible();
  expect(fetchMock.mock.calls[0][0]).toBe(
    "/api/payments/rent?leaseId=lease-1&period=2026-11",
  );
  expect(
    screen.getByRole("link", { name: "View payment plan" }),
  ).toHaveAttribute("href", `/dashboard/rent/payment-plans?bill=${planBillId}`);
  expect(posts()).toHaveLength(0);
  await showForm();
  expect(
    screen.getByRole("radio", { name: /Installment KES 8,000.25/ }),
  ).toBeChecked();
  expect(posts()).toHaveLength(0);
  send();
  expect(JSON.parse(posts()[0][1].body)).toMatchObject({
    billId: planBillId,
    planId,
    expectedBalance: quote.amount,
    amount: plan.amount,
  });
  await act(async () => {});
});

it("lets the tenant pay the full plan balance as an ordinary bill payment", async () => {
  queuePlan();
  show();
  await showForm();
  fireEvent.click(
    screen.getByRole("radio", { name: /Pay in full KES 30,250.25/ }),
  );
  send();
  expect(JSON.parse(posts()[0][1].body)).toMatchObject({
    billId: planBillId,
    amount: quote.amount,
  });
  expect(JSON.parse(posts()[0][1].body)).not.toHaveProperty("planId");
  await act(async () => {});
});

it("offers only the installment when the full plan balance exceeds the M-Pesa limit", async () => {
  queuePlan({ balance: 10_000_000.25 });
  show();
  await showForm();
  expect(
    screen.queryByRole("radio", { name: /Pay in full/ }),
  ).not.toBeInTheDocument();
  send();
  expect(JSON.parse(posts()[0][1].body)).toMatchObject({
    planId,
    expectedBalance: 10_000_000.25,
    amount: plan.amount,
  });
  await act(async () => {});
});

afterEach(() => {
  global.fetch = originalFetch;
  jest.useRealTimers();
});

it("displays the exact eligible amount and month, and asks only for the phone number", async () => {
  fetchMock.mockResolvedValueOnce(ready());
  show();
  expect(await screen.findByText("November 2026")).toBeInTheDocument();
  expect(screen.getByText("KES 30,250.25")).toBeInTheDocument();
  expect(await showForm()).toHaveValue("+254712345678");
  expect(
    screen.getByText("Enter your PIN only in the M-Pesa prompt on your phone."),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText(/pin/i)).toBeNull();
  expect(posts()).toHaveLength(0);
});

it("offers no prompt if the lease cannot pay online", async () => {
  const unavailableReason =
    "Online rent payment is not available for this lease.";
  fetchMock.mockResolvedValueOnce(
    response({ success: true, quote: null, attempt: null, unavailableReason }),
  );
  show();
  expect(await screen.findByText(unavailableReason)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Pay by M-Pesa" })).toBeNull();
  expect(posts()).toHaveLength(0);
});

it("posts the checked quote and number once, then polls and shows the recorded receipt", async () => {
  jest.useFakeTimers();
  fetchMock
    .mockResolvedValueOnce(ready())
    .mockResolvedValueOnce(response({ success: true, quote: null, attempt }))
    .mockResolvedValueOnce(response({ success: true, quote: null, attempt }))
    .mockResolvedValueOnce(
      response({
        success: true,
        quote: null,
        attempt: { ...attempt, status: "confirmed", receipt: "TST22ABCDE" },
      }),
    );
  const { viewHistory } = show();
  const input = await showForm();
  fireEvent.change(input, { target: { value: "1234" } });
  send();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Enter a Kenyan M-Pesa number",
  );
  expect(posts()).toHaveLength(0);

  fireEvent.change(input, { target: { value: "0712 345 678" } });
  send();
  expect(
    screen.getByRole("button", { name: "Sending prompt…" }),
  ).toBeDisabled();
  expect(await screen.findByText("Check your phone")).toBeInTheDocument();
  expect(posts()).toHaveLength(1);
  expect(JSON.parse(posts()[0][1].body)).toEqual({
    leaseId: quote.leaseId,
    period: quote.period,
    amount: quote.amount,
    phoneNumber: "254712345678",
  });
  expect(fetchMock.mock.calls[2][0]).toBe(
    "/api/payments/rent?leaseId=lease-1&period=2026-11",
  );
  expect(screen.queryByRole("button", { name: "Pay by M-Pesa" })).toBeNull();

  await act(async () => jest.advanceTimersByTimeAsync(4000));
  expect(await screen.findByText("Rent payment received")).toBeInTheDocument();
  expect(screen.getByText("TST22ABCDE")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "View receipt" })).toHaveAttribute(
    "href",
    "/api/payments/rent/receipts/attempt-1",
  );
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "View payment history" }));
  expect(viewHistory).toHaveBeenCalledTimes(1);
});

it("requires a new status check after a payment prompt has an unknown result", async () => {
  fetchMock
    .mockResolvedValueOnce(ready())
    .mockRejectedValueOnce(new TypeError("network"))
    .mockResolvedValueOnce(
      response({
        success: true,
        quote,
        attempt: { ...attempt, status: "failed" },
      }),
    );
  show();
  await showForm();
  send();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Check payment status before trying again",
  );
  expect(screen.queryByRole("button", { name: "Pay by M-Pesa" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Check payment status" }));
  expect(
    await screen.findByRole("button", { name: "Try again with M-Pesa" }),
  ).toBeEnabled();
  expect(posts()).toHaveLength(1);
});

it("keeps the prompt locked while an existing payment is under review", async () => {
  fetchMock.mockResolvedValueOnce(
    response({
      success: true,
      quote,
      attempt: { ...attempt, status: "review" },
    }),
  );
  show();
  expect(await screen.findByText("Payment under review")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Check payment status" }),
  ).toBeEnabled();
  expect(
    screen.queryByRole("button", {
      name: /pay by M-Pesa|try again with M-Pesa/i,
    }),
  ).toBeNull();
  expect(posts()).toHaveLength(0);
});

it("reloads a changed quote before allowing a new prompt", async () => {
  fetchMock
    .mockResolvedValueOnce(ready())
    .mockResolvedValueOnce(
      response({ success: false, error: "The rent amount changed." }, 409),
    )
    .mockResolvedValueOnce(
      response({
        success: true,
        quote: { ...quote, amount: 20000 },
        attempt: null,
      }),
    );
  show();
  await showForm();
  send();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The rent amount changed.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Check payment status" }));
  expect(await screen.findByText("KES 20,000")).toBeInTheDocument();
  expect(posts()).toHaveLength(1);
});

it("cancels polling on unmount without proposing a new payment", async () => {
  jest.useFakeTimers();
  fetchMock.mockResolvedValueOnce(
    response({ success: true, quote: null, attempt }),
  );
  const { unmount } = show();
  expect(await screen.findByText("Check your phone")).toBeInTheDocument();
  unmount();
  await act(async () => jest.advanceTimersByTimeAsync(16000));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(posts()).toHaveLength(0);
});

it("separates applied credit and recorded overpayment and requotes an older bill before paying", async () => {
  const billing = {
    startsOn: "2026-10-01",
    active: true,
    selectedPeriod: "2026-11",
    bills: [novemberBill, { ...olderBill, creditApplied: 225, balance: 2275 }],
    creditBalances: [{ currency: "KES", available: 11, held: 13 }],
  };
  const olderQuote = {
    ...quote,
    period: olderBill.period,
    amount: 2275,
  };
  fetchMock
    .mockResolvedValueOnce(
      response({ success: true, billing, quote: null, attempt: null }),
    )
    .mockResolvedValueOnce(
      response({
        success: true,
        billing: { ...billing, selectedPeriod: "2026-10" },
        quote: olderQuote,
        attempt: null,
      }),
    )
    .mockResolvedValueOnce(
      response({
        success: true,
        billing: { ...billing, selectedPeriod: "2026-10" },
        quote: null,
        attempt: null,
      }),
    );
  show();
  const selector = await screen.findByLabelText("Rent bill");
  expect(selector).toHaveValue("2026-11");
  expect(screen.getByText("KES 249.75")).toBeInTheDocument();
  expect(screen.getByText("Overpayment recorded")).toBeInTheDocument();
  expect(screen.getByText("Credit available KES 11")).toBeInTheDocument();
  expect(screen.getByText("Credit under review KES 13")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Pay by M-Pesa" }),
  ).not.toBeInTheDocument();
  fireEvent.change(selector, { target: { value: "2026-10" } });
  expect(await showForm()).toBeInTheDocument();
  expect(screen.getByText("Credit applied")).toBeInTheDocument();
  expect(screen.getByText("KES 225")).toBeInTheDocument();
  expect(fetchMock.mock.calls[1][0]).toBe(
    "/api/payments/rent?leaseId=lease-1&period=2026-10",
  );
  send();
  expect(JSON.parse(posts()[0][1].body)).toMatchObject({
    period: "2026-10",
    amount: 2275,
  });
  await act(async () => {});
});

it("keeps a pending payment for a different bill visible and blocks another prompt", async () => {
  fetchMock.mockResolvedValue(
    response({
      success: true,
      billing: {
        startsOn: "2026-10-01",
        active: true,
        selectedPeriod: "2026-10",
        bills: [novemberBill, olderBill],
      },
      quote: { ...quote, period: "2026-10", amount: 2500 },
      attempt: { ...attempt, status: "review" },
    }),
  );
  show();
  expect(await screen.findByText("Payment under review")).toBeInTheDocument();
  expect(screen.getByLabelText("Rent bill")).toBeDisabled();
  expect(
    screen.queryByRole("link", { name: "View receipt" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Pay by M-Pesa" }),
  ).not.toBeInTheDocument();
});

it("defaults to full payment and submits a distinct part amount only when chosen", async () => {
  const billId = "3f92bd4a-46e3-42d0-8646-3f31ac45ef98";
  const partialQuote = { ...quote, billId, allowPartialPayment: true };
  fetchMock
    .mockResolvedValueOnce(
      response({ success: true, quote: partialQuote, attempt: null }),
    )
    .mockResolvedValueOnce(
      response({
        success: true,
        quote: null,
        attempt: { ...attempt, amount: 16000.25 },
      }),
    );
  show();
  await showForm();
  expect(screen.getByRole("radio", { name: "Pay in full" })).toBeChecked();
  expect(screen.queryByLabelText("Amount in KES")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "Pay part now" }));
  const amount = screen.getByLabelText("Amount in KES");
  fireEvent.change(amount, { target: { value: "30250" } });
  send();
  expect(screen.getByRole("alert")).toHaveTextContent("Leave at least KES 1");
  expect(posts()).toHaveLength(0);
  fireEvent.change(amount, { target: { value: "16000.25" } });
  send();
  expect(JSON.parse(posts()[0][1].body)).toEqual({
    leaseId: quote.leaseId,
    period: quote.period,
    amount: 16000.25,
    phoneNumber: "254712345678",
    billId,
    expectedBalance: quote.amount,
  });
  await act(async () => {});
});

it("shows only full payment for a bill that disallows part payment", async () => {
  const billId = "3f92bd4a-46e3-42d0-8646-3f31ac45ef98";
  fetchMock
    .mockResolvedValueOnce(
      response({
        success: true,
        quote: { ...quote, billId, allowPartialPayment: false },
        attempt: null,
      }),
    )
    .mockResolvedValueOnce(
      response({ success: true, quote: null, attempt: null }),
    );
  show();
  await showForm();
  expect(screen.queryByRole("radio", { name: "Pay part now" })).toBeNull();
  send();
  expect(JSON.parse(posts()[0][1].body)).toMatchObject({
    billId,
    amount: quote.amount,
    expectedBalance: quote.amount,
  });
  await act(async () => {});
});
