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
const fetchMock = jest.fn();
const originalFetch = global.fetch;

function response(body: unknown, status = 200) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}

function ready() {
  return response({ success: true, quote, attempt: null });
}

function show() {
  const viewHistory = jest.fn();
  const component = render(
    <RentCheckout
      leaseId={quote.leaseId}
      defaultPhone="+254712345678"
      onViewPayments={viewHistory}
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
  expect(fetchMock.mock.calls[2][0]).toBe("/api/payments/rent?leaseId=lease-1");
  expect(screen.queryByRole("button", { name: "Pay by M-Pesa" })).toBeNull();

  await act(async () => jest.advanceTimersByTimeAsync(4000));
  expect(await screen.findByText("Rent payment received")).toBeInTheDocument();
  expect(screen.getByText("TST22ABCDE")).toBeInTheDocument();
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
