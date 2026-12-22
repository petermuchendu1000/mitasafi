import catalogue from "./catalogue.json";
import type {
  AreaLocation,
  CanonicalLocation,
  CountyLocation,
  LocationCatalogue,
  LocationResolution,
  TownLocation,
} from "./types";

const data: LocationCatalogue = catalogue;

export function normalizeLocationName(value: string): string {
  if (typeof value !== "string") return "";
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

const locationsById = new Map<string, CanonicalLocation>();
const countiesById = new Map<string, CountyLocation>();
const townsById = new Map<string, TownLocation>();
const townsBySlug = new Map<string, TownLocation>();
const areasByTown = new Map<string, AreaLocation[]>();
const allLocations: CanonicalLocation[] = [];
const townLocations: TownLocation[] = [];
const countyLocations: CountyLocation[] = [];

for (const county of data.counties) {
  const location: CountyLocation = {
    id: county.id,
    kind: "county",
    name: county.name,
    slug: county.slug,
    aliases: [...county.aliases],
  };
  countiesById.set(location.id, location);
  locationsById.set(location.id, location);
  countyLocations.push(location);
  allLocations.push(location);
}

for (const town of data.towns) {
  const townLocation: TownLocation = {
    id: town.id,
    kind: "town",
    name: town.name,
    slug: town.slug,
    county: town.county,
    countyId: town.countyId,
    aliases: [...town.aliases],
    providerSlugs: [...town.providerSlugs],
  };
  townsById.set(townLocation.id, townLocation);
  townsBySlug.set(townLocation.slug, townLocation);
  locationsById.set(townLocation.id, townLocation);
  townLocations.push(townLocation);
  allLocations.push(townLocation);

  const areaLocations = town.areas.map((area): AreaLocation => ({
    id: area.id,
    kind: "area",
    name: area.name,
    slug: area.slug,
    townId: town.id,
    townSlug: town.slug,
    county: town.county,
    countyId: town.countyId,
    aliases: [...area.aliases],
    providerSlugs: [...area.providerSlugs],
  }));
  areasByTown.set(town.slug, areaLocations);
  for (const area of areaLocations) {
    locationsById.set(area.id, area);
    allLocations.push(area);
  }
}

function locationNames(location: CanonicalLocation): readonly string[] {
  const names = [location.name, location.slug, ...location.aliases];
  return location.kind === "county"
    ? names
    : [...names, ...location.providerSlugs];
}

function buildIndex<T extends CanonicalLocation>(
  locations: readonly T[],
  namesFor: (location: T) => readonly string[] = locationNames,
): Map<string, T[]> {
  const index = new Map<string, T[]>();
  for (const location of locations) {
    for (const name of namesFor(location)) {
      const key = normalizeLocationName(name);
      if (!key) continue;
      const matches = index.get(key) ?? [];
      if (!matches.some((match) => match.id === location.id)) matches.push(location);
      index.set(key, matches);
    }
  }
  return index;
}

function compareIds(a: CanonicalLocation, b: CanonicalLocation): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function resolveIndex<T extends CanonicalLocation>(
  index: ReadonlyMap<string, readonly T[]>,
  value: string,
): LocationResolution<T> {
  const key = normalizeLocationName(value);
  if (!key) return { status: "not_found" };
  const matches = index.get(key) ?? [];
  if (matches.length === 1) return { status: "resolved", location: matches[0] };
  if (matches.length > 1) {
    return { status: "ambiguous", candidates: [...matches].sort(compareIds) };
  }
  return { status: "not_found" };
}

const globalIndex = buildIndex(allLocations);
const townIndex = buildIndex(townLocations);
const countyIndex = buildIndex(countyLocations);
const areaIndexes = new Map(
  [...areasByTown].map(([townSlug, areas]) => [townSlug, buildIndex(areas)] as const),
);
const providerLocations = allLocations.filter(
  (location): location is TownLocation | AreaLocation => location.kind !== "county",
);
const providerSlugIndex = buildIndex(providerLocations, (location) => location.providerSlugs);

/** Resolve across every kind. Ambiguous names are returned, never guessed. */
export function resolveLocation(value: string): LocationResolution {
  return resolveIndex(globalIndex, value);
}

export function resolveTown(value: string): LocationResolution<TownLocation> {
  return resolveIndex(townIndex, value);
}

export function resolveCounty(value: string): LocationResolution<CountyLocation> {
  return resolveIndex(countyIndex, value);
}

/** Resolve an area only within the supplied canonical town slug. */
export function resolveArea(townSlug: string, value: string): LocationResolution<AreaLocation> {
  const index = areaIndexes.get(townSlug);
  return index ? resolveIndex(index, value) : { status: "not_found" };
}

/** Resolve a legacy dashboard slug without copying database UUIDs into source. */
export function resolveProviderSlug(
  value: string,
): LocationResolution<TownLocation | AreaLocation> {
  return resolveIndex(providerSlugIndex, value);
}

export function getLocationById(id: string): CanonicalLocation | undefined {
  return locationsById.get(id);
}

export function getTownBySlug(slug: string): TownLocation | undefined {
  return townsBySlug.get(slug);
}

/** A town is its own parent for fallback matching; counties have no parent town. */
export function getParentTown(location: CanonicalLocation | string): TownLocation | undefined {
  const resolved = typeof location === "string" ? locationsById.get(location) : location;
  if (!resolved || resolved.kind === "county") return undefined;
  return resolved.kind === "town" ? resolved : townsById.get(resolved.townId);
}

export function getCountyForLocation(
  location: CanonicalLocation | string,
): CountyLocation | undefined {
  const resolved = typeof location === "string" ? locationsById.get(location) : location;
  if (!resolved) return undefined;
  if (resolved.kind === "county") return resolved;
  const town = getParentTown(resolved);
  return town ? countiesById.get(town.countyId) : undefined;
}

export function listAreasInTown(townSlug: string): readonly AreaLocation[] {
  return areasByTown.get(townSlug) ?? [];
}
