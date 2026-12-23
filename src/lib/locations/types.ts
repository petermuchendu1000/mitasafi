export type LocationKind = "county" | "town" | "area";

export interface CatalogueCounty {
  id: string;
  name: string;
  slug: string;
  aliases: string[];
}

export interface CatalogueArea {
  id: string;
  name: string;
  slug: string;
  aliases: string[];
  providerSlugs: string[];
}

export interface CatalogueTown {
  id: string;
  name: string;
  slug: string;
  county: string;
  countyId: string;
  aliases: string[];
  providerSlugs: string[];
  areas: CatalogueArea[];
  fmhAreaIds: string[];
  staticAreaIds: string[];
}

export interface LegacyStandalonePlace {
  areaId: string;
  slug: string;
  name: string;
  areaName: string;
}

export interface LegacyListingEntry {
  canonicalId: string;
  legacyId: string;
  name: string;
}

export interface LegacyListingGroup {
  key: string;
  label: string;
  areas: LegacyListingEntry[];
}

export interface LegacyProviderRow {
  slug: string;
  canonicalId: string;
  name: string;
  cluster: string | null;
  city: string | null;
  county: string | null;
  isActive: boolean;
  displayOrder: number | null;
}

export interface LocationCatalogue {
  version: number;
  description: string;
  counties: CatalogueCounty[];
  towns: CatalogueTown[];
  legacy: {
    countyPlaceIds: string[];
    standalonePlaces: LegacyStandalonePlace[];
    marketplaceAreaIds: string[];
    nairobiAreaIds: string[];
    areaGroups: Record<string, string[]>;
    listingGroups: LegacyListingGroup[];
    providerRows: LegacyProviderRow[];
  };
}

export interface CountyLocation {
  id: string;
  kind: "county";
  name: string;
  slug: string;
  aliases: readonly string[];
}

export interface TownLocation {
  id: string;
  kind: "town";
  name: string;
  slug: string;
  county: string;
  countyId: string;
  aliases: readonly string[];
  providerSlugs: readonly string[];
}

export interface AreaLocation {
  id: string;
  kind: "area";
  name: string;
  slug: string;
  townId: string;
  townSlug: string;
  county: string;
  countyId: string;
  aliases: readonly string[];
  providerSlugs: readonly string[];
}

export type CanonicalLocation = CountyLocation | TownLocation | AreaLocation;

export type LocationResolution<T extends CanonicalLocation = CanonicalLocation> =
  | { status: "resolved"; location: T }
  | { status: "ambiguous"; candidates: readonly T[] }
  | { status: "not_found" };
