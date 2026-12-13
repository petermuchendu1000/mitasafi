import { render, screen } from "@testing-library/react";
import {
  getCachedProviderId,
  getCachedUser,
  getProviderWithProfile,
} from "@/lib/cache/queries";
import { getBookingWithQuotes } from "@/lib/services/bookings";
import { setAuditContext } from "@/lib/services/audit-context";
import { getCommercialLaundryRequestForBooking } from "@/lib/services/commercial-laundry";
import { readWeeklyLaundryBooking } from "@/lib/services/weekly-laundry";
import { createAdminClient } from "@/lib/supabase/admin";
import { acceptBooking } from "./actions";
import { JobActionButtons } from "./JobActionButtons";
import ProviderJobDetailPage from "./page";
import { QuoteForm } from "./quote/QuoteForm";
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
jest.mock("@/lib/services/commercial-laundry", () => ({
  isCommercialLaundryBooking: jest.requireActual(
    "@/lib/services/commercial-laundry-model",
  ).isCommercialLaundryBooking,
  getCommercialLaundryRequestForBooking: jest.fn(),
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
  QuoteForm: jest.fn(),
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
const commercialRequest = {
  cadence: "multiple_weekly",
  description: "Wash café linens.\nKeep stained cloths separate.",
  quantity: 185,
  quantityUnit: "pieces",
  pickupStart: "2026-12-17T21:00:00Z",
  pickupEnd: "2026-12-17T22:00:00Z",
  returnStart: "2026-12-19T13:00:00Z",
  returnEnd: "2026-12-19T14:00:00Z",
} as const;
const commercialBooking = {
  ...booking,
  service: { name: "Recurring Linen and Towel Laundry" },
  metadata: {
    commercial_laundry_request: true,
    location_summary: "Sample Café, Kilimani",
  },
  customer_notes: commercialRequest.description,
};

function setBooking(value: Record<string, unknown> = {}) {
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
  jest
    .mocked(getCommercialLaundryRequestForBooking)
    .mockResolvedValue(commercialRequest);
  jest.mocked(QuoteForm).mockImplementation(() => <div>Quote editor</div>);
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

function mockOwnedBookingForAction(row: Record<string, unknown>) {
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
          data: table === "bookings" ? row : provider,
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
  return from;
}

it("blocks a stale direct-accept invocation before pricing or mutating a weekly visit", async () => {
  const from = mockOwnedBookingForAction(booking);
  await expect(acceptBooking(bookingId)).resolves.toMatchObject({
    success: false,
    error: expect.stringContaining(
      "Send a quote for this weekly laundry visit",
    ),
  });
  expect(from.mock.calls).toEqual([["bookings"], ["service_providers"]]);
  expect(setAuditContext).not.toHaveBeenCalled();
});

it("shows an assigned commercial first batch, preferred Nairobi windows and the quote path", async () => {
  setBooking(commercialBooking);
  render(await ProviderJobDetailPage({ params }));

  expect(getCommercialLaundryRequestForBooking).toHaveBeenCalledWith(
    bookingId,
    actorId,
  );
  expect(readWeeklyLaundryBooking).not.toHaveBeenCalled();
  expect(screen.getByText("Sample Café, Kilimani")).toBeVisible();
  expect(screen.getByText("Multiple times a week")).toBeVisible();
  expect(screen.getByText("185 pieces")).toBeVisible();
  expect(screen.getByText("Preferred pickup")).toBeVisible();
  expect(screen.getByText("Preferred return")).toBeVisible();
  expect(screen.getByText(/18 Dec.* EAT/)).toBeVisible();
  expect(screen.getByText(/19 Dec.* EAT/)).toBeVisible();
  expect(screen.getAllByText(/Wash café linens/)).toHaveLength(1);
  expect(screen.queryByText("Scheduled for")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Send a quote" })).toHaveAttribute(
    "href",
    `/dashboard/provider/jobs/${bookingId}/quote`,
  );
  expect(
    screen.queryByRole("button", { name: "Accept job" }),
  ).not.toBeInTheDocument();
});

it("keeps marker-only detail and the quote form available during a protected read failure", async () => {
  setBooking(commercialBooking);
  jest.mocked(getCommercialLaundryRequestForBooking).mockResolvedValue(null);
  const job = render(await ProviderJobDetailPage({ params }));
  expect(screen.getByRole("status")).toHaveTextContent(
    "Couldn’t load the commercial laundry details",
  );
  expect(screen.getByText("Sample Café, Kilimani")).toBeVisible();
  expect(screen.getByRole("link", { name: "Send a quote" })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Accept job" }),
  ).not.toBeInTheDocument();
  job.unmount();

  render(await ProviderQuotePage({ params }));
  expect(screen.getByRole("status")).toHaveTextContent(
    "Couldn’t load the commercial laundry details",
  );
  expect(screen.getByText("Quote editor")).toBeVisible();
});

it("denies a customer's view through the provider routes before reading commercial scope", async () => {
  setBooking({
    ...commercialBooking,
    customer_id: actorId,
    provider_id: "another-provider",
  });
  await expect(ProviderJobDetailPage({ params })).rejects.toThrow("not found");
  await expect(ProviderQuotePage({ params })).rejects.toThrow("not found");
  expect(getCommercialLaundryRequestForBooking).not.toHaveBeenCalled();
});

it("opens the normal quote revision editor with existing commercial quote data and feedback", async () => {
  const breakdown = [
    { label: "Collection and laundry", amount: 9400, quantity: 1 },
  ];
  setBooking({
    ...commercialBooking,
    status: "quote_rejected",
    quotes: [
      {
        status: "rejected",
        quoted_price: 9400,
        breakdown,
        description: "First batch of linens",
        validity_days: 4,
        customer_response: "Please use the kitchen entrance.",
      },
    ],
  });
  render(await ProviderQuotePage({ params }));

  expect(screen.getByRole("heading", { name: "Revise quote" })).toBeVisible();
  expect(screen.getByText("This quote covers the first batch.")).toBeVisible();
  expect(screen.getByText("Please use the kitchen entrance.")).toBeVisible();
  expect(screen.getByText("185 pieces")).toBeVisible();
  expect(jest.mocked(QuoteForm).mock.lastCall?.[0]).toEqual({
    bookingId,
    isRevision: true,
    initialData: {
      quotedPrice: 9400,
      breakdown,
      description: "First batch of linens",
      validityDays: 4,
    },
  });
});

it("preserves confirmation after quote acceptance and omits erased customer requirements", async () => {
  jest.mocked(getCommercialLaundryRequestForBooking).mockResolvedValue({
    ...commercialRequest,
    description: null,
    quantity: 35.25,
    quantityUnit: "kg",
  });
  setBooking({
    ...commercialBooking,
    status: "quote_accepted",
    customer_notes: null,
  });
  render(await ProviderJobDetailPage({ params }));
  expect(screen.getByText("35.25 kg")).toBeVisible();
  expect(screen.queryByText("Items and requirements")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Confirm booking" })).toBeEnabled();
  expect(
    screen.queryByRole("button", { name: "Accept job" }),
  ).not.toBeInTheDocument();
});

it("preserves ordinary direct acceptance when an older booking for this service has no commercial marker", async () => {
  setBooking({
    ...commercialBooking,
    metadata: { location_summary: "Sample Café, Kilimani" },
  });
  render(await ProviderJobDetailPage({ params }));
  expect(getCommercialLaundryRequestForBooking).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Accept job" })).toBeEnabled();
  expect(screen.getByRole("link", { name: "Send quote" })).toBeVisible();
});

it("refuses direct acceptance of a marked commercial request before reading details, pricing or writing", async () => {
  const from = mockOwnedBookingForAction(commercialBooking);
  jest.mocked(getCommercialLaundryRequestForBooking).mockResolvedValue(null);
  await expect(acceptBooking(bookingId)).resolves.toMatchObject({
    success: false,
    error: expect.stringContaining("Send a quote for the first batch"),
  });
  expect(from.mock.calls).toEqual([["bookings"], ["service_providers"]]);
  expect(getCommercialLaundryRequestForBooking).not.toHaveBeenCalled();
  expect(setAuditContext).not.toHaveBeenCalled();
});
