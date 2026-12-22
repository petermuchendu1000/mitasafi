export type LocationKind = "county" | "town" | "neighbourhood";

export interface CanonicalLocation {
  id: string;
  canonical_key: string;
  name: string;
  slug: string;
  kind: LocationKind;
  town_key: string | null;
  town_id: string | null;
  city: string | null;
  county: string;
  aliases: string[];
  provider_enabled: boolean;
  marketplace_enabled: boolean;
  wizard_id?: string | null;
}

export interface LocationContext {
  townKey?: string | null;
  townId?: string | null;
  city?: string | null;
  county?: string | null;
  kind?: LocationKind | null;
}

export interface LocationMatch {
  location: CanonicalLocation;
  /** Exact neighbourhood IDs plus broad town IDs that should remain visible. */
  locationIds: string[];
  /** Parent town IDs used by town and county searches. */
  townIds: string[];
  /** Legacy area values used only when both canonical ID columns are null. */
  areaNames: string[];
  /** Legacy city values used only by broad town and county searches. */
  cityNames: string[];
}

export interface LocationRecord {
  location_id?: string | null;
  town_id?: string | null;
  area?: string | null;
  area_name?: string | null;
  city?: string | null;
}

export interface LocationResolver {
  locations: readonly CanonicalLocation[];
  byId: ReadonlyMap<string, CanonicalLocation>;
  byKey: ReadonlyMap<string, CanonicalLocation>;
  candidates(value: string | null | undefined, context?: LocationContext): CanonicalLocation[];
  resolve(value: string | null | undefined, context?: LocationContext): CanonicalLocation | undefined;
  match(value: string | null | undefined, context?: LocationContext): LocationMatch | undefined;
  matchFor(location: CanonicalLocation): LocationMatch;
  contextFor(match: LocationMatch): LocationContext;
  recordMatches(match: LocationMatch, record: LocationRecord): boolean;
}

export function normalizeLocationValue(value: string): string {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function unique(values: Iterable<string | null | undefined>) {
  return Array.from(new Set(Array.from(values).filter((value): value is string => Boolean(value?.trim()))));
}

// Canonical UUIDs become dedicated ID conditions, not repeated text regexes.
function legacyValues(locations: readonly CanonicalLocation[]) {
  return unique(locations.flatMap((location) => [
    location.name,
    location.slug,
    location.wizard_id,
    ...location.aliases,
  ])).sort((a, b) => a.localeCompare(b, "en-KE"));
}

function broadLegacyValues(locations: readonly CanonicalLocation[]) {
  return unique(locations.flatMap((location) => [
    location.name,
    ...location.aliases,
    // Canonical UUIDs belong in the dedicated ID columns. They are new, so
    // historical free-text rows cannot contain them and need not inflate URLs.
    ...(location.marketplace_enabled || location.wizard_id
      ? [location.slug, location.wizard_id]
      : []),
  ])).sort((a, b) => a.localeCompare(b, "en-KE"));
}

export function createLocationResolver(input: readonly CanonicalLocation[]): LocationResolver {
  const locations = input;
  const byId = new Map(locations.map((location) => [location.id.toLowerCase(), location]));
  const byKey = new Map(locations.map((location) => [location.canonical_key.toLowerCase(), location]));
  const valueIndex = new Map<string, Set<CanonicalLocation>>();

  for (const location of locations) {
    const values = [
      location.id,
      location.canonical_key,
      location.name,
      location.slug,
      location.wizard_id,
      ...location.aliases,
    ];
    for (const value of values.filter((item): item is string => Boolean(item))) {
      const key = normalizeLocationValue(value);
      if (!key) continue;
      const matches = valueIndex.get(key) ?? new Set<CanonicalLocation>();
      matches.add(location);
      valueIndex.set(key, matches);
    }
  }

  function inContext(location: CanonicalLocation, context: LocationContext) {
    if (context.kind && location.kind !== context.kind) return false;
    if (context.townKey && location.town_key !== context.townKey && location.canonical_key !== context.townKey) return false;
    if (context.townId && location.town_id !== context.townId && location.id !== context.townId) return false;
    if (context.city) {
      const city = normalizeLocationValue(context.city);
      if (normalizeLocationValue(location.city ?? "") !== city && normalizeLocationValue(location.county) !== city) return false;
    }
    if (context.county && normalizeLocationValue(location.county) !== normalizeLocationValue(context.county)) return false;
    return true;
  }

  function hasContext(context: LocationContext) {
    return Boolean(context.kind || context.townKey || context.townId || context.city || context.county);
  }

  function candidates(value: string | null | undefined, context: LocationContext = {}) {
    const raw = value?.trim() ?? "";
    if (!raw) return [];
    const direct = byId.get(raw.toLowerCase()) ?? byKey.get(raw.toLowerCase());
    // Explicit canonical identity is authoritative, even when a legacy city
    // column on the same row is stale or incorrect.
    if (direct) return [direct];

    const normalized = normalizeLocationValue(raw);
    if (!normalized) return [];
    const global = Array.from(valueIndex.get(normalized) ?? []);
    const scoped = global.filter((location) => inContext(location, context));
    if (scoped.length) return scoped;
    // Some historical rows have an incorrect city. A globally unique natural
    // key is still safe to resolve, while an ambiguous one is never guessed.
    if (hasContext(context) && global.length === 1) return global;
    return hasContext(context) ? [] : global;
  }

  function resolve(value: string | null | undefined, context: LocationContext = {}) {
    const matches = candidates(value, context);
    return matches.length === 1 ? matches[0] : undefined;
  }

  function matchFor(location: CanonicalLocation): LocationMatch {
    if (location.kind === "neighbourhood") {
      const parent = location.town_id ? byId.get(location.town_id.toLowerCase()) : undefined;
      const ownAndParent = parent ? [location, parent] : [location];
      return {
        location,
        locationIds: unique(ownAndParent.map((item) => item.id)),
        townIds: [],
        areaNames: legacyValues(ownAndParent),
        cityNames: [],
      };
    }

    const towns = location.kind === "town"
      ? [location]
      : locations.filter((item) => item.kind === "town" && item.county === location.county);
    const townIds = new Set(towns.map((town) => town.id));
    const scoped = locations.filter((item) => item.town_id && townIds.has(item.town_id));
    return {
      location,
      locationIds: towns.map((town) => town.id),
      townIds: towns.map((town) => town.id),
      // Broad searches must also find historical rows that stored only a
      // Find My Home display name, not just marketplace-enabled areas.
      areaNames: broadLegacyValues(scoped),
      cityNames: legacyValues([...towns, ...(location.kind === "county" ? [location] : [])]),
    };
  }

  function match(value: string | null | undefined, context: LocationContext = {}) {
    const location = resolve(value, context);
    return location ? matchFor(location) : undefined;
  }

  function contextFor(match: LocationMatch): LocationContext {
    return match.location.kind === "county"
      ? { county: match.location.county }
      : { townKey: match.location.town_key ?? match.location.canonical_key };
  }

  function recordMatches(match: LocationMatch, record: LocationRecord) {
    const locationId = record.location_id?.toLowerCase();
    const townId = record.town_id?.toLowerCase();
    const locationIds = match.locationIds.map((id) => id.toLowerCase());
    const townIds = match.townIds.map((id) => id.toLowerCase());
    const matchesId = (id: string) => locationIds.includes(id) || townIds.includes(id);

    if (match.location.kind === "neighbourhood" && locationId) {
      // A specific row ID takes precedence over its broad parent. Otherwise
      // every estate in Nairobi would match every other Nairobi estate.
      return matchesId(locationId);
    }
    if (locationId && matchesId(locationId)) return true;
    if (townId && matchesId(townId)) return true;
    // Display text is only a fallback for historical rows that have not been
    // backfilled. It must not override a conflicting canonical ID.
    if (locationId || townId) return false;

    const area = normalizeLocationValue(record.area ?? record.area_name ?? "");
    if (area && match.areaNames.some((value) => normalizeLocationValue(value) === area)) return true;
    const city = normalizeLocationValue(record.city ?? "");
    return Boolean(city && match.cityNames.some((value) => normalizeLocationValue(value) === city));
  }

  return { locations, byId, byKey, candidates, resolve, match, matchFor, contextFor, recordMatches };
}
