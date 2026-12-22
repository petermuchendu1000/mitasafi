import { locationResolver } from "@/lib/locations";
import {
  resolveLocationCriteria,
  type LocationCriteria,
} from "@/lib/locations/criteria";
import {
  exactNamesPattern,
  legacyLocationMatchFilter,
} from "@/lib/locations/postgrest";
import type { LocationMatch } from "@/lib/locations/resolver";

export type ProviderLocationCriteria = LocationCriteria;

// provider_service_areas has one legacy display column, so both broad area and
// city aliases must be matched against area_name.
const columns = {
  locationId: "location_id",
  townId: "town_id",
  area: "area_name",
  city: "area_name",
};

export function resolveProviderLocationMatches(criteria: ProviderLocationCriteria) {
  return resolveLocationCriteria(locationResolver, criteria);
}

/**
 * Canonical matching before the ID-column migration uses exact catalogue text.
 * Switch this function to locationMatchFilter together with the schema migration.
 */
export function canonicalProviderLocationFilter(match: LocationMatch) {
  return legacyLocationMatchFilter(match, columns);
}

/** Unknown typed coverage keeps the old exact-area meaning, ignoring case. */
export function providerAreaTextFilter(value: string) {
  const pattern = exactNamesPattern([value.trim()]);
  return pattern ? `area_name.imatch.${pattern}` : null;
}

/**
 * Build one embedded-coverage OR group. Selected areas are alternatives; a
 * broad location is used only when no specific area was selected.
 */
export function providerLocationFilter(criteria: ProviderLocationCriteria) {
  const { locationValue, locationMatch, areaMatches } =
    resolveProviderLocationMatches(criteria);
  const selected = areaMatches.length
    ? areaMatches
    : [{ value: locationValue, match: locationMatch }];

  return selected
    .map(({ value, match }) => match
      ? canonicalProviderLocationFilter(match)
      : providerAreaTextFilter(value))
    .filter((value): value is string => Boolean(value))
    .join(",");
}
