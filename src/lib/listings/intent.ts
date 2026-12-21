export const LISTING_INTENTS = ["rent", "sale"] as const;
export const MAX_LISTING_SALE_PRICE = 999_999_999_999;

export type ListingIntent = (typeof LISTING_INTENTS)[number];

export function normalizeListingIntent(value: unknown): ListingIntent {
  return value === "sale" ? "sale" : "rent";
}

export function listingPriceColumn(
  intent: unknown,
): "rent_amount" | "sale_price" {
  return normalizeListingIntent(intent) === "sale"
    ? "sale_price"
    : "rent_amount";
}

export function listingPrice(listing: {
  intent?: unknown;
  rent_amount: number | null;
  sale_price?: number | null;
}): number | null {
  return normalizeListingIntent(listing.intent) === "sale"
    ? listing.sale_price ?? null
    : listing.rent_amount;
}

export function isResidentialLand(listing: {
  property_type: string;
  listing_category?: string | null;
}): boolean {
  return (
    listing.property_type === "land" &&
    listing.listing_category !== "commercial"
  );
}

export interface ListingSizeDisplay {
  value: number;
  unit: "acres" | "m²" | "sq ft";
}

function positiveSize(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Return the stored size with the unit its owner actually selected.
 *
 * The legacy column is named size_sqft even when size_unit is sqm. Prefer the
 * general fields used by the current land form and review screen, then fall
 * back to older plot-specific columns instead of dropping the size on cards.
 */
export function listingSize(listing: {
  property_type: string;
  listing_category?: string | null;
  plot_size_acres?: number | null;
  size_sqft?: number | null;
  size_sqm?: number | null;
  size_unit?: string | null;
}): ListingSizeDisplay | null {
  const plotSizeAcres = listing.plot_size_acres;
  const sizeSqft = listing.size_sqft;
  const sizeSqm = listing.size_sqm;
  if (positiveSize(sizeSqft)) {
    return {
      value: sizeSqft,
      unit: listing.size_unit === "sqm" ? "m²" : "sq ft",
    };
  }
  if (positiveSize(sizeSqm)) {
    return { value: sizeSqm, unit: "m²" };
  }
  if (positiveSize(plotSizeAcres)) {
    return { value: plotSizeAcres, unit: "acres" };
  }
  return null;
}

/** A share description that never turns a zero-bedroom plot into "0 bed". */
export function listingShareDescription(listing: {
  property_type: string;
  listing_category?: string | null;
  bedrooms: number;
  area: string;
  intent?: unknown;
}): string {
  const intent = normalizeListingIntent(listing.intent) === "sale"
    ? "for sale"
    : "for rent";
  if (isResidentialLand(listing)) {
    return `residential land ${intent} in ${listing.area}`;
  }
  const bedrooms = listing.bedrooms > 0 ? `${listing.bedrooms} bed ` : "";
  const propertyType = listing.property_type.replace(/_/g, " ");
  return `${bedrooms}${propertyType} ${intent} in ${listing.area}`;
}

/** The legacy status enum has no sold value, so never call a sale "Rented". */
export function listingRentedStatusLabel(
  intent: unknown,
): "Rented" | "Unavailable" {
  return normalizeListingIntent(intent) === "sale" ? "Unavailable" : "Rented";
}

export function listingIntentLabel(intent: unknown): "For rent" | "For sale" {
  return normalizeListingIntent(intent) === "sale" ? "For sale" : "For rent";
}
