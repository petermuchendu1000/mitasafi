import type { ListingCard } from "@/lib/listings/types";

export const savedListingBatchSize = 50;

async function fetchBatch(ids: readonly string[], signal: AbortSignal) {
  const query = new URLSearchParams({ ids: ids.join(",") });
  const response = await fetch(`/api/listings/batch?${query}`, { signal });
  if (!response.ok) throw new Error("Could not load saved properties.");

  const body = (await response.json()) as { listings?: ListingCard[] } | null;
  const listings = body?.listings;
  if (
    !Array.isArray(listings) ||
    listings.some(
      (listing) =>
        !listing ||
        !ids.includes(listing.id) ||
        typeof listing.status !== "string",
    )
  ) {
    throw new Error("Could not read saved properties.");
  }
  return listings;
}

export async function fetchSavedListingCards(
  ids: readonly string[],
  signal: AbortSignal,
) {
  const batches: ReturnType<typeof fetchBatch>[] = [];
  for (let start = 0; start < ids.length; start += savedListingBatchSize) {
    batches.push(
      fetchBatch(ids.slice(start, start + savedListingBatchSize), signal),
    );
  }

  const fetched = (await Promise.all(batches)).flat();
  const byId = new Map(fetched.map((listing) => [listing.id, listing]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}
