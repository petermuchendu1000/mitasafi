const searchableListingFields = ["title", "description", "area"];

export const listingKesFilter = "currency.eq.KES,currency.is.null";
export const residentialListingFilter =
  "listing_category.eq.residential,listing_category.is.null";

function searchPattern(value: string) {
  // PostgREST uses backslashes to escape punctuation inside a quoted value.
  return `"${value.replace(/[\\"]/g, "\\$&")}"`;
}

export function listingKeywordFilter(query: string) {
  // PostgreSQL's literal pattern prefix preserves characters such as %, _, and
  // * as text, while imatch still performs a case-insensitive substring match.
  const pattern = searchPattern(`***=${query}`);
  return searchableListingFields
    .map((field) => `${field}.imatch.${pattern}`)
    .join(",");
}

export function listingAreaFilter(area: string) {
  return `area.imatch.${searchPattern(`***=${area}`)}`;
}

export function listingLocationFilter(areas: readonly string[]) {
  const aliases = new Set(
    areas.flatMap((name) => [name, name.toLowerCase().replace(/ /g, "-")]),
  );
  const names = Array.from(aliases, (name) =>
    name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  );
  const pattern = searchPattern(`^(${names.join("|")})$`);
  return `city.imatch.${pattern},area.imatch.${pattern}`;
}
