import placeView from "@/lib/locations/views/places.json";

export type PlaceKind = "county" | "town" | "neighbourhood";

export interface Town {
  slug: string;
  name: string;
  county: string;
  areas?: readonly string[];
  canonical_key?: string;
  kind?: PlaceKind;
  town_key?: string | null;
  town_id?: string | null;
  location_id?: string;
}

export interface MarketplacePlace {
  slug: string;
  name: string;
  areas: readonly string[];
  county?: string;
  canonical_key: string;
  kind: PlaceKind;
  town_key: string | null;
  town_id: string | null;
  location_id: string;
}

// Generated from catalogue.json. The legacy slugs, ordering, and area labels
// are preserved; canonical identity is additive for matching and writes.
export const towns = placeView.towns as unknown as readonly Town[];
export const counties = placeView.counties as unknown as MarketplacePlace[];
export const standalone = placeView.standalone as unknown as MarketplacePlace[];
export const places = placeView.places as unknown as MarketplacePlace[];

export function findPlace(slug?: string) {
  return places.find((place) => place.slug === slug);
}

export const townNames = towns.map(({ name }) => name).sort((a, b) => a.localeCompare(b, "en-KE"));
