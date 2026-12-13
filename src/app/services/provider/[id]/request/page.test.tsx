/**
 * @jest-environment jsdom
 */

import { render, screen } from "@testing-library/react";
import { BookingRequestForm } from "@/components/booking/BookingRequestForm";
import { CommercialLaundryRequestForm } from "@/components/booking/CommercialLaundryRequestForm";
import { getProviderByIdCached } from "@/lib/services/providers";
import { createClient } from "@/lib/supabase/server";
import BookingRequestPage from "./page";

jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/lib/services/providers", () => ({
  getProviderByIdCached: jest.fn(),
}));
jest.mock("@/lib/services/weekly-laundry", () => ({
  weeklyLaundryEnabled: () => true,
}));
jest.mock("@/lib/analytics/use-analytics", () => ({
  RequestOpenSignal: () => null,
}));
jest.mock("@/lib/analytics/use-provider-touch", () => ({
  ProviderTouchView: () => null,
}));
jest.mock("@/components/landing/home-font", () => ({
  homeFont: { variable: "" },
}));
jest.mock("@/components/landing/HomeNavbar", () => ({
  HomeNavbar: () => null,
}));
jest.mock("@/components/booking/BookingRequestForm", () => ({
  BookingRequestForm: jest.fn(() => null),
}));
jest.mock("@/components/booking/CommercialLaundryRequestForm", () => ({
  CommercialLaundryRequestForm: jest.fn(() => null),
}));

const site = {
  id: "customer-site",
  label: "Palm Hotel",
  address_line1: "Palm House",
  area: "Westlands",
  city: "Nairobi",
};

beforeEach(() => jest.clearAllMocks());

async function renderRequest(slug: string, noticeHours: number | null = 6) {
  const selectedService = {
    id: "selected-provider-offer",
    service_id: "selected-catalog-service",
    is_active: true,
    service: { name: "Provider laundry offer" },
    custom_pricing: { type: "fixed", amount: 2500 },
  };
  jest.mocked(getProviderByIdCached).mockResolvedValue({
    provider: {
      id: "provider",
      user_id: "provider-user",
      business_name: "Nairobi Commercial Laundry",
      categories: [],
      services: [
        { ...selectedService, id: "another-active-offer" },
        selectedService,
      ],
    },
  } as unknown as Awaited<ReturnType<typeof getProviderByIdCached>>);
  const locations = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue({ data: [site] }),
  };
  const services = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue({
      data: {
        id: selectedService.service_id,
        name: "Catalog laundry service",
        slug,
        service_capabilities: { min_booking_notice_hours: noticeHours },
      },
    }),
  };
  jest.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: jest
        .fn()
        .mockResolvedValue({ data: { user: { id: "customer" } } }),
    },
    from: jest.fn((table) => (table === "locations" ? locations : services)),
  } as unknown as Awaited<ReturnType<typeof createClient>>);

  render(
    await BookingRequestPage({
      params: Promise.resolve({ id: "provider" }),
      searchParams: Promise.resolve({ service: selectedService.id }),
    }),
  );
  expect(locations.eq).toHaveBeenCalledWith("user_id", "customer");
  expect(locations.eq).toHaveBeenCalledWith("is_saved", true);
  expect(services.eq).toHaveBeenCalledWith("id", selectedService.service_id);
}

test.each([
  "hospitality-linen-laundry",
  "restaurant-linen-laundry",
  "salon-and-gym-towel-laundry",
  "workwear-and-uniform-laundry",
])("uses the quote intake for the exact public %s offer", async (slug) => {
  await renderRequest(slug);
  expect(
    screen.getByRole("heading", { name: "Request a commercial laundry quote" }),
  ).toBeVisible();
  expect(jest.mocked(CommercialLaundryRequestForm).mock.calls[0][0]).toEqual(
    expect.objectContaining({
      providerServiceId: "selected-provider-offer",
      serviceName: "Provider laundry offer",
      providerName: "Nairobi Commercial Laundry",
      savedLocations: [site],
      noticeHours: 6,
    }),
  );
  expect(BookingRequestForm).not.toHaveBeenCalled();
});

test("retains the household weekly request entry and its notice floor", async () => {
  await renderRequest("recurring-household-laundry-collection");
  expect(CommercialLaundryRequestForm).not.toHaveBeenCalled();
  expect(jest.mocked(BookingRequestForm).mock.calls[0][0]).toEqual(
    expect.objectContaining({
      weeklyLaundryAvailable: true,
      weeklyLaundryNoticeHours: 24,
    }),
  );
});

test("uses only future pickup when the commercial offer has no notice set", async () => {
  await renderRequest("hospitality-linen-laundry", null);
  expect(
    jest.mocked(CommercialLaundryRequestForm).mock.calls[0][0],
  ).toEqual(expect.objectContaining({ noticeHours: 0 }));
});
