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

export function listingIntentLabel(intent: unknown): "For rent" | "For sale" {
  return normalizeListingIntent(intent) === "sale" ? "For sale" : "For rent";
}
