import { locationResolver } from "@/lib/locations";
import {
  resolveLocationCriteria,
  type LocationCriteria,
} from "@/lib/locations/criteria";
import { legacyLocationMatchFilter } from "@/lib/locations/postgrest";
import type { LocationMatch } from "@/lib/locations/resolver";

export type ListingLocationCriteria = LocationCriteria;

const columns = {
  locationId: "location_id",
  townId: "town_id",
  area: "area",
  city: "city",
};

export function resolveListingLocationMatches(criteria: ListingLocationCriteria) {
  const { locationMatch, areaMatches } = resolveLocationCriteria(
    locationResolver,
    criteria,
  );
  return { locationMatch, areaMatch: areaMatches[0]?.match, areaMatches };
}

/**
 * Canonical matching before the ID-column migration uses exact catalogue text.
 * Switch this function to locationMatchFilter together with the schema migration.
 */
export function canonicalListingLocationFilter(match: LocationMatch) {
  return legacyLocationMatchFilter(match, columns);
}
