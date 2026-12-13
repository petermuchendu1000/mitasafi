import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import CustomerQuotePage from "@/app/dashboard/bookings/[id]/quote/page";
import { QuoteActions } from "@/app/dashboard/bookings/[id]/quote/QuoteActions";
import { JobActionButtons } from "@/app/dashboard/provider/jobs/[id]/JobActionButtons";

const refresh = jest.fn();
const getUser = jest.fn();
const getBookingById = jest.fn();
const getActiveQuoteForBooking = jest.fn();
const acceptQuote = jest.fn();
const rejectQuote = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
  notFound: (): never => {
    throw new Error("not found");
  },
}));
jest.mock("@/components/landing/HomeNavbar", () => ({
  HomeNavbar: () => null,
}));
jest.mock("@/components/ui", () => ({
  useToast: () => ({ success: jest.fn() }),
}));
jest.mock("@/lib/services/booking-lifecycle", () => ({}));
jest.mock("@/lib/services/bookings", () => ({
  getBookingById: (id: string, userId: string) => getBookingById(id, userId),
}));
jest.mock("@/lib/services/quotes", () => ({
  getActiveQuoteForBooking: (id: string) => getActiveQuoteForBooking(id),
  markQuoteAsViewed: jest.fn(),
}));
jest.mock("@/lib/supabase/server", () => ({
  createClient: () => ({ auth: { getUser: () => getUser() } }),
}));
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () =>
            Promise.resolve({ data: { account_status: "active" } }),
        }),
      }),
    }),
  }),
}));
jest.mock("@/app/dashboard/provider/jobs/[id]/actions", () => ({}));
jest.mock("@/app/dashboard/bookings/[id]/quote/actions", () => ({
  acceptQuote: (...args: unknown[]) => acceptQuote(...args),
  rejectQuote: (...args: unknown[]) => rejectQuote(...args),
}));

const bookingId = "fixture-booking";
const quoteId = "ca455af4-df6c-407e-8d95-44bbefec27ab";
const offerVersion = "59dd5173-c30d-4c30-9a94-b5d79b43fd5d";
const revisedOfferVersion = "1a6fb763-bad9-477a-a44b-ad2a35e87e0a";
const booking = {
  customer_id: "customer-user",
  provider_id: "provider-profile",
  status: "quote_sent",
};
const pendingDecline = {
  id: quoteId,
  quoted_price: 2000,
  currency: "KES",
  status: "rejected",
  revision_count: 3,
};
const availableQuote = {
  ...pendingDecline,
  status: "viewed",
  offer_version: offerVersion,
};

function loadQuotePage() {
  return CustomerQuotePage({ params: Promise.resolve({ id: bookingId }) });
}

beforeEach(() => {
  jest.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: booking.customer_id } } });
  getBookingById.mockResolvedValue({ booking });
  getActiveQuoteForBooking.mockResolvedValue({ quote: pendingDecline });
  acceptQuote.mockReset().mockResolvedValue({ success: true });
  rejectQuote.mockReset().mockResolvedValue({ success: true });
});

it("keeps decline available while preventing suspended providers from sending or accepting an unconfirmed job", () => {
  render(
    <JobActionButtons
      bookingId={bookingId}
      bookingStatus="submitted"
      acceptanceGate="unavailable"
      hasActiveQuote={false}
      quotesUnavailable
    />,
  );
  expect(screen.queryByRole("link", { name: "Send quote" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Accept job" })).toBeNull();
  expect(screen.getByRole("button", { name: "Decline job" })).toBeEnabled();
});

it("keeps established scheduling and cancellation available during suspension", () => {
  render(
    <JobActionButtons
      bookingId={bookingId}
      bookingStatus="confirmed"
      acceptanceGate="unavailable"
      hasActiveQuote
      quotesUnavailable
    />,
  );
  expect(screen.getByRole("link", { name: "Schedule visit" })).toHaveAttribute(
    "href",
    `/dashboard/provider/jobs/${bookingId}/schedule`,
  );
  expect(screen.getByRole("button", { name: "Cancel job" })).toBeEnabled();
});

it("keeps customer decline and messaging available while blocking quote acceptance", () => {
  render(
    <QuoteActions
      bookingId={bookingId}
      quoteId={quoteId}
      offerVersion={offerVersion}
      quoteRevision={0}
      total="KES 2,000"
      acceptBlocked
    />,
  );
  expect(screen.queryByRole("button", { name: "Accept quote" })).toBeNull();
  expect(screen.getByRole("button", { name: "Decline quote" })).toBeEnabled();
  expect(
    screen.getByRole("link", { name: "Ask the provider a question" }),
  ).toHaveAttribute(
    "href",
    `/dashboard/bookings/${bookingId}#booking-messages`,
  );
});

it("explains an expired quote and retains the decline control", () => {
  render(
    <QuoteActions
      bookingId={bookingId}
      quoteId={quoteId}
      offerVersion={offerVersion}
      quoteRevision={0}
      total="KES 2,000"
      quoteExpired
    />,
  );
  expect(screen.getByText(/This quote has expired/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Accept quote" })).toBeNull();
  expect(screen.getByRole("button", { name: "Decline quote" })).toBeEnabled();
});

it("lets only the customer finish a saved decline using the displayed quote revision", async () => {
  render(await loadQuotePage());

  expect(
    screen.getByRole("heading", { name: "Finish declining this quote" }),
  ).toBeVisible();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Accept quote" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Finish decline" }));

  await waitFor(() =>
    expect(rejectQuote).toHaveBeenCalledWith(bookingId, quoteId, 3, undefined),
  );
  expect(
    await screen.findByRole("button", { name: "Quote declined" }),
  ).toBeDisabled();
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("keeps an assigned provider in the pending outcome without response controls", async () => {
  getUser.mockResolvedValue({ data: { user: { id: "provider-user" } } });
  render(await loadQuotePage());

  expect(
    screen.getByRole("heading", { name: "Decline pending" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: /accept|decline/i }),
  ).not.toBeInTheDocument();
});

it("stops an unrelated account before reading the quote", async () => {
  getUser.mockResolvedValue({ data: { user: { id: "other-user" } } });
  getBookingById.mockResolvedValue({ booking: null });

  await expect(loadQuotePage()).rejects.toThrow("not found");
  expect(getBookingById).toHaveBeenCalledWith(bookingId, "other-user");
  expect(getActiveQuoteForBooking).not.toHaveBeenCalled();
});

it("shows the completed decline outcome as read only", async () => {
  getBookingById.mockResolvedValue({
    booking: { ...booking, status: "quote_rejected" },
  });
  render(await loadQuotePage());

  expect(screen.getByRole("heading", { name: "Quote declined" })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: /accept|decline/i }),
  ).not.toBeInTheDocument();
});

it("retains the optional reason after a failed decline and sends it with the current revision on retry", async () => {
  getActiveQuoteForBooking.mockResolvedValue({
    quote: { ...pendingDecline, status: "viewed", revision_count: null },
  });
  rejectQuote.mockResolvedValueOnce({
    success: false,
    error: "Please try again.",
  });
  render(await loadQuotePage());

  fireEvent.click(screen.getByRole("button", { name: "Decline quote" }));
  expect(
    screen.getByRole("heading", { name: "Decline this quote?" }),
  ).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Go back" }));
  expect(screen.getByRole("button", { name: "Decline quote" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Decline quote" }));
  const reason = screen.getByRole("textbox", { name: "Reason (optional)" });
  fireEvent.change(reason, {
    target: { value: "  Please revise the scope  " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Confirm decline" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Please try again.",
  );
  expect(reason).toHaveValue("  Please revise the scope  ");
  fireEvent.click(screen.getByRole("button", { name: "Confirm decline" }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(rejectQuote).toHaveBeenNthCalledWith(
    1,
    bookingId,
    quoteId,
    0,
    "Please revise the scope",
  );
  expect(rejectQuote).toHaveBeenNthCalledWith(
    2,
    bookingId,
    quoteId,
    0,
    "Please revise the scope",
  );
});

it("gives a stale decline an explicit reload action", async () => {
  getActiveQuoteForBooking.mockResolvedValue({
    quote: { ...pendingDecline, status: "viewed" },
  });
  rejectQuote.mockResolvedValueOnce({
    success: false,
    error: "This quote has changed. Reload to review the latest quote.",
    quoteChanged: true,
  });
  render(await loadQuotePage());
  fireEvent.click(screen.getByRole("button", { name: "Decline quote" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm decline" }));

  const reload = await screen.findByRole("button", { name: "Reload quote" });
  expect(reload).toHaveFocus();
  expect(screen.getByRole("heading", { name: "Quote changed" })).toBeVisible();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(refresh).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("button", { name: "Confirm decline" }),
  ).not.toBeInTheDocument();
  fireEvent.click(reload);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(rejectQuote).toHaveBeenCalledTimes(1);
});

it.each([
  ["a versioned offer", offerVersion, offerVersion],
  ["a legacy offer", null, quoteId],
])(
  "confirms the reviewed amount and version for %s",
  async (_, version, expectedVersion) => {
    getActiveQuoteForBooking.mockResolvedValue({
      quote: { ...availableQuote, offer_version: version },
    });
    render(await loadQuotePage());

    fireEvent.click(screen.getByRole("button", { name: "Accept quote" }));
    expect(
      screen.getByRole("heading", { name: "Accept this quote?" }),
    ).toHaveFocus();
    expect(screen.getByText("KES 2,000", { selector: "strong" })).toBeVisible();
    expect(
      screen.getByText(
        /Your booking stays pending until the provider confirms it/,
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Confirm acceptance" }));

    expect(
      await screen.findByRole("button", { name: "Quote accepted" }),
    ).toBeDisabled();
    expect(acceptQuote).toHaveBeenCalledWith(
      bookingId,
      quoteId,
      expectedVersion,
    );
    expect(refresh).toHaveBeenCalledTimes(1);
  },
);

it("requires fresh confirmation after reloading amended terms at the same revision", async () => {
  getActiveQuoteForBooking.mockResolvedValue({
    quote: { ...availableQuote, description: "Old service scope" },
  });
  acceptQuote.mockResolvedValueOnce({
    success: false,
    error: "This quote has changed. Reload to review the latest quote.",
    quoteChanged: true,
  });
  const view = render(await loadQuotePage());
  expect(screen.getByText("Old service scope")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Accept quote" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm acceptance" }));

  const reload = await screen.findByRole("button", { name: "Reload quote" });
  expect(reload).toHaveFocus();
  expect(screen.getByRole("heading", { name: "Quote changed" })).toBeVisible();
  expect(
    screen.queryByRole("heading", { name: "Accept this quote?" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByText("KES 2,000", { selector: "strong" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByText(
      /Your booking stays pending until the provider confirms it/,
    ),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "This quote has changed.",
  );
  expect(
    screen.queryByRole("button", { name: "Quote accepted" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  expect(acceptQuote).toHaveBeenNthCalledWith(
    1,
    bookingId,
    quoteId,
    offerVersion,
  );
  expect(refresh).not.toHaveBeenCalled();

  fireEvent.click(reload);
  getActiveQuoteForBooking.mockResolvedValue({
    quote: {
      ...availableQuote,
      offer_version: revisedOfferVersion,
      description: "Amended service scope",
    },
  });
  view.rerender(await loadQuotePage());

  expect(screen.getByText("Amended service scope")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Confirm acceptance" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(acceptQuote).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "Accept quote" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm acceptance" }));
  await waitFor(() => {
    expect(acceptQuote).toHaveBeenNthCalledWith(
      2,
      bookingId,
      quoteId,
      revisedOfferVersion,
    );
  });
});
