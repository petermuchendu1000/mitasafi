import { fireEvent, render, screen } from "@testing-library/react";
import { UnavailableListingModal } from "../UnavailableListingModal";

const listing = {
  id: "a0000000-0000-4000-a000-000000000010",
  title: "Studio near town",
  area: "Juja",
  city: "Kiambu",
  property_type: "bedsitter",
  bedrooms: 0,
  rent_amount: 8000,
  status: "paused" as const,
};
const receipt = {
  success: true,
  verified: false,
  confirmationRequired: true,
  confirmationSent: false,
};
const transport = jest.fn();
const originalFetch = global.fetch;

beforeEach(() => {
  transport.mockReset();
  transport.mockResolvedValue({ ok: true, json: async () => receipt });
  global.fetch = transport;
});

afterEach(() => {
  global.fetch = originalFetch;
});

it("keeps a waitlist signup separate from a similar-rental alert", async () => {
  render(
    <UnavailableListingModal
      isOpen
      onClose={jest.fn()}
      listing={listing}
      userEmail="renter@example.invalid"
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Notify Me" }));

  expect(await screen.findByText("You’re on the list")).toBeInTheDocument();
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0][0]).toBe("/api/listing-waitlist");
});

it("a similar-rental alert keeps the studio criteria and waits for confirmation", async () => {
  render(
    <UnavailableListingModal
      isOpen
      onClose={jest.fn()}
      listing={listing}
      userEmail="renter@example.invalid"
      userPhone="+254712345678"
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Find similar" }));
  expect(screen.queryByLabelText(/phone/i)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Notify Me" }));

  expect(await screen.findByText("Check your email")).toBeInTheDocument();
  expect(transport).toHaveBeenCalledTimes(1);
  const [url, options] = transport.mock.calls[0];
  expect(url).toBe("/api/search-alerts");
  const payload = JSON.parse(options.body);
  expect(payload).toMatchObject({
    bedrooms_min: 0,
    source_listing_id: listing.id,
    notify_email: true,
  });
  expect(payload).not.toHaveProperty("phone");
  expect(payload).not.toHaveProperty("notify_sms");
});
