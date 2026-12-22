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

/**
 * Build one PostgREST OR group for a canonical location match. Text conditions
 * are restricted to rows whose canonical IDs are both null, so display text
 * cannot override a conflicting backfilled identity.
 */
export function locationMatchFilter(match: LocationMatch, columns: LocationFilterColumns) {
  const conditions = [
    inFilter(columns.locationId, match.locationIds),
    match.location.kind === "neighbourhood"
      ? inFilter(columns.townId, match.locationIds) &&
        `and(${columns.locationId}.is.null,${inFilter(columns.townId, match.locationIds)})`
      : inFilter(columns.townId, match.townIds),
  ].filter((value): value is string => Boolean(value));

  const textConditions = [
    columns.area ? { field: columns.area, pattern: exactNamesPattern(match.areaNames) } : null,
    columns.city ? { field: columns.city, pattern: exactNamesPattern(match.cityNames) } : null,
  ].filter((value): value is { field: string; pattern: string } => Boolean(value?.pattern));

  for (const { field, pattern } of textConditions) {
    conditions.push(`and(${columns.locationId}.is.null,${columns.townId}.is.null,${field}.imatch.${pattern})`);
  }

  return conditions.join(",");
}

export function locationMatchesFilter(matches: readonly LocationMatch[], columns: LocationFilterColumns) {
  return matches
    .map((match) => locationMatchFilter(match, columns))
    .filter(Boolean)
    .join(",");
}
