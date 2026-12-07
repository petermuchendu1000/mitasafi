import { Children, isValidElement, type ReactNode } from "react";
import BrowsePropertiesPage from "@/app/properties/page";
import ServicesBrowsePage from "@/app/services/browse/page";
import { isProviderComparisonEnabled } from "@/lib/feature-flags/provider-comparison";
import { searchListings } from "@/lib/listings/search";
import { getCategoriesWithSubs } from "@/lib/services/categories";
import { getProviders } from "@/lib/services/providers";
import { createClient } from "@/lib/supabase/server";
import { DemandResultSignal } from "./use-demand";
import type { DemandObservation } from "./demand";

jest.mock("@/components/browse", () => ({
  ListingsGrid: () => null,
  SearchFilters: () => null,
}));
jest.mock("@/components/landing", () => ({ Footer: () => null }));
jest.mock("@/components/landing/Footer", () => ({ Footer: () => null }));
jest.mock("@/components/landing/HomeNavbar", () => ({
  HomeNavbar: () => null,
}));
jest.mock("@/components/landing/home-font", () => ({
  homeFont: { variable: "font-fixture" },
}));
jest.mock("@/components/services/CompareProviders", () => ({
  CompareBar: () => null,
  CompareProvidersProvider: () => null,
}));
jest.mock("@/components/services/ServiceSearchAutocomplete", () => ({
  ServiceSearchAutocomplete: () => null,
}));
jest.mock("@/components/services/ProviderCard", () => ({
  ProviderCard: () => null,
}));
jest.mock("@/app/services/browse/BrowseControls", () => ({
  BrowseControls: () => null,
}));
jest.mock("@/lib/feature-flags/provider-comparison", () => ({
  isProviderComparisonEnabled: jest.fn(),
}));
jest.mock("@/lib/listings/search", () => ({ searchListings: jest.fn() }));
jest.mock("@/lib/services/categories", () => ({
  getCategoriesWithSubs: jest.fn(),
}));
jest.mock("@/lib/services/providers", () => ({ getProviders: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

function observations(tree: ReactNode): DemandObservation[] {
  const found: DemandObservation[] = [];
  Children.forEach(tree, (child) => {
    if (
      !isValidElement<{ observation: DemandObservation; children: ReactNode }>(
        child,
      )
    )
      return;
    if (child.type === DemandResultSignal) found.push(child.props.observation);
    found.push(...observations(child.props.children));
  });
  return found;
}

const rentals = jest.mocked(searchListings);
const services = jest.mocked(getProviders);
const rentalResult = {
  listings: [],
  total: 0,
  page: 1,
  totalPages: 0,
  error: null,
};
const serviceResult = {
  providers: [],
  pagination: {
    page: 1,
    pageSize: 12,
    total: 0,
    totalPages: 0,
    hasMore: false,
  },
  error: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  const supabase = {
    auth: { getUser: async () => ({ data: { user: null } }) },
  };
  jest
    .mocked(createClient)
    .mockResolvedValue(
      supabase as unknown as Awaited<ReturnType<typeof createClient>>,
    );
  jest.mocked(getCategoriesWithSubs).mockResolvedValue([]);
  jest.mocked(isProviderComparisonEnabled).mockResolvedValue(false);
  rentals.mockResolvedValue(rentalResult);
  services.mockResolvedValue(serviceResult);
});

function results(
  page: typeof BrowsePropertiesPage | typeof ServicesBrowsePage,
  searchParams: Record<string, string | string[]>,
) {
  return page({ searchParams: Promise.resolve(searchParams) }).then(
    observations,
  );
}

test("rental filters yield only broad dimensions and use the source count", async () => {
  rentals.mockResolvedValueOnce({ ...rentalResult, total: 7 });
  const result = await results(BrowsePropertiesPage, {
    area: "Gachororo",
    type: "bedsitter",
    q: "private rental text",
    price: "0-5000",
  });
  expect(rentals).toHaveBeenCalledWith(
    expect.objectContaining({
      query: "private rental text",
      area: "Gachororo",
    }),
    expect.anything(),
  );
  expect(result).toEqual([
    {
      market: "rentals",
      area: "juja",
      category: "bedsitter",
      budget: "under_5k",
      outcome: "matches",
    },
  ]);
});

test("service zero results preserve structured buckets and omit IDs/query", async () => {
  const id = "932d7a5c-2a2b-467a-90e3-50633aa6b698";
  const result = await results(ServicesBrowsePage, {
    location: "thika",
    category: "cleaning",
    service: id,
    q: "private service text",
    priceMin: "5362",
  });
  expect(services).toHaveBeenCalledWith(
    expect.objectContaining({
      filters: expect.objectContaining({ serviceId: id }),
    }),
  );
  expect(result).toEqual([
    {
      market: "services",
      area: "thika",
      category: "cleaning",
      budget: "custom",
      outcome: "no_matches",
    },
  ]);
});

test("source failures are unavailable, and arbitrary values collapse to fixed buckets", async () => {
  rentals.mockResolvedValueOnce({
    ...rentalResult,
    error: "internal rental error ID 6001",
  });
  services.mockResolvedValueOnce({
    ...serviceResult,
    error: "internal provider error ID 6002",
  });
  await expect(
    results(BrowsePropertiesPage, {
      area: "private address",
      type: "private type",
    }),
  ).resolves.toEqual([
    {
      market: "rentals",
      area: "other",
      category: "other",
      budget: "any",
      outcome: "unavailable",
    },
  ]);
  await expect(
    results(ServicesBrowsePage, {
      area: "private address",
      category: "private category",
    }),
  ).resolves.toEqual([
    {
      market: "services",
      area: "other",
      category: "other",
      budget: "any",
      outcome: "unavailable",
    },
  ]);
});

test.each([BrowsePropertiesPage, ServicesBrowsePage])(
  "excludes unfiltered, sort-only, malformed, and later-page results in %p",
  async (page) => {
    await expect(results(page, {})).resolves.toEqual([]);
    await expect(
      results(page, { sort: "newest", residential: "1", currency: "KES" }),
    ).resolves.toEqual([]);
    await expect(
      results(page, {
        location: "unknown",
        q: ["duplicate", "parameter"],
        price: "no match",
        service: "not an id",
      }),
    ).resolves.toEqual([]);
    await expect(results(page, { q: "a search", page: "2" })).resolves.toEqual(
      [],
    );
  },
);
