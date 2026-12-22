import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const catalogue = JSON.parse(readFileSync(path.join(root, "src/lib/locations/catalogue.json"), "utf8"));
const outputDirectory = path.join(root, "src/lib/locations/views");
const check = process.argv.includes("--check");
const locations = catalogue.locations;
const byKey = new Map(locations.map((location) => [location.canonical_key, location]));

function compact(location) {
  return {
    id: location.id,
    canonical_key: location.canonical_key,
    name: location.name,
    slug: location.slug,
    kind: location.kind,
    town_key: location.town_key,
    town_id: location.town_id,
    city: location.city,
    county: location.county,
    aliases: location.aliases,
    provider_enabled: location.provider_enabled,
    marketplace_enabled: location.marketplace_enabled,
    wizard_id: location.wizard_id,
  };
}

const towns = catalogue.town_keys.map((key) => {
  const town = byKey.get(key);
  const areas = locations
    .filter((location) => location.town_key === key && location.kind === "neighbourhood" && location.places_order !== null)
    .sort((a, b) => a.places_order - b.places_order)
    .map((location) => location.name);
  return {
    slug: town.slug,
    name: town.name,
    county: town.county,
    areas,
    canonical_key: town.canonical_key,
    kind: town.kind,
    town_key: town.town_key,
    town_id: town.town_id,
    location_id: town.id,
  };
});

const counties = catalogue.local_county_keys.map((key) => {
  const county = byKey.get(key);
  const countyTowns = towns.filter((town) => town.county === county.county);
  return {
    slug: county.slug,
    name: county.name,
    county: county.county,
    areas: [county.name, ...countyTowns.flatMap((town) => [town.name, ...town.areas])],
    canonical_key: county.canonical_key,
    kind: county.kind,
    town_key: null,
    town_id: null,
    location_id: county.id,
  };
});

const standalone = catalogue.standalone_places.map((place) => {
  const location = byKey.get(place.canonical_key);
  return {
    slug: place.slug,
    name: place.name,
    county: "Nairobi",
    areas: [location.name],
    canonical_key: location.canonical_key,
    kind: location.kind,
    town_key: location.town_key,
    town_id: location.town_id,
    location_id: location.id,
  };
});

const places = [
  ...counties,
  ...towns.map((town) => ({ ...town, areas: [town.name, ...town.areas] })),
  ...standalone,
];

const marketplaceLocations = locations
  .filter((location) => location.marketplace_enabled && location.kind !== "county")
  .map(compact)
  .sort((a, b) => a.name.localeCompare(b.name, "en-KE"));

const neighbourhoodsByTown = Object.fromEntries(catalogue.town_keys.map((key) => {
  const slug = key.slice("town/".length);
  const suggestions = locations
    .filter((location) => location.town_key === key && location.find_my_home_order !== null)
    .sort((a, b) => a.find_my_home_order - b.find_my_home_order)
    .map((location) => location.name);
  return [slug, suggestions];
}));

const wizardGroups = catalogue.wizard_groups
  .slice()
  .sort((a, b) => a.order - b.order)
  .map((group) => ({
    id: group.id,
    label: group.label,
    areas: locations
      .filter((location) => location.wizard_group === group.id)
      .sort((a, b) => a.wizard_order - b.wizard_order)
      .map((location) => ({
        id: location.wizard_id,
        name: location.name,
        canonical_key: location.canonical_key,
        location_id: location.id,
        town_id: location.town_id,
        city: location.city,
        county: location.county,
        slug: location.slug,
      })),
  }));

const constants = {
  nairobiAreas: catalogue.nairobi_area_keys.map((key) => byKey.get(key).name),
  areaGroups: Object.fromEntries(catalogue.area_groups.map((group) => [
    group.name,
    group.area_keys.map((key) => byKey.get(key).name),
  ])),
};

const files = {
  "places.json": { towns, counties, standalone, places },
  "constants.json": constants,
  "marketplace.json": {
    areaNames: marketplaceLocations.map((location) => location.name),
    locations: marketplaceLocations,
  },
  "find-my-home.json": { neighbourhoodsByTown },
  "listing-wizard.json": { groups: wizardGroups },
};

function serialize(value) {
  const json = JSON.stringify(value);
  let output = "";
  let lineLength = 0;
  let inString = false;
  let escaped = false;
  for (const character of json) {
    output += character;
    lineLength += 1;
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
    } else if (character === '"') {
      inString = true;
    } else if (character === "," && lineLength >= 24000) {
      output += "\n";
      lineLength = 0;
    }
  }
  return `${output}\n`;
}

mkdirSync(outputDirectory, { recursive: true });
let failed = false;
for (const [name, value] of Object.entries(files)) {
  const destination = path.join(outputDirectory, name);
  if (check) {
    let current;
    try {
      current = JSON.parse(readFileSync(destination, "utf8"));
    } catch {
      console.error(`Missing or invalid derived view: ${name}`);
      failed = true;
      continue;
    }
    if (!isDeepStrictEqual(current, value)) {
      console.error(`Derived view is stale: ${name}. Run node scripts/locations/generate-views.mjs`);
      failed = true;
    }
  } else {
    const content = serialize(value);
    writeFileSync(destination, content);
    console.log(`${name}: ${Buffer.byteLength(content)} bytes`);
  }
}

if (check && !failed) console.log("Derived location views are current");
if (failed) process.exit(1);
