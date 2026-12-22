import catalogue from "./catalogue.json";
import { createLocationResolver } from "./resolver";
import type {
  CanonicalLocation,
  LocationContext,
  LocationRecord,
} from "./resolver";

// This module imports the complete catalogue and is intended for server code.
// Browser components use the small generated views in src/lib/locations/views.
export const locations = catalogue.locations as unknown as CanonicalLocation[];
export const locationResolver = createLocationResolver(locations);

export function getLocationById(id: string | null | undefined) {
  return id ? locationResolver.byId.get(id.toLowerCase()) : undefined;
}

export function getLocationByKey(key: string | null | undefined) {
  return key ? locationResolver.byKey.get(key.toLowerCase()) : undefined;
}

export function resolveLocation(value: string | null | undefined, context: LocationContext = {}) {
  return locationResolver.resolve(value, context);
}

export function resolveLocationCandidates(value: string | null | undefined, context: LocationContext = {}) {
  return locationResolver.candidates(value, context);
}

export function matchLocation(value: string | null | undefined, context: LocationContext = {}) {
  return locationResolver.match(value, context);
}

export function matchCanonicalLocation(location: CanonicalLocation) {
  return locationResolver.matchFor(location);
}

export function locationContext(match: ReturnType<typeof matchCanonicalLocation>) {
  return locationResolver.contextFor(match);
}

export function locationRecordMatches(
  match: ReturnType<typeof matchCanonicalLocation>,
  record: LocationRecord,
) {
  return locationResolver.recordMatches(match, record);
}

export { normalizeLocationValue } from "./resolver";
export type {
  CanonicalLocation,
  LocationContext,
  LocationKind,
  LocationMatch,
  LocationRecord,
} from "./resolver";
