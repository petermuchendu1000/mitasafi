import { locationContext, matchLocation } from "@/lib/locations";
import { legacyLocationMatchFilter } from "@/lib/locations/postgrest";
import type { LocationMatch } from "@/lib/locations/resolver";

export interface ListingLocationCriteria {
  area?: string;
  city?: string;
  locationKey?: string;
  locationId?: string;
}

const columns = {
  locationId: "location_id",
  townId: "town_id",
  area: "area",
  city: "city",
};

export function resolveListingLocationMatches(criteria: ListingLocationCriteria) {
  const locationValue = criteria.locationKey || criteria.locationId;
  const locationMatch = locationValue ? matchLocation(locationValue) : undefined;
  const context = locationMatch
    ? locationContext(locationMatch)
    : criteria.city
      ? { city: criteria.city }
      : {};
  const areaMatch = criteria.area ? matchLocation(criteria.area, context) : undefined;
  return { locationMatch, areaMatch };
}

/**
 * Canonical matching before the ID-column migration uses exact catalogue text.
 * Switch this function to locationMatchFilter together with the schema migration.
 */
export function canonicalListingLocationFilter(match: LocationMatch) {
  return legacyLocationMatchFilter(match, columns);
}
