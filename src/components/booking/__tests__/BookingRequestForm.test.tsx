/**
 * @jest-environment jsdom
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRouter } from "next/navigation";
import { createBookingRequest } from "@/app/services/provider/[id]/request/actions";
import { getServiceListingPrice } from "@/lib/services/listing-price";
import { BookingRequestForm } from "../BookingRequestForm";

jest.mock("next/navigation", () => ({ useRouter: jest.fn() }));
jest.mock("@/app/services/provider/[id]/request/actions", () => ({ createBookingRequest: jest.fn() }));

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
