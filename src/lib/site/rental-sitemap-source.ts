import type { SupabaseClient } from "@supabase/supabase-js";
import { generateListingSlug } from "@/lib/listings/types";
import type { Database } from "@/types/database";
import type { InventorySitemapSource, SitemapRange } from "./inventory-sitemap";

export function createRentalSitemapSource(
  client: SupabaseClient<Database>,
): InventorySitemapSource {
  function activeListings(range: SitemapRange, head = false) {
    const query = client
      .from("listings")
      .select(
        "id, bedrooms, property_type, area",
        head ? { count: "exact", head } : undefined,
      )
      .eq("status", "active");
    return range ? query.gte("id", range.min).lte("id", range.max) : query;
  }

  return {
    async count(range) {
      const { count, error } = await activeListings(range, true);
      if (error || count === null) {
        throw new Error("Could not count active rentals", { cause: error });
      }
      return count;
    },
    async readPage(range, after, limit) {
      const query = activeListings(range);
      const page = after ? query.gt("id", after) : query;
      const { data, error } = await page.order("id").limit(limit);
      if (error || !data) {
        throw new Error("Could not read active rentals", { cause: error });
      }
      // The listing view counter also changes updated_at. Omit lastmod so
      // crawlers do not mistake a page view for an edit to the listing.
      return data.map((listing) => ({
        id: listing.id,
        path: `/listings/${generateListingSlug(listing)}`,
      }));
    },
  };
}
