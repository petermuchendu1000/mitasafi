import findMyHomeView from "@/lib/locations/views/find-my-home.json";

/**
 * Curated property-market suggestions generated from the canonical catalogue.
 * They are not official boundaries or a claim that listings exist in every area.
 * The journey still accepts arbitrary typed areas; server-side resolution maps
 * known values to canonical IDs without rejecting unknown text.
 */
export const NEIGHBOURHOODS_BY_TOWN = findMyHomeView.neighbourhoodsByTown as Record<
  string,
  readonly string[]
>;

export function neighbourhoodSuggestions(locationSlug: string): readonly string[] {
  return NEIGHBOURHOODS_BY_TOWN[locationSlug] ?? [];
}
