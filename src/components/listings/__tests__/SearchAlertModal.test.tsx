/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SearchAlertModal } from "../SearchAlertModal";

const originalFetch = global.fetch;
const close = jest.fn();
const created = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = jest.fn();
});
afterAll(() => {
  global.fetch = originalFetch;
});

const props = {
  isOpen: true,
  onClose: close,
  onSuccess: created,
  searchCriteria: {
    areas: ["Juja"],
    bedroomsMin: 0,
    bedroomsMax: 0,
    query: " near campus ",
    hasTour: true,
  },
};
const receipt = {
  success: true,
  verified: false,
  confirmationRequired: true,
  confirmationSent: true,
};

it("offers guests email only and confirms inbox instructions after provider acknowledgement", async () => {
  jest
    .mocked(fetch)
    .mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => receipt,
    } as Response);
  render(<SearchAlertModal {...props} userPhone="0712345678" />);
  expect(screen.queryByRole("checkbox", { name: /text message/i })).toBeNull();
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: "renter@example.invalid" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Set up alert" }));
  expect(
    await screen.findByRole("heading", { name: "Check your email" }),
  ).toHaveFocus();
  const [[, request]] = jest.mocked(fetch).mock.calls;
  expect(JSON.parse(String(request?.body))).toMatchObject({
    email: "renter@example.invalid",
    phone: null,
    notify_sms: false,
    bedrooms_min: 0,
    bedrooms_max: 0,
    search_query: "near campus",
    has_tour: true,
  });
  expect(created).toHaveBeenCalledWith(receipt);
  expect(close).not.toHaveBeenCalled();
});

it("permits SMS only from the signed-in verified capability", async () => {
  jest
    .mocked(fetch)
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        smsAvailable: true,
        verifiedPhone: "+254711000011",
      }),
    } as Response)
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        verified: true,
        confirmationRequired: false,
        confirmationSent: false,
      }),
    } as Response);
  render(
    <SearchAlertModal
      {...props}
      isAuthenticated
      userEmail="verified@example.invalid"
      userPhone="+254711000999"
    />,
  );
  fireEvent.click(
    await screen.findByRole("checkbox", { name: /ending in 0011/i }),
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "Email" }));
  fireEvent.click(screen.getByRole("button", { name: "Set up alert" }));
  expect(
    await screen.findByRole("heading", { name: "Alert active" }),
  ).toBeVisible();
  expect(
    JSON.parse(String(jest.mocked(fetch).mock.calls[1][1]?.body)),
  ).toMatchObject({
    phone: "+254711000011",
    email: null,
    notify_sms: true,
    notify_email: false,
  });
});

it("keeps the draft after errors and describes confirmation without claiming a new email", async () => {
  jest
    .mocked(fetch)
    .mockResolvedValueOnce({
      ok: false,
      status: 503,
      json: async () => ({ error: "Unavailable" }),
    } as Response)
    .mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ...receipt, confirmationSent: false }),
    } as Response);
  render(<SearchAlertModal {...props} />);
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: "renter@example.invalid" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Set up alert" }));
  expect(await screen.findByRole("alert")).toHaveFocus();
  expect(screen.getByLabelText("Email address")).toHaveValue(
    "renter@example.invalid",
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Set up alert" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Set up alert" }));
  expect(
    await screen.findByRole("heading", { name: "Check your inbox" }),
  ).toBeVisible();
  expect(
    screen.getByText(/if a confirmation link is needed/i),
  ).toBeVisible();
});

it("shows the server’s session error instead of misreporting invalid alert details", async () => {
  jest.mocked(fetch).mockResolvedValue({
    ok: false,
    status: 403,
    json: async () => ({
      error: "We couldn’t verify this browser session. Refresh the page and try again.",
    }),
  } as Response);
  render(<SearchAlertModal {...props} />);
  fireEvent.change(screen.getByLabelText("Email address"), {
    target: { value: "renter@example.invalid" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Set up alert" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "We couldn’t verify this browser session. Refresh the page and try again.",
  );
  expect(screen.getByRole("alert")).not.toHaveTextContent(
    "Check your alert details and try again.",
  );
  expect(screen.getByLabelText("Email address")).toHaveValue(
    "renter@example.invalid",
  );
});

it("surfaces an error from the direct save attempt when the modal opens", () => {
  const message =
    "We couldn’t verify this browser session. Refresh the page and try again.";
  const view = render(
    <SearchAlertModal {...props} isOpen={false} initialError={null} />,
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  view.rerender(<SearchAlertModal {...props} initialError={message} />);

  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(message);
});
