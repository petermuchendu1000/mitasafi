import { fireEvent, render, screen } from "@testing-library/react";
import { UtilityCheckout } from "./UtilityCheckout";

const mockRefresh = jest.fn();
const mockFetch = jest.fn();
const mockRouter = { refresh: mockRefresh };
jest.mock("next/navigation", () => ({ useRouter: () => mockRouter }));

const invoiceId = "275fc16c-aff7-430b-88e3-a9eb11eb47a1";
const attemptId = "c8fcde46-4ce6-4233-b917-e11efc77a86b";
const invoiceAmount = 525.25;
const quote = { amount: invoiceAmount, currency: "KES" };
const attempt = {
  id: attemptId,
  status: "pending",
  amount: invoiceAmount,
  receipt: null,
};
const originalFetch = global.fetch;

function reply(payment: Record<string, unknown>) {
  return { ok: true, json: async () => ({ success: true, ...payment }) };
}

async function beginPayment() {
  render(
    <UtilityCheckout
      invoiceId={invoiceId}
      invoiceAmount={invoiceAmount}
      processing={false}
    />,
  );
  expect(mockFetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Pay by M-Pesa" }));
  const phone = await screen.findByLabelText("M-Pesa number");
  fireEvent.change(phone, { target: { value: "0712 345 678" } });
  fireEvent.click(screen.getByRole("button", { name: /Send prompt for/ }));
}

beforeEach(() => {
  mockFetch.mockReset();
  mockRefresh.mockReset();
  global.fetch = mockFetch;
});

afterAll(() => {
  global.fetch = originalFetch;
});

test("asks for a phone only after opening checkout and requests one prompt for the exact bill", async () => {
  mockFetch
    .mockResolvedValueOnce(reply({ quote, attempt: null }))
    .mockResolvedValueOnce(reply({ quote: null, attempt }));

  await beginPayment();

  expect(await screen.findByRole("status")).toHaveTextContent(
    "Check your phone",
  );
  expect(mockFetch).toHaveBeenCalledTimes(2);
  expect(mockFetch.mock.calls[0][0]).toBe(
    `/api/payments/utilities?invoiceId=${invoiceId}`,
  );
  expect(mockFetch.mock.calls[1][1]).toMatchObject({
    method: "POST",
    body: JSON.stringify({
      invoiceId,
      amount: invoiceAmount,
      phoneNumber: "0712345678",
    }),
  });
  expect(screen.queryByLabelText("M-Pesa number")).not.toBeInTheDocument();
});

test("checks the reserved payment after a connection loss and links to the verified receipt", async () => {
  mockFetch
    .mockResolvedValueOnce(reply({ quote, attempt: null }))
    .mockRejectedValueOnce(new Error("connection lost"))
    .mockResolvedValueOnce(
      reply({
        quote: null,
        attempt: { ...attempt, status: "confirmed", receipt: "UTLSAMPLE1" },
      }),
    );

  await beginPayment();

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Check payment status before trying again",
  );
  fireEvent.click(screen.getByRole("button", { name: "Check payment status" }));
  expect(
    await screen.findByRole("link", { name: "View receipt" }),
  ).toHaveAttribute("href", `/api/payments/utilities/receipts/${invoiceId}`);
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  expect(
    mockFetch.mock.calls.filter(([, options]) => options.method === "POST"),
  ).toHaveLength(1);
});

test("prevents a prompt when the server quote differs from the amount shown", async () => {
  mockFetch.mockResolvedValueOnce(
    reply({ quote: { ...quote, amount: 450 }, attempt: null }),
  );
  render(
    <UtilityCheckout
      invoiceId={invoiceId}
      invoiceAmount={invoiceAmount}
      processing={false}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Pay by M-Pesa" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The amount has changed",
  );
  expect(screen.queryByLabelText("M-Pesa number")).not.toBeInTheDocument();
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

test("offers help and status checking while a payment remains in review", async () => {
  mockFetch.mockResolvedValueOnce(
    reply({ quote: null, attempt: { ...attempt, status: "review" } }),
  );
  render(
    <UtilityCheckout
      invoiceId={invoiceId}
      invoiceAmount={invoiceAmount}
      processing
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Check payment" }));

  expect(
    await screen.findByRole("link", { name: "Contact support" }),
  ).toHaveAttribute("href", "/contact");
  expect(
    screen.getByRole("button", { name: "Check payment status" }),
  ).toBeEnabled();
  expect(
    screen.queryByRole("button", { name: /Send prompt/ }),
  ).not.toBeInTheDocument();
});
