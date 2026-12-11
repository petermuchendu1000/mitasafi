import type { SupabaseClient } from "@supabase/supabase-js";
import { sanitizeUUID } from "@/lib/security/sanitize";
import type { Database } from "@/types/database";
import type { InventorySitemapSource, SitemapRange } from "./inventory-sitemap";

const exactCount = { count: "exact", head: true } as const;

function inRange<
  Query extends {
    gte(column: "id", value: string): Query;
    lte(column: "id", value: string): Query;
  },
>(query: Query, range: SitemapRange): Query {
  return range ? query.gte("id", range.min).lte("id", range.max) : query;
}

function providerPath(id: string) {
  return `/services/provider/${checkedId(id)}`;
}

function checkedId(id: string) {
  if (sanitizeUUID(id) !== id) throw new Error("Invalid sitemap inventory ID");
  return id;
}

/** Use the anonymous client to match the public profile route. */
export function createProviderSitemapSource(
  client: SupabaseClient<Database>,
): InventorySitemapSource {
  const eligible = (options?: typeof exactCount) =>
    client
      .from("service_providers")
      .select("id", options)
      .eq("is_active", true)
      .eq("account_status", "active");

  return {
    async count(range) {
      const { count, error } = await inRange(eligible(exactCount), range);
      if (error || count === null)
        throw new Error("Could not count public providers");
      return count;
    },
    async readPage(range, after, limit) {
      const page = inRange(eligible(), range)
        .order("id", { ascending: true })
        .limit(limit);
      const { data, error } = await (after ? page.gt("id", after) : page);
      if (error || !Array.isArray(data))
        throw new Error("Could not read public providers");
      return data.map(({ id }) => ({ id, path: providerPath(id) }));
    },
  };
}

/**
 * The anonymous provider_services policy enforces both the parent's public
 * status and catalog publication, including category and subcategory state.
 */
export function createServiceSitemapSource(
  client: SupabaseClient<Database>,
): InventorySitemapSource {
  const eligible = (options?: typeof exactCount) =>
    client
      .from("provider_services")
      .select("id,provider_id", options)
      .eq("is_active", true);

  return {
    async count(range) {
      const { count, error } = await inRange(eligible(exactCount), range);
      if (error || count === null)
        throw new Error("Could not count public services");
      return count;
    },
    async readPage(range, after, limit) {
      const page = inRange(eligible(), range)
        .order("id", { ascending: true })
        .limit(limit);
      const { data, error } = await (after ? page.gt("id", after) : page);
      if (error || !Array.isArray(data))
        throw new Error("Could not read public services");
      return data.map(({ id, provider_id }) => ({
        id,
        path: `${providerPath(provider_id)}/service/${checkedId(id)}`,
      }));
    },
  };
}
