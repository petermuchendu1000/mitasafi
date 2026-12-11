import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { UnavailableListingModal } from "../UnavailableListingModal";

const paused = {
  id: "a0000000-0000-4000-a000-000000000010",
  title: "Studio near town",
  area: "Juja",
  property_type: "bedsitter",
  bedrooms: 0,
  rent_amount: 8000,
  status: "paused" as const,
};
const statusUrl = `/api/listing-waitlist?listing_id=${paused.id}`;
const similarReceipt = {
  success: true,
  verified: false,
  confirmationRequired: true,
  confirmationSent: false,
};
const email = "renter@example.invalid";
const transport = jest.fn();
const originalFetch = global.fetch;

function response(status: number, data?: unknown) {
  return { status, ok: status >= 200 && status < 300, json: async () => data };
}

function show(
  overrides: Partial<Parameters<typeof UnavailableListingModal>[0]> = {},
) {
  return render(
    <UnavailableListingModal
      isOpen
      onClose={jest.fn()}
      listing={paused}
      userEmail={email}
      {...overrides}
    />,
  );
}

beforeEach(() => {
  transport.mockReset();
  global.fetch = transport;
});

afterEach(() => {
  global.fetch = originalFetch;
});

it("requests email-only confirmation for this rental without enabling similar alerts", async () => {
  transport.mockResolvedValueOnce(
    response(202, { status: "confirmation_needed" }),
  );
  show();

  expect(screen.getByRole("button", { name: "This rental" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(screen.queryByLabelText(/phone/i)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Notify me" }));

  expect(
    await screen.findByRole("heading", { name: "Check your email" }),
  ).toHaveFocus();
  expect(screen.queryByText("Availability alert on")).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Request another link" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Stop alert" }),
  ).not.toBeInTheDocument();
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport).toHaveBeenCalledWith(
    "/api/listing-waitlist",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ listing_id: paused.id, email }),
    }),
  );
});

it("makes the exact rental available on rented listings and preserves separate similar alerts", async () => {
  transport.mockResolvedValueOnce(response(202, similarReceipt));
  show({ listing: { ...paused, status: "rented" } });

  expect(screen.getByRole("button", { name: "This rental" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  fireEvent.click(screen.getByRole("button", { name: "Similar rentals" }));
  fireEvent.click(screen.getByRole("button", { name: "Get similar alerts" }));

  expect(
    await screen.findByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  expect(transport).toHaveBeenCalledTimes(1);
  const [url, options] = transport.mock.calls[0];
  expect(url).toBe("/api/search-alerts");
  const payload = JSON.parse(options.body);
  expect(payload).toMatchObject({
    bedrooms_min: 0,
    source_listing_id: paused.id,
    notify_email: true,
  });
  expect(payload).not.toHaveProperty("phone");
  expect(payload).not.toHaveProperty("notify_sms");
});

it("only offers similar alerts on an archived listing", () => {
  show({ listing: { ...paused, status: "archived" }, isAuthenticated: true });
  expect(
    screen.queryByRole("button", { name: "This rental" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Get similar alerts" }),
  ).toBeVisible();
  expect(transport).not.toHaveBeenCalled();
});

it("loads the signed-in renter's existing alert and stops it on confirmation from the server", async () => {
  transport
    .mockResolvedValueOnce(response(200, { status: "waiting" }))
    .mockResolvedValueOnce(response(204));
  show({ isAuthenticated: true });

  expect(
    await screen.findByRole("heading", { name: "Availability alert on" }),
  ).toBeVisible();
  expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Stop alert" }));

  expect(
    await screen.findByRole("heading", { name: "Availability alert stopped." }),
  ).toHaveFocus();
  expect(screen.getByRole("button", { name: "Notify me" })).toBeVisible();
  expect(transport).toHaveBeenNthCalledWith(
    2,
    statusUrl,
    expect.objectContaining({ method: "DELETE" }),
  );
});

it("keeps a waiting alert visible when the stop request fails", async () => {
  transport
    .mockResolvedValueOnce(response(200, { status: "waiting" }))
    .mockResolvedValueOnce(response(503));
  show({ isAuthenticated: true });

  fireEvent.click(await screen.findByRole("button", { name: "Stop alert" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "We couldn’t stop this alert.",
  );
  expect(
    screen.getByRole("heading", { name: "Availability alert on" }),
  ).toBeVisible();
  expect(
    screen.queryByText("Availability alert stopped."),
  ).not.toBeInTheDocument();
});

it("keeps the signup usable when the account status check fails", async () => {
  transport
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(response(200, { status: "waiting" }));
  show({ isAuthenticated: true });

  fireEvent.click(screen.getByRole("button", { name: "Notify me" }));
  expect(
    await screen.findByRole("heading", { name: "Availability alert on" }),
  ).toBeVisible();
  expect(transport).toHaveBeenNthCalledWith(
    2,
    "/api/listing-waitlist",
    expect.objectContaining({ method: "POST" }),
  );
});

it("shows a fresh exact listing link if the property returned before signup", async () => {
  transport.mockResolvedValueOnce(
    response(409, { code: "listing_available", error: "Already available" }),
  );
  show();

  fireEvent.click(screen.getByRole("button", { name: "Notify me" }));
  expect(
    await screen.findByRole("heading", {
      name: "This rental is available again",
    }),
  ).toHaveFocus();
  expect(screen.getByRole("link", { name: "View listing" })).toHaveAttribute(
    "href",
    `/listings/${paused.id}`,
  );
  expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument();
});

it("ignores a stale account status response after a successful signup", async () => {
  let resolveStatus!: (value: ReturnType<typeof response>) => void;
  transport
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStatus = resolve;
        }),
    )
    .mockResolvedValueOnce(response(200, { status: "waiting" }));
  show({ isAuthenticated: true });

  fireEvent.click(screen.getByRole("button", { name: "Notify me" }));
  expect(
    await screen.findByRole("heading", { name: "Availability alert on" }),
  ).toBeVisible();
  expect(transport.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => resolveStatus(response(200, { status: "none" })));
  expect(
    screen.getByRole("heading", { name: "Availability alert on" }),
  ).toBeVisible();
});

it("offers a new signup after a prior alert was sent", async () => {
  transport.mockResolvedValueOnce(response(200, { status: "notified" }));
  show({ isAuthenticated: true });
  expect(
    await screen.findByRole("heading", { name: "Previous alert sent" }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Notify me again" })).toBeEnabled();
});

it("closes on Escape and restores focus to the listing action", async () => {
  function ListingAction() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Open rental alerts
        </button>
        <UnavailableListingModal
          listing={paused}
          isOpen={open}
          onClose={() => setOpen(false)}
        />
      </>
    );
  }
  render(<ListingAction />);
  const action = screen.getByRole("button", { name: "Open rental alerts" });
  action.focus();
  fireEvent.click(action);

  expect(
    screen.getByRole("heading", { name: "Get a rental alert" }),
  ).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(action).toHaveFocus();
});
