export const MAX_SEARCH_BEDROOMS = 6;

export function isValidSearchBedrooms(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_SEARCH_BEDROOMS
  );
}

/** Parse a public URL or API value. Invalid and excessive values are ignored. */
export function parseSearchBedrooms(value: unknown): number | undefined {
  if (typeof value === "number") {
    return isValidSearchBedrooms(value) ? value : undefined;
  }
  if (typeof value !== "string" || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return isValidSearchBedrooms(parsed) ? parsed : undefined;
}

/** Clamp a journey input immediately so a pasted 10000 cannot become a filter. */
export function normalizeBedroomInput(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return Math.min(
    MAX_SEARCH_BEDROOMS,
    Math.max(0, Math.trunc(parsed)),
  );
}

export interface SearchBedroomQuery {
  bedroomsMin?: unknown;
  bedroomsMax?: unknown;
  bedrooms?: unknown;
  beds?: unknown;
}

/** Resolve journey, exact and legacy minimum filters with one consistent cap. */
export function parseSearchBedroomRange(query: SearchBedroomQuery) {
  const journeyMinimum = parseSearchBedrooms(query.bedroomsMin);
  const journeyMaximum = parseSearchBedrooms(query.bedroomsMax);
  const exact = parseSearchBedrooms(query.bedrooms);
  const minimum = parseSearchBedrooms(query.beds);
  return {
    minBedrooms: journeyMinimum ?? exact ?? minimum,
    maxBedrooms:
      journeyMaximum ??
      exact ??
      (minimum === 0 || minimum === MAX_SEARCH_BEDROOMS
        ? minimum
        : undefined),
  };
}
