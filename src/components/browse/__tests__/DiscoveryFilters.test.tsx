import { fireEvent, render, screen, within } from "@testing-library/react";
import { useRouter, useSearchParams } from "next/navigation";
import { BrowseControls } from "@/app/services/browse/BrowseControls";
import { SearchFilters } from "../SearchFilters";

jest.mock("next/navigation", () => ({
  useRouter: jest.fn(),
  useSearchParams: jest.fn(),
}));
jest.mock("@/lib/analytics/use-analytics", () => ({
  trackMarketplaceSignal: jest.fn(),
}));

const push = jest.fn();

function setSearch(query: string) {
  jest
    .mocked(useSearchParams)
    .mockReturnValue(
      new URLSearchParams(query) as ReturnType<typeof useSearchParams>,
    );
}

function locationControl(regionName: string) {
  const region = screen.getByRole("region", { name: regionName });
  return within(region.firstElementChild as HTMLElement).getByRole("combobox", {
    name: "Location",
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useRouter).mockReturnValue({
    back: jest.fn(),
    forward: jest.fn(),
    refresh: jest.fn(),
    push,
    replace: jest.fn(),
    prefetch: jest.fn(),
  });
});

it("shows the actual custom rent range and preserves it when choosing another location", () => {
  setSearch(
    "location=nairobi&type=apartment&minPrice=12000&maxPrice=28000&page=3&residential=1",
  );
  render(<SearchFilters />);

  expect(
    screen.getByRole("button", { name: "Remove filter KES 12,000–28,000" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Filters, 3 applied" }),
  ).toBeInTheDocument();

  fireEvent.change(locationControl("Rental filters"), {
    target: { value: "mombasa" },
  });

  const [href, options] = push.mock.calls[0];
  const url = new URL(href, "https://example.test");
  expect(url.pathname).toBe("/properties");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    location: "mombasa",
    type: "apartment",
    minPrice: "12000",
    maxPrice: "28000",
    residential: "1",
  });
  expect(options).toEqual({ scroll: false });
});

it("preserves category and verification while replacing active service areas with a town", () => {
  setSearch(
    "area=Kilimani%2CKileleshwa&category=cleaning&verified=true&page=2",
  );
  render(<BrowseControls categories={[]} />);

  const select = locationControl("Service filters");
  expect(select).toHaveValue("areas");
  expect(
    within(select).getByRole("option", { name: "2 areas" }),
  ).toBeInTheDocument();

  fireEvent.change(select, { target: { value: "nakuru" } });

  const [href, options] = push.mock.calls[0];
  const url = new URL(href, "https://example.test");
  expect(url.pathname).toBe("/services/browse");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    location: "nakuru",
    category: "cleaning",
    verified: "true",
  });
  expect(options).toEqual({ scroll: false });
});
