/** @jest-environment node */

import { createClient } from "@supabase/supabase-js";
import { resolveListingRef } from "@/lib/listings/id-prefix";
import type { Database } from "@/types/database";
import { createRentalSitemapSource } from "./rental-sitemap-source";

const firstId = "abcd1234-1111-4111-a111-111111111111";
const secondId = "abcd1234-2222-4222-a222-222222222222";
const range = {
  min: "a0000000-0000-0000-0000-000000000000",
  max: "afffffff-ffff-ffff-ffff-ffffffffffff",
};
const fields = "id,bedrooms,property_type,area";

function rentalSource(fetch: typeof globalThis.fetch) {
  const client = createClient<Database>(
    "https://database.example.test",
    "anon",
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch },
    },
  );
  return createRentalSitemapSource(client);
}

it("counts exactly and reads only active rentals in the same shard", async () => {
  const requests: Request[] = [];
  const source = rentalSource(async (input, init) => {
    requests.push(new Request(input, init));
    return init?.method === "HEAD"
      ? new Response(null, { headers: { "content-range": "*/42" } })
      : Response.json([
          {
            id: firstId,
            bedrooms: 1,
            property_type: "apartment",
            area: "Juja",
          },
          {
            id: secondId,
            bedrooms: 0,
            property_type: "office",
            area: "Kiambu",
          },
        ]);
  });

  await expect(source.count(range)).resolves.toBe(42);
  const rows = await source.readPage(range, range.min, 100);
  expect(rows).toEqual([
    {
      id: firstId,
      path: "/listings/1br-apartment-juja-abcd123411114111a111111111111111",
    },
    {
      id: secondId,
      path: "/listings/office-kiambu-abcd123422224222a222222222222222",
    },
  ]);
  for (const { id, path } of rows) {
    expect(resolveListingRef(path.split("/").at(-1))).toEqual({
      kind: "id",
      id,
    });
  }

  const [count, page] = requests;
  expect(count.method).toBe("HEAD");
  expect(count.headers.get("prefer")).toMatch(/count=exact/);
  expect(page.method).toBe("GET");
  for (const request of requests) {
    const url = new URL(request.url);
    expect(url.pathname).toBe("/rest/v1/listings");
    expect(url.searchParams.get("select")).toBe(fields);
    expect(url.searchParams.get("status")).toBe("eq.active");
    expect(url.searchParams.getAll("id")).toEqual([
      `gte.${range.min}`,
      `lte.${range.max}`,
      ...(request === page ? [`gt.${range.min}`] : []),
    ]);
  }
  const pageParams = new URL(page.url).searchParams;
  expect(pageParams.get("order")).toBe("id.asc");
  expect(pageParams.get("limit")).toBe("100");
});

it("reads unbounded first pages without an ID filter", async () => {
  const source = rentalSource(async (input) => {
    expect(new URL(input.toString()).searchParams.has("id")).toBe(false);
    return Response.json([]);
  });
  await expect(source.readPage(null, null, 100)).resolves.toEqual([]);
});

it("surfaces errors and refuses to treat a missing exact count as empty", async () => {
  const failed = rentalSource(async () => new Response(null, { status: 503 }));
  await expect(failed.count(null)).rejects.toThrow(
    "Could not count active rentals",
  );
  await expect(failed.readPage(null, null, 100)).rejects.toThrow(
    "Could not read active rentals",
  );

  const missingCount = rentalSource(async () => new Response(null));
  await expect(missingCount.count(null)).rejects.toThrow(
    "Could not count active rentals",
  );
});
