/** @jest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import { SavedSearchesList } from "../SavedSearchesList";
import type { SavedSearch } from "@/lib/search-alerts/view";

const refresh = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const alert: SavedSearch = {
  id: "05b10785-56ee-4624-9ca9-a0f16a285b4a",
  intent: "rent",
  name: "Studio near Juja",
  areas: ["Juja"],
  property_types: ["bedsitter"],
  bedrooms_min: 0,
  bedrooms_max: 0,
  price_min: 0,
  price_max: 16000,
  verified_only: true,
  available_now: true,
  has_tour: true,
  search_query: "near campus",
  browse_filters: { location: "juja", currency: "KES", residential: true },
  frequency: "instant",
  notify_email: true,
  notify_sms: false,
  is_active: true,
  email_confirmed_at: "2026-12-09T10:00:00Z",
  sms_confirmed_at: null,
  email_delivery_needs_review: null,
  sms_delivery_needs_review: null,
  last_sent_at: "2026-12-10T09:10:00Z",
  email: "sample@example.invalid",
  phone: null,
};
const originalFetch = global.fetch;
beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = jest.fn();
});
afterAll(() => {
  global.fetch = originalFetch;
});

it("shows paused alerts, one actual send timestamp and browse filters for a Studio", () => {
  render(
    <SavedSearchesList
      searches={[{ ...alert, is_active: false }]}
      smsAvailable={false}
    />,
  );
  expect(screen.getByText("Paused")).toBeVisible();
  expect(screen.getByText("Keywords “near campus”")).toBeVisible();
  expect(screen.getByText(/video tour/i)).toBeVisible();
  expect(screen.getByText("Last sent").querySelector("time")).toHaveAttribute(
    "datetime",
    "2026-12-10T09:10:00.000Z",
  );
  const query = new URL(
    screen.getByRole("link", { name: "View rentals" }).getAttribute("href")!,
    "https://example.invalid",
  ).searchParams;
  expect(Object.fromEntries(query)).toEqual({
    location: "juja",
    currency: "KES",
    residential: "1",
    type: "bedsitter",
    bedrooms: "0",
    minPrice: "0",
    maxPrice: "16000",
    verified: "true",
    available: "true",
    tour: "true",
    q: "near campus",
  });
});

it("keeps sale alerts intent-isolated and uses sale pricing without rental wording", () => {
  render(
    <SavedSearchesList
      searches={[{
        ...alert,
        intent: "sale",
        name: null,
        property_types: ["house"],
        bedrooms_min: null,
        bedrooms_max: null,
        price_min: 8_000_000,
        price_max: 12_000_000,
        browse_filters: null,
        search_query: null,
        has_tour: false,
      }]}
      smsAvailable={false}
    />,
  );

  expect(
    screen.getByRole("heading", { name: "Homes for sale in Juja" }),
  ).toBeVisible();
  expect(screen.getByText(/KES 8,000,000/)).not.toHaveTextContent("/ mo");
  const link = screen.getByRole("link", { name: "View sale results" });
  const query = new URL(
    link.getAttribute("href")!,
    "https://example.invalid",
  ).searchParams;
  expect(query.get("intent")).toBe("sale");
  expect(query.get("minPrice")).toBe("8000000");
  expect(query.get("maxPrice")).toBe("12000000");
});

it("changes visible status only after PATCH is acknowledged", async () => {
  jest.mocked(fetch).mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ alert: { id: alert.id, is_active: false } }),
  } as Response);
  render(<SavedSearchesList searches={[alert]} smsAvailable={false} />);
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  expect(await screen.findByText("Paused")).toBeVisible();
  expect(screen.getByRole("button", { name: "Resume" })).toBeVisible();
  expect(fetch).toHaveBeenCalledWith(
    `/api/search-alerts?id=${alert.id}`,
    expect.objectContaining({ method: "PATCH", body: '{"is_active":false}' }),
  );
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("keeps the card after a failed delete and removes it on an acknowledged retry", async () => {
  jest
    .mocked(fetch)
    .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
    .mockResolvedValueOnce({ ok: true, status: 204 } as Response);
  render(<SavedSearchesList searches={[alert]} smsAvailable={false} />);
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Delete search" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/try again/i);
  expect(
    screen.getByRole("heading", { name: "Studio near Juja" }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Delete search" }));
  expect(
    await screen.findByRole("heading", { name: "No saved searches yet" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("heading", { name: "Studio near Juja" }),
  ).toBeNull();
});

it("offers resend for pending email and reports a text delivery that needs review", async () => {
  jest.mocked(fetch).mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ confirmationRequired: true }),
  } as Response);
  render(
    <SavedSearchesList
      searches={[
        {
          ...alert,
          email_confirmed_at: null,
          last_sent_at: null,
          notify_sms: true,
          sms_delivery_needs_review: true,
        },
      ]}
      smsAvailable={true}
    />,
  );
  expect(screen.getByText("Confirmation needed")).toBeVisible();
  expect(screen.getByText("Text delivery needs review")).toBeVisible();
  expect(screen.queryByText("Last sent")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Resend confirmation" }));
  expect(
    await screen.findByText("Check your inbox to confirm this alert."),
  ).toBeVisible();
  expect(fetch).toHaveBeenCalledWith(
    `/api/search-alerts?id=${alert.id}`,
    expect.objectContaining({
      method: "PATCH",
      body: '{"resend_confirmation":true}',
    }),
  );
});
