import type { LocationMatch } from "./resolver";

export interface LocationFilterColumns {
  locationId: string;
  townId: string;
  area?: string;
  city?: string;
}

export function quotePostgrestPattern(value: string) {
  return `"${value.replace(/[\\"]/g, "\\$&")}"`;
}

export function exactNamesPattern(values: readonly string[]) {
  const names = Array.from(new Set(values.filter(Boolean)), (name) =>
    name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  );
  return names.length ? quotePostgrestPattern(`^(${names.join("|")})$`) : null;
}

function inFilter(column: string, values: readonly string[]) {
  return values.length ? `${column}.in.(${Array.from(new Set(values)).join(",")})` : null;
}

function locationTextConditions(match: LocationMatch, columns: LocationFilterColumns) {
  return [
    columns.area ? { field: columns.area, pattern: exactNamesPattern(match.areaNames) } : null,
    columns.city ? { field: columns.city, pattern: exactNamesPattern(match.cityNames) } : null,
  ].filter((value): value is { field: string; pattern: string } => Boolean(value?.pattern));
}

/**
 * Build one PostgREST OR group for a canonical location match. Text conditions
 * are restricted to rows whose canonical IDs are both null, so display text
 * cannot override a conflicting backfilled identity.
 */
export function locationMatchFilter(match: LocationMatch, columns: LocationFilterColumns) {
  const conditions = [inFilter(columns.locationId, match.locationIds)];
  const townFilter = inFilter(
    columns.townId,
    match.location.kind === "neighbourhood" ? match.locationIds : match.townIds,
  );
  if (townFilter) {
    conditions.push(
      match.location.kind === "neighbourhood"
        ? `and(${columns.locationId}.is.null,${townFilter})`
        : townFilter,
    );
  }

  for (const { field, pattern } of locationTextConditions(match, columns)) {
    conditions.push(`and(${columns.locationId}.is.null,${columns.townId}.is.null,${field}.imatch.${pattern})`);
  }

  return conditions.filter((value): value is string => Boolean(value)).join(",");
}

/**
 * Pre-migration compatibility for databases without canonical ID columns yet.
 * Consumers must switch to locationMatchFilter in the same release that adds
 * those columns; otherwise conflicting display text could override an ID.
 */
export function legacyLocationMatchFilter(match: LocationMatch, columns: LocationFilterColumns) {
  return locationTextConditions(match, columns)
    .map(({ field, pattern }) => `${field}.imatch.${pattern}`)
    .join(",");
}

export function locationMatchesFilter(matches: readonly LocationMatch[], columns: LocationFilterColumns) {
  return matches
    .map((match) => locationMatchFilter(match, columns))
    .filter(Boolean)
    .join(",");
}
