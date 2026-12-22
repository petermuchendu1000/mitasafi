import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  createLocationResolver,
  normalizeLocationValue,
} from "../../src/lib/locations/resolver.ts";
import {
  exactNamesPattern,
  legacyLocationMatchFilter,
  locationMatchFilter,
} from "../../src/lib/locations/postgrest.ts";
import {
  parseLocationAreaValues,
  resolveLocationCriteria,
} from "../../src/lib/locations/criteria.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const readJson = (relativePath) => JSON.parse(readFileSync(path.join(root, relativePath), "utf8"));
const catalogue = readJson("src/lib/locations/catalogue.json");
const resolver = createLocationResolver(catalogue.locations);
const columns = { locationId: "location_id", townId: "town_id", area: "area", city: "city" };
const providerColumns = { locationId: "location_id", townId: "town_id", area: "area_name", city: "area_name" };

function providerFilter(criteria) {
  const { locationValue, locationMatch, areaMatches } = resolveLocationCriteria(resolver, criteria);
  const selected = areaMatches.length ? areaMatches : [{ value: locationValue, match: locationMatch }];
  return selected.map(({ value, match }) => {
    if (match) return legacyLocationMatchFilter(match, providerColumns);
    const pattern = exactNamesPattern([value]);
    return pattern ? `area_name.imatch.${pattern}` : null;
  }).filter(Boolean).join(",");
}

function byKey(key) {
  const location = resolver.byKey.get(key);
  assert.ok(location, `Missing canonical location: ${key}`);
  return location;
}

function legacy(area, city = "Nairobi") {
  return { location_id: null, town_id: null, area, city };
}

test("acceptance names, aliases, slugs, and casing resolve to stable IDs", () => {
  const cases = [
    ["Buruburu", "neighbourhood/nairobi/buruburu", "06f17c4f-81b6-4eea-8641-b4dbbb76544b"],
    ["buruburu", "neighbourhood/nairobi/buruburu", "06f17c4f-81b6-4eea-8641-b4dbbb76544b"],
    ["Tena", "neighbourhood/nairobi/tena-estate", "b1f8fdc0-9038-468a-b9da-c699a7a55821"],
    ["Tena Estate", "neighbourhood/nairobi/tena-estate", "b1f8fdc0-9038-468a-b9da-c699a7a55821"],
    ["Upper Hill", "neighbourhood/nairobi/upper-hill", "99e5c726-dde3-41a9-991b-b75eefb6169d"],
    ["Upperhill", "neighbourhood/nairobi/upper-hill", "99e5c726-dde3-41a9-991b-b75eefb6169d"],
  ];
  for (const [input, key, id] of cases) {
    assert.equal(resolver.resolve(input, { townKey: "town/nairobi" })?.canonical_key, key);
    assert.equal(resolver.resolve(input, { townKey: "town/nairobi" })?.id, id);
  }
  assert.equal(
    resolver.resolve("spring-valley", { townKey: "town/nairobi" })?.id,
    "1ccbc736-1081-4aac-a586-226c23f0a5a7",
  );
  assert.equal(normalizeLocationValue(" Lang’ata "), normalizeLocationValue("langata"));
  assert.equal(normalizeLocationValue("Café"), normalizeLocationValue("CAFE"));
});

test("ambiguous names require context and are never guessed", () => {
  assert.equal(resolver.candidates("Lavington").length, 2);
  assert.equal(resolver.resolve("Lavington"), undefined);
  assert.equal(
    resolver.resolve("Lavington", { city: "Nairobi" })?.canonical_key,
    "neighbourhood/nairobi/lavington",
  );
  assert.equal(
    resolver.resolve("Lavington", { townKey: "town/kitale" })?.canonical_key,
    "neighbourhood/kitale/lavington",
  );
  assert.equal(resolver.resolve("Lavington", { city: "Nowhere" }), undefined);
});

test("unique legacy values and explicit IDs survive incorrect legacy city values", () => {
  assert.equal(
    resolver.resolve("Juja", { city: "Nairobi" })?.id,
    "38005bb6-def3-464f-bc88-7277a890cb1d",
  );
  assert.equal(
    resolver.resolve("ruiru", { city: "Nairobi" })?.id,
    "71ceba2f-daaa-482c-bd34-4cb18cfcae06",
  );
  const upperHill = byKey("neighbourhood/nairobi/upper-hill");
  assert.equal(
    resolver.resolve(upperHill.id.toUpperCase(), { city: "Mombasa" })?.id,
    upperHill.id,
  );
  assert.equal(
    resolver.resolve(upperHill.canonical_key, { townKey: "town/kitale" })?.id,
    upperHill.id,
  );
});

test("specific estate matching includes its broad parent but excludes siblings", () => {
  const juja = byKey("town/juja");
  const jujaTown = byKey("neighbourhood/juja/juja-town");
  const sibling = catalogue.locations.find(
    (location) => location.town_key === "town/juja" &&
      location.kind === "neighbourhood" && location.id !== jujaTown.id,
  );
  assert.ok(sibling);
  const match = resolver.matchFor(jujaTown);
  assert.deepEqual(match.locationIds, [jujaTown.id, juja.id]);
  assert.deepEqual(match.townIds, []);

  assert.equal(resolver.recordMatches(match, legacy("Juja")), true);
  assert.equal(resolver.recordMatches(match, legacy("juja town")), true);
  assert.equal(resolver.recordMatches(match, legacy(sibling.name)), false);
  assert.equal(resolver.recordMatches(match, {
    location_id: jujaTown.id,
    town_id: juja.id,
    area: sibling.name,
    city: "Nairobi",
  }), true);
  assert.equal(resolver.recordMatches(match, {
    location_id: null,
    town_id: juja.id,
    area: null,
    city: "Nairobi",
  }), true);
  assert.equal(resolver.recordMatches(match, {
    location_id: juja.id,
    town_id: juja.id,
    area: "Juja",
    city: "Nairobi",
  }), true);

  // A conflicting specific ID wins over both the parent ID and display text.
  const conflicting = {
    location_id: sibling.id,
    town_id: juja.id,
    area: "Juja Town",
    city: "Juja",
  };
  assert.equal(resolver.recordMatches(match, conflicting), false);
  assert.equal(resolver.recordMatches(resolver.matchFor(juja), conflicting), true);
});

test("current legacy listing and provider spellings remain reachable", () => {
  const examples = [
    ["neighbourhood/juja/juja-town", "Juja"],
    ["neighbourhood/ruiru/ruiru-town-centre", "ruiru"],
    ["neighbourhood/nairobi/tena-estate", "Tena"],
    ["neighbourhood/nairobi/upper-hill", "Upperhill"],
    ["neighbourhood/nairobi/buruburu", "buruburu"],
  ];
  for (const [key, storedValue] of examples) {
    const match = resolver.matchFor(byKey(key));
    assert.equal(resolver.recordMatches(match, legacy(storedValue)), true, `${key} must match ${storedValue}`);
  }

  const ruiruTownCentre = resolver.matchFor(byKey("neighbourhood/ruiru/ruiru-town-centre"));
  const sibling = catalogue.locations.find(
    (location) => location.town_key === "town/ruiru" &&
      location.kind === "neighbourhood" && location.name !== "Ruiru Town Centre",
  );
  assert.ok(sibling);
  assert.equal(resolver.recordMatches(ruiruTownCentre, legacy(sibling.name)), false);
});

test("canonical PostgREST filters contain IDs, precedence guards, and null-only text fallback", () => {
  const lower = resolver.match("buruburu", { townKey: "town/nairobi" });
  const upper = resolver.match("Buruburu", { townKey: "town/nairobi" });
  assert.ok(lower && upper);
  const lowerFilter = locationMatchFilter(lower, columns);
  assert.equal(lowerFilter, locationMatchFilter(upper, columns));

  const buruburu = byKey("neighbourhood/nairobi/buruburu");
  const nairobi = byKey("town/nairobi");
  const ids = `${buruburu.id},${nairobi.id}`;
  assert.ok(lowerFilter.includes(`location_id.in.(${ids})`));
  assert.ok(lowerFilter.includes(`and(location_id.is.null,town_id.in.(${ids}))`));
  assert.ok(lowerFilter.includes("and(location_id.is.null,town_id.is.null,area.imatch."));
  assert.equal(lowerFilter.includes("city.imatch"), false);

  const tena = resolver.match("Tena", { townKey: "town/nairobi" });
  const tenaEstate = resolver.match("Tena Estate", { townKey: "town/nairobi" });
  assert.ok(tena && tenaEstate);
  assert.equal(locationMatchFilter(tena, columns), locationMatchFilter(tenaEstate, columns));

  const embedded = locationMatchFilter(lower, {
    locationId: "provider_service_areas.location_id",
    townId: "provider_service_areas.town_id",
    area: "provider_service_areas.area_name",
  });
  assert.ok(embedded.includes("provider_service_areas.location_id.in."));
  assert.ok(embedded.includes("provider_service_areas.location_id.is.null"));
});

test("pre-migration filters use canonical text without referencing missing ID columns", () => {
  const buruburu = resolver.matchFor(byKey("neighbourhood/nairobi/buruburu"));
  const filter = legacyLocationMatchFilter(buruburu, columns);
  assert.equal(filter.includes("location_id"), false);
  assert.equal(filter.includes("town_id"), false);
  assert.ok(filter.includes("area.imatch."));
  assert.ok(filter.includes("Buruburu"));
  assert.ok(filter.includes("Nairobi"));
  assert.equal(filter.includes("city.imatch"), false);

  const jujaTown = resolver.matchFor(byKey("neighbourhood/juja/juja-town"));
  const jujaFilter = legacyLocationMatchFilter(jujaTown, columns);
  assert.ok(jujaFilter.includes("Juja Town"));
  assert.ok(jujaFilter.includes("Juja"));
  const sibling = catalogue.locations.find(
    (location) => location.town_key === "town/juja" &&
      location.kind === "neighbourhood" && location.name !== "Juja Town",
  );
  assert.ok(sibling);
  assert.equal(jujaFilter.includes(sibling.name), false);
});

test("broad town filters include Find My Home names and legacy city fallback", () => {
  const juja = byKey("town/juja");
  const filter = locationMatchFilter(resolver.matchFor(juja), columns);
  assert.ok(filter.includes(`location_id.in.(${juja.id})`));
  assert.ok(filter.includes(`town_id.in.(${juja.id})`));
  assert.ok(filter.includes("Juja Town"));
  assert.ok(filter.includes("city.imatch"));
  assert.ok(filter.includes("and(location_id.is.null,town_id.is.null,area.imatch."));
  assert.ok(filter.includes("and(location_id.is.null,town_id.is.null,city.imatch."));
});

test("broad filters retain every display name within a bounded request size", () => {
  const canonicalIds = new Set(catalogue.locations.map((location) => location.id));
  for (const key of ["town/nairobi", "county/nairobi"]) {
    const location = byKey(key);
    const match = resolver.matchFor(location);
    const townIds = new Set(match.townIds);
    const scoped = catalogue.locations.filter(
      (item) => item.town_id && townIds.has(item.town_id),
    );
    for (const item of scoped) {
      assert.ok(match.areaNames.includes(item.name), `${key} lost ${item.name}`);
    }
    assert.equal(match.areaNames.some((value) => canonicalIds.has(value)), false);
    assert.equal(match.cityNames.some((value) => canonicalIds.has(value)), false);
    const filter = locationMatchFilter(match, columns);
    const encodedLength = encodeURIComponent(`or(${filter})`).length;
    assert.ok(encodedLength <= 7000, `${key} filter is ${encodedLength} encoded characters`);
  }
});

test("regular expression escaping cannot change exact-name filter meaning", () => {
  const pattern = exactNamesPattern(["Green Estate (South C)", "A+B", "A+B"]);
  assert.ok(pattern);
  // PostgREST quoted values use JSON-compatible backslash escaping. Decode
  // the transport layer before checking the regular expression itself.
  const decoded = JSON.parse(pattern);
  assert.ok(decoded.includes("Green Estate \\(South C\\)"));
  assert.ok(decoded.includes("A\\+B"));
  assert.equal(decoded.match(/A\\\+B/g)?.length, 1);
  assert.equal(exactNamesPattern([]), null);
});

test("generated views preserve legacy ordering and expose canonical display names", () => {
  const places = readJson("src/lib/locations/views/places.json");
  const constants = readJson("src/lib/locations/views/constants.json");
  const marketplace = readJson("src/lib/locations/views/marketplace.json");
  const findMyHome = readJson("src/lib/locations/views/find-my-home.json");
  const wizard = readJson("src/lib/locations/views/listing-wizard.json");

  assert.equal(places.towns.length, 42);
  assert.equal(places.counties.length, 4);
  assert.equal(places.standalone.length, 10);
  assert.equal(places.places.length, 56);
  assert.deepEqual(constants.nairobiAreas, [
    "Westlands", "Kilimani", "Lavington", "Kileleshwa", "South B", "South C",
    "Langata", "Karen", "Ruaka", "Ruiru", "Parklands", "Upper Hill",
  ]);
  assert.deepEqual(constants.areaGroups, {
    "Central & West": ["Westlands", "Parklands", "Kilimani", "Lavington", "Kileleshwa"],
    South: ["South B", "South C", "Langata", "Karen"],
    "North & East": ["Ruaka", "Ruiru", "Upper Hill"],
  });
  assert.equal(
    places.places.find((place) => place.canonical_key === "neighbourhood/nairobi/upper-hill")?.name,
    "Upper Hill",
  );
  assert.equal(
    Object.values(findMyHome.neighbourhoodsByTown).flat().length,
    1368,
  );
  assert.equal(findMyHome.neighbourhoodsByTown.juja[0], "Juja Town");
  assert.equal(findMyHome.neighbourhoodsByTown.ruiru[0], "Ruiru Town Centre");
  assert.ok(findMyHome.neighbourhoodsByTown.nairobi.includes("Tena Estate"));
  assert.ok(findMyHome.neighbourhoodsByTown.nairobi.includes("Upper Hill"));
  assert.equal(findMyHome.neighbourhoodsByTown.nairobi.includes("Tena"), false);
  assert.equal(wizard.groups.flatMap((group) => group.areas).length, 39);

  const expectedMarketplace = catalogue.locations.filter(
    (location) => location.marketplace_enabled && location.kind !== "county",
  );
  assert.equal(marketplace.locations.length, expectedMarketplace.length);
  const compactResolver = createLocationResolver(marketplace.locations);
  assert.equal(compactResolver.resolve("Tena")?.name, "Tena Estate");
  assert.equal(compactResolver.resolve("buruburu")?.name, "Buruburu");
  assert.equal(compactResolver.resolve("Upperhill")?.name, "Upper Hill");
});

test("shared criteria retain place context and combine selected areas as alternatives", () => {
  const resolved = resolveLocationCriteria(resolver, {
    locationKey: "town/nairobi",
    area: ["buruburu", "Tena"],
  });
  assert.equal(resolved.locationMatch?.location.canonical_key, "town/nairobi");
  assert.deepEqual(resolved.areaMatches.map(({ match }) => match?.location.canonical_key), [
    "neighbourhood/nairobi/buruburu",
    "neighbourhood/nairobi/tena-estate",
  ]);

  const filter = providerFilter({
    locationKey: "town/nairobi",
    area: ["buruburu", "Tena"],
  });
  assert.ok(filter.includes("Buruburu"));
  assert.ok(filter.includes("Tena Estate"));
  assert.ok(filter.includes("Nairobi"));
  assert.equal(filter.includes("location_id"), false);
  assert.equal(filter.includes("town_id"), false);
  assert.equal(filter.includes("and("), false);
});

test("provider alias and casing variants produce the same exact filter", () => {
  for (const [left, right] of [
    ["Buruburu", "buruburu"],
    ["Tena", "Tena Estate"],
    ["Upper Hill", "Upperhill"],
  ]) {
    const leftFilter = providerFilter({ locationKey: "town/nairobi", area: left });
    const rightFilter = providerFilter({ locationKey: "town/nairobi", area: right });
    assert.equal(leftFilter, rightFilter, `${left} and ${right} must resolve identically`);
    assert.ok(leftFilter.startsWith("area_name.imatch."));
  }
});

test("provider estate filters include parent coverage and exclude sibling estates", () => {
  const jujaFilter = providerFilter({ locationKey: "town/juja", area: "Juja Town" });
  assert.ok(jujaFilter.includes("Juja Town"));
  assert.ok(jujaFilter.includes("Juja"));
  assert.equal(jujaFilter.includes("Gachororo"), false);

  const ruiruFilter = providerFilter({
    locationKey: "town/ruiru",
    area: "Ruiru Town Centre",
  });
  const sibling = catalogue.locations.find(
    (location) => location.town_key === "town/ruiru" &&
      location.kind === "neighbourhood" && location.name !== "Ruiru Town Centre",
  );
  assert.ok(sibling);
  assert.ok(ruiruFilter.includes("Ruiru Town Centre"));
  assert.ok(ruiruFilter.includes("Ruiru"));
  assert.equal(ruiruFilter.includes(sibling.name), false);

  // The broad place is context for a selected area, not a second filter that
  // would reintroduce every sibling in the town.
  assert.ok(providerFilter({ locationKey: "town/ruiru" }).includes(sibling.name));
});

test("ambiguous provider names stay unresolved without context", () => {
  const unresolved = resolveLocationCriteria(resolver, { area: "Lavington" });
  assert.equal(unresolved.areaMatches[0].match, undefined);
  const fallback = providerFilter({ area: "Lavington" });
  assert.ok(fallback.includes("^(Lavington)$"));
  assert.equal(fallback.includes("Nairobi"), false);
  assert.equal(fallback.includes("Kitale"), false);

  const nairobi = providerFilter({ locationKey: "town/nairobi", area: "Lavington" });
  const kitale = providerFilter({ locationKey: "town/kitale", area: "Lavington" });
  assert.ok(nairobi.includes("Nairobi"));
  assert.equal(nairobi.includes("Kitale"), false);
  assert.ok(kitale.includes("Kitale"));
  assert.equal(kitale.includes("Nairobi"), false);
  assert.notEqual(nairobi, kitale);
});

test("unknown provider text remains exact, case-insensitive, and escaped", () => {
  const filter = providerFilter({ area: "A+B (North)" });
  const prefix = "area_name.imatch.";
  assert.ok(filter.startsWith(prefix));
  const pattern = JSON.parse(filter.slice(prefix.length));
  assert.equal(pattern, "^(A\\+B \\(North\\))$");
  assert.equal(filter.includes("***="), false);
  assert.equal(providerFilter({ area: "   " }), "");
});

test("broad provider filters retain catalogue coverage within the request budget", () => {
  for (const key of ["town/nairobi", "county/nairobi"]) {
    const filter = providerFilter({ locationKey: key });
    assert.ok(filter.includes("Buruburu"));
    assert.ok(filter.includes("area_name.imatch."));
    assert.equal(filter.includes("location_id"), false);
    assert.equal(filter.includes("town_id"), false);
    assert.ok(encodeURIComponent(`or(${filter})`).length <= 7000);
  }
});

test("marketplace area parsing is shared, trimmed, deduplicated, and bounded per value", () => {
  assert.deepEqual(
    parseLocationAreaValues(" Buruburu, Tena,,Buruburu, "),
    ["Buruburu", "Tena"],
  );
  assert.deepEqual(parseLocationAreaValues(null), []);
  assert.equal(parseLocationAreaValues("x".repeat(120))[0].length, 100);
});
