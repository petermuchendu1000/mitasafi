/**
 * @jest-environment jsdom
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRouter } from "next/navigation";
import { createBookingRequest, createWeeklyLaundryRequest } from "@/app/services/provider/[id]/request/actions";
import { getServiceListingPrice } from "@/lib/services/listing-price";
import { BookingRequestForm } from "../BookingRequestForm";

jest.mock("next/navigation", () => ({ useRouter: jest.fn() }));
jest.mock("@/app/services/provider/[id]/request/actions", () => ({ createBookingRequest: jest.fn(), createWeeklyLaundryRequest: jest.fn() }));

test("editing a request to make its timing urgent clears the previously selected date from the submitted request", async () => {
  const push = jest.fn();
  jest.mocked(useRouter).mockReturnValue({
    push,
    back: jest.fn(),
    forward: jest.fn(),
    refresh: jest.fn(),
    replace: jest.fn(),
    prefetch: jest.fn(),
  });
  jest.mocked(createBookingRequest).mockResolvedValue({ success: true, bookingId: "booking-1" });
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: jest.fn() });

  render(<BookingRequestForm
    service={{ providerServiceId: "service-1", name: "Move-in cleaning", pricing: getServiceListingPrice({ type: "quote_only" }) }}
    provider={{ id: "provider-1", businessName: "Thika Home Cleaning", isEmergencyAvailable: true }}
    savedLocations={[]}
    dateToday="2026-11-28"
  />);

  fireEvent.change(screen.getByLabelText("Address or building name"), { target: { value: "Acacia Court" } });
  fireEvent.change(screen.getByLabelText("City or town"), { target: { value: "Juja" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.change(screen.getByLabelText("Preferred date"), { target: { value: "2099-01-30" } });
  fireEvent.change(screen.getByLabelText(/Preferred time/), { target: { value: "14:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.change(screen.getByLabelText(/Job details/), { target: { value: "Main bathroom" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getByText(/2:30.*EAT/)).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "Edit schedule" }));
  fireEvent.click(screen.getByRole("radio", { name: "Urgent request" }));
  fireEvent.click(screen.getByRole("button", { name: "Back to review" }));
  fireEvent.click(screen.getByRole("button", { name: "Send request" }));

  await waitFor(() => expect(push).toHaveBeenCalledWith("/bookings/booking-1/confirmation"));
  expect(createBookingRequest).toHaveBeenCalledTimes(1);
  expect(createBookingRequest).toHaveBeenCalledWith(expect.objectContaining({
    providerServiceId: "service-1",
    isEmergency: true,
    isFlexible: false,
    scheduledStart: undefined,
    city: "Juja",
    customerNotes: "Main bathroom",
  }));
});

function renderLaundry() {
  jest.clearAllMocks();
  const push = jest.fn();
  jest.mocked(useRouter).mockReturnValue({
    push, back: jest.fn(), forward: jest.fn(), refresh: jest.fn(), replace: jest.fn(), prefetch: jest.fn(),
  });
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: jest.fn() });
  render(<BookingRequestForm
    weeklyLaundryAvailable
    service={{ providerServiceId: "922baa0c-18fb-4b2c-9e0e-f448009bb9aa", name: "Recurring Household Laundry Collection", pricing: getServiceListingPrice({ type: "quote_only" }) }}
    provider={{ id: "provider-laundry", businessName: "Nairobi Wash and Fold", isEmergencyAvailable: false }}
    savedLocations={[]}
    dateToday="2099-01-01"
  />);
  fireEvent.change(screen.getByLabelText("Address or building name"), { target: { value: "Acacia Court" } });
  fireEvent.change(screen.getByLabelText("City or town"), { target: { value: "Juja" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  return push;
}

function field(name: string, value: string) {
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
}

it("keeps the eligible offer one-time when the customer does not opt in", async () => {
  const push = renderLaundry();
  jest.mocked(createBookingRequest).mockResolvedValueOnce({ success: true, bookingId: "one-visit" });

  expect(screen.getByRole("radio", { name: "One visit" })).toBeChecked();
  expect(screen.queryByLabelText("Total visits")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "Flexible" }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.click(screen.getByRole("button", { name: "Send request" }));

  await waitFor(() => expect(push).toHaveBeenCalledWith("/bookings/one-visit/confirmation"));
  expect(createBookingRequest).toHaveBeenCalledTimes(1);
  expect(createWeeklyLaundryRequest).not.toHaveBeenCalled();
});

it("shows explicit weekly authorization and reuses the same request after an uncertain response", async () => {
  const push = renderLaundry();
  const requestKey = "0cd8f05c-0a6a-4ece-a716-c8192a356dae";
  const originalRandom = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
  Object.defineProperty(crypto, "randomUUID", { configurable: true, value: () => requestKey });
  jest.mocked(createWeeklyLaundryRequest)
    .mockResolvedValueOnce({ success: false, status: 503, retrySafe: true, error: "Unconfirmed" })
    .mockResolvedValueOnce({ success: true, bookingId: "weekly-visit", seriesId: "weekly-series" });
  try {
    fireEvent.click(screen.getByRole("radio", { name: "Weekly quote requests" }));
    field("Total visits", "6");
    field("Pickup date", "2099-01-05");
    field("Pickup starts", "09:00");
    field("Pickup ends", "10:00");
    field("Return date", "2099-01-05");
    field("Return starts", "10:00");
    field("Return ends", "14:00");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    const invalid = await screen.findByRole("alert");
    expect(invalid).toHaveTextContent("Start the return window after the pickup window ends.");
    expect(invalid).toHaveFocus();

    field("Return starts", "13:00");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    field("Estimated weight (kg)", "3.25");
    field("Laundry to collect", "Towels and sheets");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText(/6 weekly visits in total.*separate quote and payment/)).toBeVisible();
    expect(screen.getByText(/Pickup:.*EAT/)).toBeVisible();
    expect(screen.getByText(/Return:.*EAT/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Start weekly quote requests" }));

    const retry = await screen.findByRole("button", { name: "Check the same request" });
    expect(screen.getByRole("button", { name: "Edit schedule" })).toBeDisabled();
    fireEvent.click(retry);

    await waitFor(() => expect(push).toHaveBeenCalledWith("/bookings/weekly-visit/confirmation"));
    expect(createBookingRequest).not.toHaveBeenCalled();
    const requests = jest.mocked(createWeeklyLaundryRequest).mock.calls;
    expect(requests[0][0]).toEqual(expect.objectContaining({
      requestKey, acknowledgedRisk: true, occurrences: 6, quantity: 3.25,
      itemDescription: "Towels and sheets",
      address: expect.objectContaining({ addressLine1: "Acacia Court", city: "Juja" }),
      pickupStart: "2099-01-05T06:00:00.000Z",
      pickupEnd: "2099-01-05T07:00:00.000Z",
      returnStart: "2099-01-05T10:00:00.000Z",
      returnEnd: "2099-01-05T11:00:00.000Z",
    }));
    expect(requests[1][0]).toEqual(requests[0][0]);
  } finally {
    if (originalRandom) Object.defineProperty(crypto, "randomUUID", originalRandom);
    else Reflect.deleteProperty(crypto, "randomUUID");
  }
});
