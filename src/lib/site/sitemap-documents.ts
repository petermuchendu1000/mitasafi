import { createClient } from "@supabase/supabase-js";
import { unstable_cache } from "next/cache";
import type { Database } from "@/types/database";
import {
  INVENTORY_SITEMAP_KINDS,
  inventorySitemapPath,
  planInventorySitemaps,
  readInventorySitemap,
  type InventorySitemapKind,
} from "./inventory-sitemap";
import {
  getAvailablePrioritySearches,
  INVENTORY_REVALIDATE_SECONDS,
} from "./local-search-inventory";
import { localSearchInventoryTag } from "./local-search-cache";
import { createRentalSitemapSource } from "./rental-sitemap-source";
import {
  createProviderSitemapSource,
  createServiceSitemapSource,
} from "./service-sitemap-source";

const sourceFactories = {
  rentals: createRentalSitemapSource,
  providers: createProviderSitemapSource,
  services: createServiceSitemapSource,
};

function inventorySource(kind: InventorySitemapKind) {
  const anonymous = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) => {
          const deadline = AbortSignal.timeout(4000);
          return fetch(input, {
            ...init,
            signal: init?.signal
              ? AbortSignal.any([init.signal, deadline])
              : deadline,
          });
        },
      },
    },
  );
  return sourceFactories[kind](anonymous);
}

const cacheOptions = {
  revalidate: INVENTORY_REVALIDATE_SECONDS,
  tags: [localSearchInventoryTag],
};

export const getInventorySitemapPrefixes = unstable_cache(
  async (kind: InventorySitemapKind) =>
    planInventorySitemaps(inventorySource(kind)),
  ["marketplace-sitemap-shards-v1"],
  cacheOptions,
);

export const getInventorySitemapPaths = unstable_cache(
  async (kind: InventorySitemapKind, prefix: string) =>
    readInventorySitemap(inventorySource(kind), prefix),
  ["marketplace-sitemap-urls-v1"],
  cacheOptions,
);

export async function getSitemapIndexPaths() {
  const documents = await Promise.all(
    INVENTORY_SITEMAP_KINDS.map(async (kind) => {
      const prefixes = await getInventorySitemapPrefixes(kind);
      return prefixes.map((prefix) => inventorySitemapPath(kind, prefix));
    }),
  );
  return ["/sitemap-pages.xml", ...documents.flat()];
}

export async function getPageSitemapPaths() {
  const searches = await getAvailablePrioritySearches();
  return [
    "/",
    "/find",
    "/properties",
    "/services",
    "/services/browse",
    "/landlords",
    "/service-providers",
    "/guides/tenants",
    "/contact",
    ...searches.map(({ path }) => path),
  ];
}
