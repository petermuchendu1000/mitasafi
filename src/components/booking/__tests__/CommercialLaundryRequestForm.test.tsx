/**
 * @jest-environment jsdom
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRouter } from "next/navigation";
import { createCommercialLaundryRequest } from "@/app/services/provider/[id]/request/actions";
import { CommercialLaundryRequestForm } from "../CommercialLaundryRequestForm";

jest.mock("next/navigation", () => ({ useRouter: jest.fn() }));
jest.mock("@/app/services/provider/[id]/request/actions", () => ({
  createCommercialLaundryRequest: jest.fn(),
}));

const providerServiceId = "922baa0c-18fb-4b2c-9e0e-f448009bb9aa";
const locationId = "d4f11f57-2197-44ce-85d2-9849a01ba432";
const requestKey = "0cd8f05c-0a6a-4ece-a716-c8192a356dae";
const bookingId = "7796ed22-ca7f-4d6c-8de0-5679595b9d81";
const makeRequestKey = jest.fn(() => requestKey);
const originalRandomUUID = Object.getOwnPropertyDescriptor(
  crypto,
  "randomUUID",
);

beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(crypto, "randomUUID", {
    configurable: true,
    value: makeRequestKey,
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  if (originalRandomUUID) {
    Object.defineProperty(crypto, "randomUUID", originalRandomUUID);
  } else {
    Reflect.deleteProperty(crypto, "randomUUID");
  }
});

function startRequest(withSavedAddress = true) {
  const push = jest.fn();
  jest.mocked(useRouter).mockReturnValue({
    push,
    back: jest.fn(),
    forward: jest.fn(),
    refresh: jest.fn(),
    replace: jest.fn(),
    prefetch: jest.fn(),
  });
  render(
    <CommercialLaundryRequestForm
      providerServiceId={providerServiceId}
      providerName="Nairobi Commercial Laundry"
      serviceName="Hospitality linen laundry"
      dateToday="2099-01-01"
      noticeHours={24}
      savedLocations={
        withSavedAddress
          ? [
              {
                id: locationId,
                label: "Westlands hotel",
                address_line1: "Palm House",
                area: "Westlands",
                city: "Nairobi",
              },
            ]
          : []
      }
    />,
  );
  if (withSavedAddress) {
    fireEvent.click(screen.getByRole("radio", { name: /Westlands hotel/ }));
  } else {
    field("Address or building name", "Palm House");
    field("City or town", "Nairobi");
  }
  press("Continue");
  return push;
}

function field(name: string, value: string) {
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
}

function press(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function enterBatch(quantity: string, unit = "kg") {
  field("Quantity unit", unit);
  field("Estimated quantity", quantity);
  field(
    "Items and requirements",
    "Bed sheets and pillowcases. Please sort by size.",
  );
  field("Preferred frequency", "multiple_weekly");
}

function enterSchedule(returnDate = "2099-01-05", returnStart = "14:00") {
  field("Pickup date", "2099-01-04");
  field("Pickup starts", "08:00");
  field("Pickup ends", "10:00");
  field("Return date", returnDate);
  field("Return starts", returnStart);
  field("Return ends", "16:00");
}

test("quotes one batch at a saved business address, with whole pieces and two Nairobi time windows", async () => {
  const push = startRequest();
  expect(
    screen.getByRole("heading", { name: "What needs washing?" }),
  ).toHaveFocus();
  enterBatch("12.5", "pieces");
  press("Continue");
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Enter a whole number of pieces.",
  );
  expect(screen.getByRole("alert")).toHaveFocus();
  field("Estimated quantity", "12");
  press("Continue");
  enterSchedule();
  press("Continue");

  expect(
    screen.getByRole("heading", { name: "Review your quote request" }),
  ).toHaveFocus();
  expect(
    screen.getByText("Palm House, Westlands, Nairobi", { selector: "dd" }),
  ).toBeVisible();
  expect(
    screen.getByText(/Estimated 12 pieces · Multiple times a week/),
  ).toBeVisible();
  expect(screen.getByText(/quote for your first batch/)).toBeVisible();

  jest
    .mocked(createCommercialLaundryRequest)
    .mockResolvedValueOnce({ ok: true, bookingId });
  press("Request a quote");
  await waitFor(() =>
    expect(push).toHaveBeenCalledWith(
      "/bookings/" + bookingId + "/confirmation",
    ),
  );
  expect(createCommercialLaundryRequest).toHaveBeenCalledTimes(1);
  expect(createCommercialLaundryRequest).toHaveBeenCalledWith({
    providerServiceId,
    requestKey,
    locationId,
    description: "Bed sheets and pillowcases. Please sort by size.",
    cadence: "multiple_weekly",
    quantity: 12,
    quantityUnit: "pieces",
    pickupStart: "2099-01-04T05:00:00.000Z",
    pickupEnd: "2099-01-04T07:00:00.000Z",
    returnStart: "2099-01-05T11:00:00.000Z",
    returnEnd: "2099-01-05T13:00:00.000Z",
  });
});

test("keeps a new address and batch details through schedule validation and review edits", async () => {
  const push = startRequest(false);
  enterBatch("20.75");
  press("Continue");
  enterSchedule("2099-01-04", "09:00");
  press("Continue");
  expect(screen.getByRole("alert")).toHaveTextContent(/return.*after.*pickup/i);
  field("Return starts", "14:00");
  press("Continue");

  press("Edit business address");
  expect(screen.getByLabelText("Address or building name")).toHaveValue(
    "Palm House",
  );
  field("City or town", "Ruaka");
  press("Back to review");
  expect(screen.getByText("Palm House, Ruaka")).toBeVisible();
  expect(screen.getByText(/Estimated 20.75 kg/)).toBeVisible();

  jest
    .mocked(createCommercialLaundryRequest)
    .mockResolvedValueOnce({ ok: true, bookingId });
  press("Request a quote");
  await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
  const [input] = jest.mocked(createCommercialLaundryRequest).mock.calls[0];
  expect(input.locationId).toBeUndefined();
  expect(input.newLocation).toEqual(
    expect.objectContaining({
      addressLine1: "Palm House",
      city: "Ruaka",
      saveLocation: false,
    }),
  );
  expect(input).toEqual(
    expect.objectContaining({ quantity: 20.75, quantityUnit: "kg" }),
  );
});

test("retries an uncertain result with the original address, windows and key after pickup notice elapses", async () => {
  const push = startRequest();
  enterBatch("22");
  press("Continue");
  enterSchedule();
  press("Continue");

  jest
    .mocked(createCommercialLaundryRequest)
    .mockRejectedValueOnce(new Error("Connection interrupted"))
    .mockResolvedValueOnce({ ok: true, bookingId });
  press("Request a quote");
  const error = await screen.findByRole("alert");
  expect(error).toHaveTextContent(
    "We couldn’t confirm that your request was sent.",
  );
  expect(error).toHaveFocus();
  expect(screen.getByRole("link", { name: "My bookings" })).toHaveAttribute(
    "href",
    "/dashboard/bookings",
  );
  expect(screen.getByRole("button", { name: "Edit schedule" })).toBeDisabled();

  jest
    .spyOn(Date, "now")
    .mockReturnValue(Date.parse("2099-01-06T00:00:00.000Z"));
  press("Check the same request");
  await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
  const [[first], [retry]] = jest.mocked(createCommercialLaundryRequest).mock
    .calls;
  expect(first).toBe(retry);
  expect(makeRequestKey).toHaveBeenCalledTimes(1);
});
