import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const cataloguePath = path.resolve(here, "../../src/lib/locations/catalogue.json");
const catalogue = JSON.parse(readFileSync(cataloguePath, "utf8"));
const failures = [];

function check(condition, message) {
  if (!condition) failures.push(message);
}

function normalize(value) {
  return String(value)
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function uuidBytes(value) {
  return Buffer.from(value.replaceAll("-", ""), "hex");
}

function formatUuid(bytes) {
  const hex = Buffer.from(bytes).toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join("-");
}

function uuidV5(namespace, name) {
  const hash = createHash("sha1")
    .update(uuidBytes(namespace))
    .update(Buffer.from(name, "utf8"))
    .digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return formatUuid(bytes);
}

const URL_NAMESPACE = "6ba7b811-9dad-11d1-80b4-00c04fd430c8";
const locations = catalogue.locations;
const byKey = new Map(locations.map((location) => [location.canonical_key, location]));
const byId = new Map(locations.map((location) => [location.id, location]));
const legacyIds = new Set(catalogue.legacy_dashboard_ids);

check(catalogue.version === 1, "Unsupported catalogue version");
check(catalogue.id_namespace_url === "https://mitasafi.com/locations/", "Unexpected ID namespace");
check(locations.length === 1450, `Expected 1450 locations, received ${locations.length}`);
check(byKey.size === locations.length, "canonical_key values are not unique");
check(byId.size === locations.length, "Location IDs are not unique");
check(new Set(locations.map((location) => location.slug)).size === locations.length, "Location slugs are not unique");
check(legacyIds.size === 94, `Expected 94 legacy dashboard IDs, received ${legacyIds.size}`);
check(catalogue.town_keys.length === 42, `Expected 42 towns, received ${catalogue.town_keys.length}`);

for (const location of locations) {
  const label = location.canonical_key;
  check(Boolean(location.id && location.name && location.slug), `${label}: missing ID, name, or slug`);
  check(["county", "town", "neighbourhood"].includes(location.kind), `${label}: invalid kind`);
  check(label.startsWith(`${location.kind}/`), `${label}: kind and canonical key disagree`);
  check(Array.isArray(location.aliases), `${label}: aliases must be an array`);
  check(new Set(location.aliases).size === location.aliases.length, `${label}: duplicate aliases`);
  check(typeof location.provider_enabled === "boolean", `${label}: invalid provider_enabled`);
  check(typeof location.marketplace_enabled === "boolean", `${label}: invalid marketplace_enabled`);

  if (!legacyIds.has(location.id)) {
    const expected = uuidV5(URL_NAMESPACE, `${catalogue.id_namespace_url}${label}`);
    check(location.id === expected, `${label}: deterministic UUID mismatch`);
  }

  if (location.kind === "county") {
    check(location.town_key === null && location.town_id === null, `${label}: county cannot have a parent town`);
    check(location.city === null, `${label}: county city must be null`);
  } else {
    const parent = byKey.get(location.town_key);
    check(Boolean(parent), `${label}: missing parent town`);
    check(parent?.kind === "town", `${label}: parent is not a town`);
    check(location.town_id === parent?.id, `${label}: parent ID mismatch`);
    if (location.kind === "town") {
      check(location.town_key === label, `${label}: town must be its own parent`);
      check(location.city === location.name, `${label}: town city mismatch`);
    } else {
      check(location.town_key !== label, `${label}: neighbourhood cannot be its own parent`);
      check(location.city === parent?.name, `${label}: neighbourhood city mismatch`);
      check(location.county === parent?.county, `${label}: neighbourhood county mismatch`);
    }
  }
}

for (const id of legacyIds) {
  check(byId.has(id), `Legacy dashboard ID is missing: ${id}`);
}

for (const townKey of catalogue.town_keys) {
  check(byKey.get(townKey)?.kind === "town", `${townKey}: town_keys entry is not a town`);
}
for (const countyKey of catalogue.local_county_keys) {
  check(byKey.get(countyKey)?.kind === "county", `${countyKey}: local county entry is not a county`);
}

check(catalogue.nairobi_area_keys.length === 12, "Expected 12 shared Nairobi area keys");
check(new Set(catalogue.nairobi_area_keys).size === 12, "Shared Nairobi area keys are not unique");
for (const key of catalogue.nairobi_area_keys) {
  check(byKey.has(key), `Shared Nairobi area is missing: ${key}`);
}
check(catalogue.area_groups.length === 3, "Expected three shared area groups");
const expectedNairobiAreas = [
  "Westlands", "Kilimani", "Lavington", "Kileleshwa", "South B", "South C",
  "Langata", "Karen", "Ruaka", "Ruiru", "Parklands", "Upper Hill",
];
check(
  JSON.stringify(catalogue.nairobi_area_keys.map((key) => byKey.get(key)?.name)) === JSON.stringify(expectedNairobiAreas),
  "Shared Nairobi area order or labels changed",
);
const expectedAreaGroups = {
  "Central & West": ["Westlands", "Parklands", "Kilimani", "Lavington", "Kileleshwa"],
  South: ["South B", "South C", "Langata", "Karen"],
  "North & East": ["Ruaka", "Ruiru", "Upper Hill"],
};
for (const group of catalogue.area_groups) {
  check(Array.isArray(group.area_keys), `${group.name}: area_keys must be an array`);
  for (const key of group.area_keys) check(byKey.has(key), `${group.name}: missing ${key}`);
  check(
    JSON.stringify(group.area_keys.map((key) => byKey.get(key)?.name)) === JSON.stringify(expectedAreaGroups[group.name]),
    `${group.name}: area order or labels changed`,
  );
}

function checkOrders(records, field, label) {
  const orders = records.map((record) => record[field]).sort((a, b) => a - b);
  orders.forEach((order, index) => check(order === index, `${label}: ${field} values are not contiguous`));
}

for (const townKey of catalogue.town_keys) {
  const local = locations.filter((location) => location.town_key === townKey);
  checkOrders(local.filter((location) => location.find_my_home_order !== null), "find_my_home_order", townKey);
  checkOrders(local.filter((location) => location.places_order !== null), "places_order", townKey);

  const aliases = new Map();
  for (const location of local) {
    for (const value of [location.name, location.slug, location.wizard_id, ...location.aliases].filter(Boolean)) {
      const key = normalize(value);
      if (aliases.has(key) && aliases.get(key) !== location.canonical_key) {
        failures.push(`${townKey}: alias ${value} is shared by ${aliases.get(key)} and ${location.canonical_key}`);
      }
      aliases.set(key, location.canonical_key);
    }
  }
}

const suggestionCount = locations.filter((location) => location.find_my_home_order !== null).length;
const providerCount = locations.filter((location) => location.provider_enabled).length;
const marketplaceCount = locations.filter((location) => location.marketplace_enabled).length;
const wizardRecords = locations.filter((location) => location.wizard_group !== null);
check(suggestionCount === 1368, `Expected 1368 Find My Home suggestions, received ${suggestionCount}`);
check(providerCount === 142, `Expected 142 provider-enabled locations, received ${providerCount}`);
check(marketplaceCount === 142, `Expected 142 marketplace locations, received ${marketplaceCount}`);
check(wizardRecords.length === 39, `Expected 39 wizard areas, received ${wizardRecords.length}`);
check(new Set(wizardRecords.map((location) => location.wizard_id)).size === 39, "Wizard IDs are not unique");

for (const group of catalogue.wizard_groups) {
  checkOrders(wizardRecords.filter((location) => location.wizard_group === group.id), "wizard_order", group.id);
}

const standaloneSlugs = catalogue.standalone_places.map((place) => place.slug);
check(new Set(standaloneSlugs).size === standaloneSlugs.length, "Standalone place slugs are not unique");
for (const place of catalogue.standalone_places) {
  check(byKey.has(place.canonical_key), `Standalone place is missing: ${place.canonical_key}`);
}

function candidates(label, townKey) {
  const needle = normalize(label);
  return locations.filter((location) => {
    if (townKey && location.town_key !== townKey) return false;
    return [location.id, location.canonical_key, location.name, location.slug, location.wizard_id, ...location.aliases]
      .filter(Boolean)
      .some((value) => normalize(value) === needle);
  });
}

function one(label, townKey) {
  const matches = candidates(label, townKey);
  check(matches.length === 1, `${label}: expected one canonical match, received ${matches.map((match) => match.canonical_key).join(", ")}`);
  return matches[0];
}

const buruburu = one("Buruburu", "town/nairobi");
check(buruburu?.id === one("buruburu", "town/nairobi")?.id, "Buruburu case variants diverge");
const tena = one("Tena", "town/nairobi");
check(tena?.id === one("Tena Estate", "town/nairobi")?.id, "Tena aliases diverge");
const upperHill = one("Upper Hill", "town/nairobi");
check(upperHill?.id === one("Upperhill", "town/nairobi")?.id, "Upper Hill aliases diverge");
check(one("spring-valley", "town/nairobi")?.name === "Spring Valley", "Legacy wizard ID does not resolve");
const juja = byKey.get("town/juja");
const jujaTown = one("Juja Town", "town/juja");
check(jujaTown?.town_id === juja?.id, "Juja Town does not inherit Juja parent matching");
const ruiru = byKey.get("town/ruiru");
const ruiruCentre = one("Ruiru Town Centre", "town/ruiru");
check(ruiruCentre?.town_id === ruiru?.id, "Ruiru Town Centre does not inherit Ruiru parent matching");

const geography = {
  "town/athi-river": ["Athi River", "Machakos"],
  "town/kitengela": ["Kitengela", "Kajiado"],
  "town/mlolongo": ["Mlolongo", "Machakos"],
  "town/ngong": ["Ngong", "Kajiado"],
  "town/ruiru": ["Ruiru", "Kiambu"],
  "town/syokimau": ["Syokimau", "Machakos"],
};
for (const [key, [city, county]] of Object.entries(geography)) {
  check(byKey.get(key)?.city === city && byKey.get(key)?.county === county, `${key}: geography correction missing`);
}

const summary = {
  locations: locations.length,
  counties: locations.filter((location) => location.kind === "county").length,
  towns: locations.filter((location) => location.kind === "town").length,
  neighbourhoods: locations.filter((location) => location.kind === "neighbourhood").length,
  legacyDashboardIds: legacyIds.size,
  suggestions: suggestionCount,
  providerEnabled: providerCount,
  marketplaceEnabled: marketplaceCount,
  wizardAreas: wizardRecords.length,
  nairobiAreas: catalogue.nairobi_area_keys.length,
  areaGroups: catalogue.area_groups.length,
  failures,
};

console.log(JSON.stringify(summary, null, 2));
if (failures.length) process.exit(1);
