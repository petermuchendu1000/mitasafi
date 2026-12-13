import { render, screen } from "@testing-library/react";
import {
  getCachedProviderId,
  getCachedUser,
  getProviderWithProfile,
} from "@/lib/cache/queries";
import { getBookingWithQuotes } from "@/lib/services/bookings";
import { setAuditContext } from "@/lib/services/audit-context";
import { readWeeklyLaundryBooking } from "@/lib/services/weekly-laundry";
import { createAdminClient } from "@/lib/supabase/admin";
import { acceptBooking } from "./actions";
import { JobActionButtons } from "./JobActionButtons";
import ProviderJobDetailPage from "./page";
import ProviderQuotePage from "./quote/page";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  redirect: (href: string) => {
    throw new Error(href);
  },
  useRouter: () => ({ refresh: jest.fn() }),
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/components/landing/home-font", () => ({
  homeFont: { variable: "" },
}));
jest.mock("@/components/ui", () => ({
  useToast: () => ({ success: jest.fn() }),
}));
jest.mock("@/components/booking/BookingChat", () => ({
  BookingChat: () => null,
}));
jest.mock("@/components/booking/DisputeStatus", () => ({
  DisputeStatusView: () => null,
}));
jest.mock("@/components/booking/JobPhotos", () => ({ JobPhotos: () => null }));
jest.mock("@/components/booking/StatusTimeline", () => ({
  StatusTimeline: () => null,
}));
jest.mock("@/app/dashboard/bookings/[id]/dispute/actions", () => ({
  getDisputeForBooking: jest.fn(),
}));
jest.mock("@/lib/cache/queries", () => ({
  getCachedProviderId: jest.fn(),
  getCachedUser: jest.fn(),
  getProviderWithProfile: jest.fn(),
}));
jest.mock("@/lib/services/bookings", () => ({
  getBookingWithQuotes: jest.fn(),
}));
jest.mock("@/lib/services/weekly-laundry", () => ({
  readWeeklyLaundryBooking: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/services/audit-context", () => ({
  setAuditContext: jest.fn(),
}));
jest.mock("@/lib/services/booking-lifecycle", () => ({
  cancelBookingAsProvider: jest.fn(),
  completeJob: jest.fn(),
  startJob: jest.fn(),
}));
jest.mock("@/lib/notifications/triggers", () => ({
  notifyCustomerBookingConfirmed: jest.fn(),
  notifyCustomerBookingCancelled: jest.fn(),
}));
jest.mock("./quote/QuoteForm", () => ({
  QuoteForm: () => <div>Quote editor</div>,
}));

const actorId = "00000000-0000-4000-8000-000000000001";
const providerId = "00000000-0000-4000-8000-000000000002";
const bookingId = "00000000-0000-4000-8000-000000000003";
const params = Promise.resolve({ id: bookingId });
const booking = {
  id: bookingId,
  provider_id: providerId,
  status: "provider_viewed",
  service: { name: "Recurring Household Laundry Collection" },
  metadata: { weekly_household_laundry: true },
  scheduled_start: "2026-12-17T21:00:00Z",
};
const weeklyVisit = {
  occurrence: 2,
  occurrence_count: 5,
  quantity: 11.25,
  item_description: "Towels and separate light cotton loads",
  pickup_start: "2026-12-17T21:00:00Z",
  pickup_end: "2026-12-17T22:00:00Z",
  return_start: "2026-12-18T13:00:00Z",
  return_end: "2026-12-18T14:00:00Z",
};

function setBooking(value: Partial<typeof booking> = {}) {
  jest.mocked(getBookingWithQuotes).mockResolvedValue({
    booking: { ...booking, ...value },
    error: null,
  } as Awaited<ReturnType<typeof getBookingWithQuotes>>);
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getCachedUser).mockResolvedValue({
    user: { id: actorId },
    error: null,
  } as Awaited<ReturnType<typeof getCachedUser>>);
  jest
    .mocked(getCachedProviderId)
    .mockResolvedValue({ providerId, error: null });
  jest.mocked(getProviderWithProfile).mockResolvedValue({
    data: {
      hasProviderRole: true,
      provider: {
        id: providerId,
        account_status: "active",
        is_active: true,
        is_verified: true,
      },
    },
  } as Awaited<ReturnType<typeof getProviderWithProfile>>);
  jest.mocked(readWeeklyLaundryBooking).mockResolvedValue(weeklyVisit);
  setBooking();
});

it("shows the owned visit windows, scope and quote-first path on normal job detail", async () => {
  render(await ProviderJobDetailPage({ params }));

  expect(readWeeklyLaundryBooking).toHaveBeenCalledWith(actorId, bookingId);
  expect(screen.getByText("Visit 2 of 5")).toBeVisible();
  expect(screen.getByText("11.25 kg")).toBeVisible();
  expect(screen.getByText(weeklyVisit.item_description)).toBeVisible();
  expect(screen.getByText("Requested pickup")).toBeVisible();
  expect(screen.getByText("Requested return")).toBeVisible();
  expect(screen.getAllByText(/18 Dec.* EAT/)).toHaveLength(2);
  expect(screen.getByRole("link", { name: "Send a quote" })).toHaveAttribute(
    "href",
    `/dashboard/provider/jobs/${bookingId}/quote`,
  );
  expect(
    screen.queryByRole("button", { name: "Accept job" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Decline job" })).toBeEnabled();
});

it("uses the owned job marker when service details are unavailable", async () => {
  jest.mocked(readWeeklyLaundryBooking).mockResolvedValue(null);
  render(await ProviderJobDetailPage({ params }));

  expect(screen.getByRole("status")).toHaveTextContent(
    "Couldn’t load the requested weekly laundry details",
  );
  expect(screen.getByRole("link", { name: "Send a quote" })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Accept job" }),
  ).not.toBeInTheDocument();
});

it("preserves direct accept for ordinary bookings on the same service", async () => {
  setBooking({ metadata: { weekly_household_laundry: false } });
  render(await ProviderJobDetailPage({ params }));

  expect(readWeeklyLaundryBooking).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Accept job" })).toBeEnabled();
  expect(screen.getByRole("link", { name: "Send quote" })).toBeVisible();
  expect(screen.queryByText("Requested return")).not.toBeInTheDocument();
});

it("keeps the exact request visible while composing its quote", async () => {
  render(await ProviderQuotePage({ params }));

  expect(readWeeklyLaundryBooking).toHaveBeenCalledWith(actorId, bookingId);
  expect(screen.getByRole("heading", { name: "Send a quote" })).toBeVisible();
  expect(screen.getByText("Quote editor")).toBeVisible();
  expect(screen.getByText("Visit 2 of 5")).toBeVisible();
  expect(screen.getByText(weeklyVisit.item_description)).toBeVisible();
});

it("checks assigned-provider ownership before requesting protected detail", async () => {
  setBooking({ provider_id: actorId });
  await expect(ProviderJobDetailPage({ params })).rejects.toThrow("not found");
  await expect(ProviderQuotePage({ params })).rejects.toThrow("not found");
  expect(readWeeklyLaundryBooking).not.toHaveBeenCalled();
});

it("uses quote-first on submitted visits and keeps confirmation after quote acceptance", () => {
  const props = {
    bookingId,
    hasActiveQuote: false,
    acceptanceGate: null,
    requiresAcceptedQuote: true,
  };
  const { rerender } = render(
    <JobActionButtons {...props} bookingStatus="submitted" />,
  );
  expect(screen.getByRole("link", { name: "Send a quote" })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Accept job" }),
  ).not.toBeInTheDocument();

  rerender(<JobActionButtons {...props} bookingStatus="quote_accepted" />);
  expect(screen.getByRole("button", { name: "Confirm booking" })).toBeEnabled();
});

it("blocks a stale direct-accept invocation before pricing or mutating a weekly visit", async () => {
  const provider = {
    business_name: "Sample Provider",
    is_active: true,
    account_status: "active",
    is_verified: true,
  };
  const from = jest.fn((table: string) => ({
    select: () => ({
      eq: () => ({
        single: async () => ({
          data: table === "bookings" ? booking : provider,
          error: null,
        }),
      }),
    }),
  }));
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ from } as unknown as ReturnType<
      typeof createAdminClient
    >);

  await expect(acceptBooking(bookingId)).resolves.toMatchObject({
    success: false,
    error: expect.stringContaining(
      "Send a quote for this weekly laundry visit",
    ),
  });
  expect(from.mock.calls).toEqual([["bookings"], ["service_providers"]]);
  expect(setAuditContext).not.toHaveBeenCalled();
});
