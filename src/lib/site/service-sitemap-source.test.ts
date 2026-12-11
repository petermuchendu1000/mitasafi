/** @jest-environment node */

import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import {
  createProviderSitemapSource,
  createServiceSitemapSource,
} from "./service-sitemap-source";

const providerId = "37000000-0000-4000-8000-000000000000";
const serviceId = "38000000-0000-4000-8000-000000000000";
const range = {
  min: "30000000-0000-0000-0000-000000000000",
  max: "3fffffff-ffff-ffff-ffff-ffffffffffff",
};
const after = "35000000-0000-4000-8000-000000000000";
const providerPath = `/services/provider/${providerId}`;

function fixtureClient(...responses: Response[]) {
  const requests: Request[] = [];
  const client = createClient<Database>(
    "https://sitemap-db.example.test",
    "fixture-anon-key",
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          requests.push(new Request(input, init));
          const response = responses.shift();
          if (!response) throw new Error("Unexpected inventory request");
          return response;
        },
      },
    },
  );
  return { client, requests };
}

it.each([
  {
    factory: createProviderSitemapSource,
    table: "service_providers",
    select: "id",
    accountStatus: "eq.active",
    row: { id: providerId },
    path: providerPath,
  },
  {
    factory: createServiceSitemapSource,
    table: "provider_services",
    select: "id,provider_id",
    accountStatus: null,
    row: { id: serviceId, provider_id: providerId },
    path: `${providerPath}/service/${serviceId}`,
  },
])("counts and pages the same public $table scope", async (fixture) => {
  const { client, requests } = fixtureClient(
    new Response(null, { headers: { "Content-Range": "0-2/3" } }),
    Response.json([fixture.row]),
  );
  const source = fixture.factory(client);

  await expect(source.count(range)).resolves.toBe(3);
  await expect(source.readPage(range, after, 2)).resolves.toEqual([
    { id: fixture.row.id, path: fixture.path },
  ]);

  const [count, page] = requests;
  expect(requests).toHaveLength(2);
  for (const request of requests) {
    const url = new URL(request.url);
    expect(url.pathname).toBe(`/rest/v1/${fixture.table}`);
    expect(url.searchParams.get("select")).toBe(fixture.select);
    expect(url.searchParams.get("is_active")).toBe("eq.true");
    expect(url.searchParams.get("account_status")).toBe(fixture.accountStatus);
    expect(request.headers.get("Authorization")).toBe(
      "Bearer fixture-anon-key",
    );
  }
  const countParams = new URL(count.url).searchParams;
  const pageParams = new URL(page.url).searchParams;
  const rangeFilters = [`gte.${range.min}`, `lte.${range.max}`];
  expect(count.method).toBe("HEAD");
  expect(count.headers.get("Prefer")).toBe("count=exact");
  expect(countParams.getAll("id")).toEqual(rangeFilters);
  expect(page.method).toBe("GET");
  expect(pageParams.getAll("id")).toEqual([...rangeFilters, `gt.${after}`]);
  expect(pageParams.get("order")).toBe("id.asc");
  expect(pageParams.get("limit")).toBe("2");
});

it("starts unbounded inventory at the first ID and preserves an empty page", async () => {
  const { client, requests } = fixtureClient(Response.json([]));
  await expect(
    createProviderSitemapSource(client).readPage(null, null, 100),
  ).resolves.toEqual([]);
  const params = new URL(requests[0].url).searchParams;
  expect(params.has("id")).toBe(false);
  expect(params.get("order")).toBe("id.asc");
});

it("rejects missing counts, database failures and malformed service paths", async () => {
  const { client } = fixtureClient(
    new Response(null),
    Response.json({ message: "Database unavailable" }, { status: 503 }),
    Response.json([{ id: serviceId, provider_id: "../wrong-route" }]),
  );
  const source = createServiceSitemapSource(client);
  await expect(source.count(null)).rejects.toThrow(
    "Could not count public services",
  );
  await expect(source.readPage(null, null, 1)).rejects.toThrow(
    "Could not read public services",
  );
  await expect(source.readPage(null, null, 1)).rejects.toThrow(
    "Invalid sitemap inventory ID",
  );
});
