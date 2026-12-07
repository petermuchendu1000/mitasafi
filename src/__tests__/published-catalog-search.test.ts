/** @jest-environment node */

import { NextRequest } from "next/server";
import { GET } from "@/app/api/services/search/suggestions/route";
import { parseBrowseFilters } from "@/app/services/browse/filters";
import { getProviders } from "@/lib/services/providers";
import { createClient } from "@/lib/supabase/server";

jest.mock("@/lib/supabase/server");

const serviceId = "e7c83921-0fa0-449b-b160-f09001a04100";
const otherServiceId = "e7c83921-0fa0-449b-b160-f09001a04101";
const categoryId = "e7c83921-0fa0-449b-b160-f09001a04102";
const subcategoryId = "e7c83921-0fa0-449b-b160-f09001a04103";

function suggestionsRequest(query: string) {
  return GET(
    new NextRequest(
      `https://example.test/api/services/search/suggestions?${query}`,
    ),
  );
}

function mockBrowse() {
  const query = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    in: jest.fn().mockReturnThis(),
    or: jest.fn().mockReturnThis(),
    textSearch: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    range: jest.fn().mockResolvedValue({ data: [], error: null, count: 28 }),
  };
  const from = jest.fn().mockReturnValue(query);
  const rpc = jest
    .fn()
    .mockResolvedValue({ data: [{ id: serviceId }], error: null });
  jest.mocked(createClient).mockResolvedValue({
    from,
    rpc,
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  return { query, from, rpc };
}

beforeEach(() => jest.resetAllMocks());

it("preserves published alias relevance and returns exact browse identifiers", async () => {
  const exactAliasMatch = {
    id: serviceId,
    name: "Water Booster Pump Repair",
    category_id: categoryId,
    category_name: "Plumbing",
    category_slug: "plumbing",
    subcategory_id: subcategoryId,
    subcategory_name: "Water Tank & Pump",
    subcategory_slug: "water-tank",
  };
  const rpc = jest.fn().mockResolvedValue({
    data: [
      exactAliasMatch,
      {
        ...exactAliasMatch,
        id: otherServiceId,
        name: "Advanced Pump Troubleshooting",
      },
    ],
    error: null,
  });
  const from = jest.fn();
  jest.mocked(createClient).mockResolvedValue({
    from,
    rpc,
  } as unknown as Awaited<ReturnType<typeof createClient>>);

  const response = await suggestionsRequest(
    "q=%20booster%20%20pump%20fundi%25%20&limit=2",
  );

  expect(response.status).toBe(200);
  expect(rpc).toHaveBeenCalledWith("search_published_service_catalog", {
    p_query: "booster pump fundi",
    p_limit: 5,
  });
  expect(from).not.toHaveBeenCalled();
  const { query, suggestions } = await response.json();
  expect(query).toBe("booster pump fundi");
  expect(suggestions[0]).toEqual({
    id: serviceId,
    type: "service",
    name: "Water Booster Pump Repair",
    categoryId,
    categoryName: "Plumbing",
    categorySlug: "plumbing",
    subcategoryId,
    subcategoryName: "Water Tank & Pump",
    subcategorySlug: "water-tank",
  });
  expect(suggestions[1]).toMatchObject({ id: otherServiceId });
});

it("uses matched service IDs alongside provider names before counting and paging", async () => {
  const { query, rpc } = mockBrowse();
  const browse = parseBrowseFilters(
    new URLSearchParams("q=booster+pump+fundi&page=2"),
  );

  const result = await getProviders({
    filters: browse.filters,
    page: browse.page,
    pageSize: 10,
  });

  expect(result.pagination).toMatchObject({
    page: 2,
    total: 28,
    totalPages: 3,
  });
  expect(rpc).toHaveBeenCalledWith("search_published_service_catalog", {
    p_query: "booster pump fundi",
    p_limit: 80,
  });
  expect(query.select).toHaveBeenCalledWith(
    expect.stringContaining("matching_catalog:provider_services()"),
    { count: "exact" },
  );
  expect(query.eq).toHaveBeenCalledWith("matching_catalog.is_active", true);
  expect(query.in).toHaveBeenCalledWith("matching_catalog.service_id", [
    serviceId,
  ]);
  expect(query.or).toHaveBeenCalledWith(
    "search_vector.fts(english).'booster':* & 'pump':* & 'fundi':*,matching_catalog.not.is.null",
  );
  expect(query.range).toHaveBeenCalledWith(10, 19);
});

it("uses the selected service ID instead of running a new fuzzy search", async () => {
  const { query, rpc } = mockBrowse();
  const params = new URLSearchParams({
    q: "Water Booster Pump Repair",
    service: serviceId.toUpperCase(),
    category: "plumbing",
    subcategory: "water-tank",
  });
  const browse = parseBrowseFilters(params);

  await getProviders({ filters: browse.filters });

  expect(rpc).not.toHaveBeenCalled();
  expect(query.textSearch).not.toHaveBeenCalled();
  expect(query.select).toHaveBeenCalledWith(
    expect.stringContaining("provider_services!inner"),
    {
      count: "exact",
    },
  );
  expect(query.eq).toHaveBeenCalledWith(
    "provider_services.service_id",
    serviceId,
  );
  expect(query.eq).toHaveBeenCalledWith(
    "provider_services.service.subcategory.slug",
    "water-tank",
  );
});
