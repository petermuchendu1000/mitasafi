import type {
  LocationContext,
  LocationMatch,
  LocationResolver,
} from "./resolver";

export interface LocationCriteria {
  /** A single legacy area value, or selected values from marketplace filters. */
  area?: string | readonly string[] | null;
  /** Additional selected areas. Combined with area and matched as one OR group. */
  areas?: readonly string[] | null;
  /** A legacy place slug/name, canonical key, or canonical ID. */
  location?: string | null;
  locationKey?: string | null;
  locationId?: string | null;
  /** Legacy city context for callers that do not have a canonical place. */
  city?: string | null;
}

export interface ResolvedLocationCriterion {
  value: string;
  match: LocationMatch | undefined;
}

/** Parse the comma-separated area format shared by marketplace URLs and APIs. */
export function parseLocationAreaValues(value: string | null | undefined) {
  return Array.from(new Set((value ?? "")
    .split(",")
    .map((area) => area.trim().slice(0, 100).trim())
    .filter(Boolean)));
}

/**
 * Resolve broad location context first, then each selected area in that context.
 * Consumers can use the place as context alone or also apply it as a broad
 * filter. Ambiguous names remain unresolved unless the context identifies one.
 */
export function resolveLocationCriteria(
  resolver: LocationResolver,
  criteria: LocationCriteria,
) {
  const locationValue = [
    criteria.locationKey,
    criteria.locationId,
    criteria.location,
  ].find((value) => Boolean(value?.trim()))?.trim() ?? "";
  const city = criteria.city?.trim() ?? "";
  const legacyContext: LocationContext = city ? { city } : {};
  const locationMatch = locationValue
    ? resolver.match(locationValue, legacyContext)
    : undefined;
  const context = locationMatch
    ? resolver.contextFor(locationMatch)
    : legacyContext;
  const rawAreas = [
    ...(typeof criteria.area === "string" ? [criteria.area] : criteria.area ?? []),
    ...(criteria.areas ?? []),
  ];
  const areas = Array.from(new Set(rawAreas.map((value) => value.trim()).filter(Boolean)));
  const areaMatches: ResolvedLocationCriterion[] = areas.map((value) => ({
    value,
    match: resolver.match(value, context),
  }));

  return { locationValue, locationMatch, areaMatches };
}
