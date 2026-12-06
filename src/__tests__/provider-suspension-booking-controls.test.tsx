import { render, screen } from "@testing-library/react";
import { QuoteActions } from "@/app/dashboard/bookings/[id]/quote/QuoteActions";
import { JobActionButtons } from "@/app/dashboard/provider/jobs/[id]/JobActionButtons";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn() }),
}));
jest.mock("@/components/ui", () => ({
  useToast: () => ({ success: jest.fn() }),
}));
jest.mock("@/lib/services/booking-lifecycle", () => ({}));
jest.mock("@/app/dashboard/provider/jobs/[id]/actions", () => ({}));
jest.mock("@/app/dashboard/bookings/[id]/quote/actions", () => ({}));

const bookingId = "fixture-booking";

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
      quoteId="fixture-quote"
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
      quoteId="fixture-quote"
      total="KES 2,000"
      quoteExpired
    />,
  );
  expect(screen.getByText(/This quote has expired/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Accept quote" })).toBeNull();
  expect(screen.getByRole("button", { name: "Decline quote" })).toBeEnabled();
});
