import {
  inventorySitemapPath,
  parseInventorySitemapPart,
  planInventorySitemaps,
  readInventorySitemap,
  SITEMAP_MAX_URLS,
  type InventorySitemapSource,
  type SitemapRange,
  type SitemapRow,
} from "./inventory-sitemap";

function row(prefix: string, suffix: number): SitemapRow {
  const id = `${prefix.padEnd(8, "0")}-0000-4000-8000-${suffix.toString(16).padStart(12, "0")}`;
  return { id, path: `/listings/${id}` };
}

function within(row: SitemapRow, range: SitemapRange) {
  return !range || (row.id >= range.min && row.id <= range.max);
}

it("builds disjoint UUID partitions only where eligible inventory needs them", async () => {
  const rows = [
    ...Array.from({ length: 5_000 }, (_, index) => row("af", index)),
    row("a1", 1),
    row("f", 1),
  ];
  const count = jest.fn(
    async (range: SitemapRange) =>
      rows.filter((entry) => within(entry, range)).length,
  );
  const source: InventorySitemapSource = {
    count,
    readPage: async () => [],
  };

  expect(await planInventorySitemaps(source)).toEqual(["a1", "af", "f"]);
  expect(count.mock.calls).toContainEqual([
    {
      min: "af000000-0000-0000-0000-000000000000",
      max: "afffffff-ffff-ffff-ffff-ffffffffffff",
    },
  ]);
  expect(count).toHaveBeenCalledTimes(33);
});

it("keeps a small inventory together, omits empty groups and propagates count failures", async () => {
  const source: InventorySitemapSource = {
    count: jest.fn(),
    readPage: async () => [],
  };
  const count = jest.mocked(source.count);
  count
    .mockResolvedValueOnce(1)
    .mockResolvedValueOnce(0)
    .mockRejectedValueOnce(new Error("count failed"));

  expect(await planInventorySitemaps(source)).toEqual([""]);
  expect(await planInventorySitemaps(source)).toEqual([]);
  await expect(planInventorySitemaps(source)).rejects.toThrow("count failed");

  // A total that is not a real count must stop the plan. NaN compares false
  // against the shard target and would split to depth 32, and a negative
  // total would advertise a document with nothing in it.
  for (const broken of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY]) {
    count.mockResolvedValueOnce(broken);
    await expect(planInventorySitemaps(source)).rejects.toThrow(
      "Invalid sitemap inventory count",
    );
  }
});

it("uses an exclusive cursor and reads until empty even when the database returns fewer rows than requested", async () => {
  const examples = [row("a", 1), row("a", 2), row("a", 3)];
  const readPage = jest.fn(async (_range: SitemapRange, after: string | null) =>
    examples
      .filter((record) => after === null || record.id > after)
      .slice(0, 1),
  );
  const source: InventorySitemapSource = { count: async () => 3, readPage };

  expect(await readInventorySitemap(source, "a")).toEqual(
    examples.map(({ path }) => path),
  );
  expect(readPage.mock.calls.map(([, after]) => after)).toEqual([
    null,
    ...examples.map(({ id }) => id),
  ]);
  expect(readPage.mock.calls.map(([range]) => range)).toEqual(
    Array(4).fill({
      min: "a0000000-0000-0000-0000-000000000000",
      max: "afffffff-ffff-ffff-ffff-ffffffffffff",
    }),
  );
});

it("rejects drifting or stalled responses instead of emitting duplicates or a partial sitemap", async () => {
  const testRow = row("a", 1);
  const source: InventorySitemapSource = {
    count: async () => 1,
    readPage: jest.fn(),
  };
  const readPage = jest.mocked(source.readPage);
  readPage.mockResolvedValueOnce([testRow]).mockResolvedValueOnce([testRow]);
  await expect(readInventorySitemap(source, "a")).rejects.toThrow(
    "ordered UUID range",
  );
  readPage.mockResolvedValueOnce([row("b", 2)]);
  await expect(readInventorySitemap(source, "a")).rejects.toThrow(
    "ordered UUID range",
  );
  readPage
    .mockResolvedValueOnce([testRow])
    .mockRejectedValueOnce(new Error("page failed"));
  await expect(readInventorySitemap(source, "")).rejects.toThrow("page failed");

  // The cursor and the shard bounds are compared as strings, which only
  // matches the database's UUID ordering while every ID is canonical and
  // lower case.
  for (const id of [testRow.id.toUpperCase(), "not-a-uuid", `${testRow.id}0`]) {
    readPage.mockResolvedValueOnce([{ id, path: "/listings/x" }]);
    await expect(readInventorySitemap(source, "a")).rejects.toThrow(
      "ordered UUID range",
    );
  }
});

it("refuses a path that could point somewhere other than this site", async () => {
  const source: InventorySitemapSource = {
    count: async () => 1,
    readPage: jest.fn(),
  };
  const readPage = jest.mocked(source.readPage);
  // siteUrl concatenates today, so "//host/x" stays on our own domain. This
  // is what keeps that true if it ever joins with new URL() instead.
  for (const path of ["//mitasafi.example/listings/a", "listings/a", ""]) {
    readPage.mockResolvedValueOnce([{ id: row("a", 1).id, path }]);
    await expect(readInventorySitemap(source, "a")).rejects.toThrow(
      "Invalid sitemap path",
    );
  }
});

it("refuses a shard that grew beyond the sitemap limit after being advertised", async () => {
  let next = 0;
  const source: InventorySitemapSource = {
    count: async () => 1,
    readPage: async (_range, _after, limit) =>
      Array.from({ length: limit }, () => row("a", next++)),
  };
  await expect(readInventorySitemap(source, "a")).rejects.toThrow("URL limit");
  expect(next).toBeGreaterThan(SITEMAP_MAX_URLS);
});

it("advertises only canonical root-level sitemap document names", () => {
  expect(inventorySitemapPath("rentals", "")).toBe("/sitemap-rentals.xml");
  expect(inventorySitemapPath("services", "a0")).toBe(
    "/sitemap-services-a0.xml",
  );
  expect(parseInventorySitemapPart("providers-a01")).toEqual({
    kind: "providers",
    prefix: "a01",
  });
  for (const invalid of [
    "pages",
    "rentals-",
    "rentals-../",
    "services-A0",
    "services-a-1",
    `rentals-${"0".repeat(33)}`,
  ]) {
    expect(parseInventorySitemapPart(invalid)).toBeNull();
  }
});
