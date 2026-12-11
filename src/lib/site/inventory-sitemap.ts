export const INVENTORY_SITEMAP_KINDS = [
  "rentals",
  "providers",
  "services",
] as const;
export type InventorySitemapKind = (typeof INVENTORY_SITEMAP_KINDS)[number];
export type SitemapRange = { min: string; max: string } | null;
export type SitemapRow = { id: string; path: string };

export interface InventorySitemapSource {
  count(range: SitemapRange): Promise<number>;
  readPage(
    range: SitemapRange,
    after: string | null,
    limit: number,
  ): Promise<SitemapRow[]>;
}

export const SITEMAP_MAX_URLS = 50_000;
const SHARD_TARGET = 5_000;
const PAGE_SIZE = 500;
const COUNT_CONCURRENCY = 8;
const HEX = "0123456789abcdef";
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PART = /^(rentals|providers|services)(?:-([0-9a-f]{1,32}))?$/;

export function parseInventorySitemapPart(part: string) {
  const match = PART.exec(part);
  return match
    ? { kind: match[1] as InventorySitemapKind, prefix: match[2] ?? "" }
    : null;
}

export function inventorySitemapPath(
  kind: InventorySitemapKind,
  prefix: string,
) {
  return `/sitemap-${kind}${prefix ? `-${prefix}` : ""}.xml`;
}

function uuidRange(prefix: string): SitemapRange {
  if (!prefix) return null;
  const toUuid = (fill: string) =>
    prefix
      .padEnd(32, fill)
      .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  return { min: toUuid("0"), max: toUuid("f") };
}

/** Split large inventories by immutable UUID range so edits do not shift other pages. */
export async function planInventorySitemaps(
  source: InventorySitemapSource,
): Promise<string[]> {
  const pending = [""];
  const ready: string[] = [];
  while (pending.length) {
    const batch = pending.splice(0, COUNT_CONCURRENCY);
    const counts = await Promise.all(
      batch.map((prefix) => source.count(uuidRange(prefix))),
    );
    for (const [index, prefix] of batch.entries()) {
      const count = counts[index];
      if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error("Invalid sitemap inventory count");
      }
      if (count === 0) continue;
      if (count <= SHARD_TARGET) {
        ready.push(prefix);
      } else {
        if (prefix.length === 32)
          throw new Error("Sitemap UUID range cannot split further");
        for (const digit of HEX) pending.push(prefix + digit);
      }
      if (ready.length > SITEMAP_MAX_URLS)
        throw new Error("Too many sitemap documents");
    }
  }
  return ready.sort();
}

export async function readInventorySitemap(
  source: InventorySitemapSource,
  prefix: string,
): Promise<string[]> {
  const range = uuidRange(prefix);
  const paths: string[] = [];
  let after: string | null = null;
  for (;;) {
    const rows = await source.readPage(range, after, PAGE_SIZE);
    if (rows.length === 0) return paths;
    if (paths.length + rows.length > SITEMAP_MAX_URLS) {
      throw new Error("Inventory sitemap exceeds the URL limit");
    }
    for (const { id, path } of rows) {
      if (
        !UUID.test(id) ||
        (after !== null && id <= after) ||
        (range && (id < range.min || id > range.max))
      ) {
        throw new Error(
          "Inventory sitemap cursor is outside its ordered UUID range",
        );
      }
      if (!path.startsWith("/") || path.startsWith("//")) {
        throw new Error("Invalid sitemap path");
      }
      paths.push(path);
      after = id;
    }
  }
}
