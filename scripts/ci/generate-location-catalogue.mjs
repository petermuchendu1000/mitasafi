#!/usr/bin/env node

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);
const repositoryRoot = path.resolve(path.dirname(scriptPath), "../..");
const cataloguePath = path.join(repositoryRoot, "src/lib/locations/catalogue.json");
const generatorName = "scripts/ci/generate-location-catalogue.mjs";
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function normalizeLocationName(value) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function assertCatalogue(condition, message) {
  if (!condition) throw new Error(`Invalid location catalogue: ${message}`);
}

function assertText(value, path) {
  assertCatalogue(
    typeof value === "string" && value.length > 0 && value.trim() === value,
    `${path} must be non-empty trimmed text`,
  );
}

function assertNullableText(value, path) {
  assertCatalogue(value === null || typeof value === "string", `${path} must be text or null`);
}

function assertTextArray(value, path) {
  assertCatalogue(Array.isArray(value), `${path} must be an array`);
  value.forEach((entry, index) => assertText(entry, `${path}[${index}]`));
}

function assertUnique(values, path) {
  assertCatalogue(new Set(values).size === values.length, `${path} contains duplicate values`);
}

function assertNoProductionIds(value, path = "catalogue") {
  if (typeof value === "string") {
    assertCatalogue(!uuidPattern.test(value), `${path} contains a production UUID`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertNoProductionIds(entry, `${path}[${index}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      assertNoProductionIds(entry, `${path}.${key}`);
    }
  }
}

function validateCatalogue(catalogue) {
  assertCatalogue(catalogue && typeof catalogue === "object", "root must be an object");
  assertCatalogue(catalogue.version === 1, "version must be 1");
  assertText(catalogue.description, "description");
  assertCatalogue(Array.isArray(catalogue.counties), "counties must be an array");
  assertCatalogue(Array.isArray(catalogue.towns), "towns must be an array");
  assertCatalogue(catalogue.legacy && typeof catalogue.legacy === "object", "legacy must be an object");
  assertNoProductionIds(catalogue);

  const locations = new Map();
  const counties = new Map();
  const towns = new Map();
  const areas = new Map();
  const areasByTown = new Map();
  const providerSlugTargets = new Map();

  function register(record, kind, path, town = null) {
    assertText(record.id, `${path}.id`);
    assertText(record.name, `${path}.name`);
    assertText(record.slug, `${path}.slug`);
    assertCatalogue(slugPattern.test(record.slug), `${path}.slug is not a lowercase slug`);
    assertTextArray(record.aliases, `${path}.aliases`);
    assertUnique(record.aliases, `${path}.aliases`);
    assertCatalogue(!locations.has(record.id), `${path}.id duplicates ${record.id}`);
    const location = { id: record.id, kind, record, town };
    locations.set(record.id, location);
    return location;
  }

  function registerProviderSlugs(record, path) {
    const slugs = record.providerSlugs ?? [];
    assertTextArray(slugs, `${path}.providerSlugs`);
    assertUnique(slugs, `${path}.providerSlugs`);
    for (const slug of slugs) {
      assertCatalogue(slugPattern.test(slug), `${path}.providerSlugs contains invalid slug ${slug}`);
      const key = normalizeLocationName(slug);
      assertCatalogue(key.length > 0, `${path}.providerSlugs contains an empty normalized slug`);
      assertCatalogue(
        !providerSlugTargets.has(key) || providerSlugTargets.get(key) === record.id,
        `provider slug ${slug} maps to both ${providerSlugTargets.get(key)} and ${record.id}`,
      );
      providerSlugTargets.set(key, record.id);
    }
  }

  function buildScopedIndex(records, path, includeProviderSlugs = true) {
    const index = new Map();
    for (const record of records) {
      const values = [record.name, record.slug, ...record.aliases];
      if (includeProviderSlugs) values.push(...(record.providerSlugs ?? []));
      for (const value of values) {
        const key = normalizeLocationName(value);
        assertCatalogue(key.length > 0, `${path} has an empty normalized name or alias`);
        const targets = index.get(key) ?? new Set();
        targets.add(record.id);
        index.set(key, targets);
      }
    }
    for (const [key, targets] of index) {
      assertCatalogue(
        targets.size === 1,
        `${path} alias ${key} is ambiguous between ${[...targets].sort().join(", ")}`,
      );
    }
    return index;
  }

  catalogue.counties.forEach((county, index) => {
    const path = `counties[${index}]`;
    register(county, "county", path);
    assertCatalogue(county.id === `county:${county.slug}`, `${path}.id does not match its slug`);
    assertCatalogue(county.name.endsWith(" County"), `${path}.name must end in County`);
    counties.set(county.id, county);
  });
  buildScopedIndex(catalogue.counties, "counties", false);

  catalogue.towns.forEach((town, townIndex) => {
    const path = `towns[${townIndex}]`;
    register(town, "town", path);
    registerProviderSlugs(town, path);
    assertCatalogue(town.id === `town:${town.slug}`, `${path}.id does not match its slug`);
    assertText(town.county, `${path}.county`);
    assertText(town.countyId, `${path}.countyId`);
    const county = counties.get(town.countyId);
    assertCatalogue(county, `${path}.countyId does not reference a county`);
    assertCatalogue(county.name === `${town.county} County`, `${path}.county does not match ${town.countyId}`);
    assertCatalogue(Array.isArray(town.areas), `${path}.areas must be an array`);
    towns.set(town.id, town);

    town.areas.forEach((area, areaIndex) => {
      const areaPath = `${path}.areas[${areaIndex}]`;
      register(area, "area", areaPath, town);
      registerProviderSlugs(area, areaPath);
      assertCatalogue(
        area.id === `area:${town.slug}:${area.slug}`,
        `${areaPath}.id does not match its town and area slugs`,
      );
      areas.set(area.id, { record: area, town });
    });
    buildScopedIndex(town.areas, `${path}.areas`);
    areasByTown.set(town.slug, town.areas);
  });
  buildScopedIndex(catalogue.towns, "towns");

  catalogue.towns.forEach((town, townIndex) => {
    const path = `towns[${townIndex}]`;
    for (const membership of ["fmhAreaIds", "staticAreaIds"]) {
      const ids = town[membership];
      assertTextArray(ids, `${path}.${membership}`);
      assertUnique(ids, `${path}.${membership}`);
      ids.forEach((id, index) => {
        const location = locations.get(id);
        assertCatalogue(location?.kind === "area", `${path}.${membership}[${index}] is not an area`);
        assertCatalogue(location.town.id === town.id, `${path}.${membership}[${index}] belongs to another town`);
      });
    }
  });

  function reference(id, kinds, path) {
    assertText(id, path);
    const location = locations.get(id);
    assertCatalogue(location, `${path} references unknown ID ${id}`);
    assertCatalogue(kinds.includes(location.kind), `${path} references ${location.kind} ID ${id}`);
    return location;
  }

  const legacy = catalogue.legacy;
  assertTextArray(legacy.countyPlaceIds, "legacy.countyPlaceIds");
  assertUnique(legacy.countyPlaceIds, "legacy.countyPlaceIds");
  legacy.countyPlaceIds.forEach((id, index) => reference(id, ["county"], `legacy.countyPlaceIds[${index}]`));

  assertCatalogue(Array.isArray(legacy.standalonePlaces), "legacy.standalonePlaces must be an array");
  legacy.standalonePlaces.forEach((place, index) => {
    const path = `legacy.standalonePlaces[${index}]`;
    const area = reference(place.areaId, ["area"], `${path}.areaId`);
    assertText(place.slug, `${path}.slug`);
    assertCatalogue(slugPattern.test(place.slug), `${path}.slug is invalid`);
    assertText(place.name, `${path}.name`);
    assertText(place.areaName, `${path}.areaName`);
    assertCatalogue(
      normalizeLocationName(place.areaName) === normalizeLocationName(area.record.name),
      `${path}.areaName does not match ${place.areaId}`,
    );
  });

  for (const key of ["marketplaceAreaIds", "nairobiAreaIds"]) {
    const ids = legacy[key];
    assertTextArray(ids, `legacy.${key}`);
    assertUnique(ids, `legacy.${key}`);
    ids.forEach((id, index) => reference(id, ["town", "area"], `legacy.${key}[${index}]`));
  }

  const derivedMarketplaceIds = new Set([
    ...legacy.nairobiAreaIds,
    ...catalogue.towns.map((town) => town.id),
  ]);
  assertCatalogue(
    derivedMarketplaceIds.size === legacy.marketplaceAreaIds.length &&
      legacy.marketplaceAreaIds.every((id) => derivedMarketplaceIds.has(id)),
    "legacy.marketplaceAreaIds does not match the places and constants adapters",
  );
  const derivedMarketplaceNames = new Set(
    [...derivedMarketplaceIds].map((id) => locations.get(id).record.name),
  );
  assertCatalogue(
    derivedMarketplaceNames.size === derivedMarketplaceIds.size,
    "marketplace location names are not unique after canonical mapping",
  );

  assertCatalogue(legacy.areaGroups && typeof legacy.areaGroups === "object", "legacy.areaGroups must be an object");
  for (const [group, ids] of Object.entries(legacy.areaGroups)) {
    assertText(group, "legacy.areaGroups key");
    assertTextArray(ids, `legacy.areaGroups.${group}`);
    assertUnique(ids, `legacy.areaGroups.${group}`);
    ids.forEach((id, index) => reference(id, ["town", "area"], `legacy.areaGroups.${group}[${index}]`));
  }

  assertCatalogue(Array.isArray(legacy.listingGroups), "legacy.listingGroups must be an array");
  const listingGroupKeys = legacy.listingGroups.map((group) => group.key);
  listingGroupKeys.forEach((key, index) => assertText(key, `legacy.listingGroups[${index}].key`));
  assertUnique(listingGroupKeys, "legacy.listingGroups keys");
  legacy.listingGroups.forEach((group, groupIndex) => {
    const path = `legacy.listingGroups[${groupIndex}]`;
    assertText(group.label, `${path}.label`);
    assertCatalogue(Array.isArray(group.areas), `${path}.areas must be an array`);
    group.areas.forEach((entry, entryIndex) => {
      const entryPath = `${path}.areas[${entryIndex}]`;
      const location = reference(entry.canonicalId, ["town", "area"], `${entryPath}.canonicalId`);
      assertText(entry.legacyId, `${entryPath}.legacyId`);
      assertCatalogue(slugPattern.test(entry.legacyId), `${entryPath}.legacyId is invalid`);
      assertText(entry.name, `${entryPath}.name`);
      assertCatalogue(
        normalizeLocationName(entry.name) === normalizeLocationName(location.record.name),
        `${entryPath}.name does not match ${entry.canonicalId}`,
      );
    });
  });

  assertCatalogue(Array.isArray(legacy.providerRows), "legacy.providerRows must be an array");
  const providerRows = legacy.providerRows.map((row) => row.slug);
  providerRows.forEach((slug, index) => {
    assertText(slug, `legacy.providerRows[${index}].slug`);
    assertCatalogue(slugPattern.test(slug), `legacy.providerRows[${index}].slug is invalid`);
  });
  assertUnique(providerRows, "legacy.providerRows slugs");
  legacy.providerRows.forEach((row, index) => {
    const path = `legacy.providerRows[${index}]`;
    const location = reference(row.canonicalId, ["town", "area"], `${path}.canonicalId`);
    assertText(row.name, `${path}.name`);
    assertNullableText(row.cluster, `${path}.cluster`);
    assertNullableText(row.city, `${path}.city`);
    assertNullableText(row.county, `${path}.county`);
    assertCatalogue(typeof row.isActive === "boolean", `${path}.isActive must be boolean`);
    assertCatalogue(
      row.displayOrder === null || Number.isInteger(row.displayOrder),
      `${path}.displayOrder must be an integer or null`,
    );
    assertCatalogue(
      (location.record.providerSlugs ?? []).includes(row.slug),
      `${path}.slug is absent from ${row.canonicalId}.providerSlugs`,
    );
    const equivalents = [location.record.name, ...location.record.aliases, ...(location.record.providerSlugs ?? [])];
    assertCatalogue(
      equivalents.some((value) => normalizeLocationName(value) === normalizeLocationName(row.name)),
      `${path}.name does not match ${row.canonicalId}`,
    );
  });

  return { catalogue, locations, counties, towns, areas, areasByTown };
}

function quoted(value) {
  return JSON.stringify(value);
}

function normalizeLineEndings(value) {
  return value.replace(/\r\n?/g, "\n");
}

function arrayLiteral(values, closingIndent = "") {
  if (values.length === 0) return "[]";
  return `[\n${values.map((value) => `${closingIndent}  ${quoted(value)}`).join(",\n")}\n${closingIndent}]`;
}

function header() {
  return `// Generated by ${generatorName} from src/lib/locations/catalogue.json.\n// Do not edit this file directly. Run node ${generatorName} after catalogue changes.\n\n`;
}

function generatePlaces(context) {
  const { catalogue, locations } = context;
  const nameFor = (id) => locations.get(id).record.name;
  const townBlocks = catalogue.towns.map((town) => {
    const lines = [
      "  {",
      `    slug: ${quoted(town.slug)},`,
      `    name: ${quoted(town.name)},`,
      `    county: ${quoted(town.county)},`,
    ];
    if (town.staticAreaIds.length > 0) {
      lines.push(`    areas: ${arrayLiteral(town.staticAreaIds.map(nameFor), "    ")},`);
    }
    lines.push("  },");
    return lines.join("\n");
  });
  const countyNames = catalogue.legacy.countyPlaceIds.map((id) => nameFor(id).replace(/ County$/, ""));
  const standaloneNames = catalogue.legacy.standalonePlaces.map((place) => place.areaName);

  return `${header()}export interface Town {
  slug: string;
  name: string;
  county: string;
  areas?: readonly string[];
}

export const towns: readonly Town[] = [
${townBlocks.join("\n")}
];

const countyNames = ${JSON.stringify(countyNames)} as const;

export interface MarketplacePlace {
  slug: string;
  name: string;
  areas: readonly string[];
  county?: string;
}

export const counties: MarketplacePlace[] = countyNames.map((county) => ({
  slug: \`\${county.toLowerCase()}-county\`,
  name: \`\${county} County\`,
  areas: [
    \`\${county} County\`,
    ...towns.filter((town) => town.county === county).flatMap((town) => [town.name, ...(town.areas ?? [])]),
  ],
}));

export const places: MarketplacePlace[] = [
  ...counties,
  ...towns.map((town) => ({ ...town, areas: [town.name, ...(town.areas ?? [])] })),
  ...${arrayLiteral(standaloneNames)}.map((area) => ({
    slug: area.toLowerCase().replace(/ /g, "-"),
    name: area === "Langata" ? "Lang’ata" : area,
    areas: [area],
    county: "Nairobi",
  })),
];

export function findPlace(slug?: string) {
  return places.find((place) => place.slug === slug);
}

export const townNames = towns.map(({ name }) => name).sort((a, b) => a.localeCompare(b, "en-KE"));
`;
}

function generateNeighbourhoods(context) {
  const { catalogue, locations } = context;
  const blocks = catalogue.towns.map((town) => {
    const names = town.fmhAreaIds.map((id) => locations.get(id).record.name);
    return `  ${quoted(town.slug)}: ${arrayLiteral(names, "  ")},`;
  });
  return `${header()}/**
 * Curated property-market suggestions compiled town by town from public sources.
 * These are not official boundaries or a claim that listings exist in every area.
 * The journey also accepts arbitrary typed areas.
 */

export const NEIGHBOURHOODS_BY_TOWN = {
${blocks.join("\n")}
} as const satisfies Record<string, readonly string[]>;

export function neighbourhoodSuggestions(locationSlug: string): readonly string[] {
  return NEIGHBOURHOODS_BY_TOWN[
    locationSlug as keyof typeof NEIGHBOURHOODS_BY_TOWN
  ] ?? [];
}
`;
}

function generateConstantAreas(context) {
  const { catalogue, locations } = context;
  const nameFor = (id) => locations.get(id).record.name;
  const nairobiNames = catalogue.legacy.nairobiAreaIds.map(nameFor);
  const groups = Object.entries(catalogue.legacy.areaGroups).map(([group, ids]) => {
    return `  ${quoted(group)}: ${arrayLiteral(ids.map(nameFor), "  ")},`;
  });
  return `${header()}export const NAIROBI_AREAS = ${arrayLiteral(nairobiNames)} as const;

export type NairobiArea = (typeof NAIROBI_AREAS)[number];

export const AREA_GROUPS = {
${groups.join("\n")}
} as const;
`;
}

function generateListingAreas(context) {
  const groups = context.catalogue.legacy.listingGroups.map((group) => {
    const entries = group.areas.map((entry) => {
      return `      { id: ${quoted(entry.legacyId)}, name: ${quoted(entry.name)} },`;
    });
    return `  ${quoted(group.key)}: {\n    label: ${quoted(group.label)},\n    areas: [\n${entries.join("\n")}\n    ],\n  },`;
  });
  return `${header()}export const NAIROBI_AREAS = {
${groups.join("\n")}
} as const;
`;
}

export function generateLocationFiles(catalogue) {
  const context = validateCatalogue(catalogue);
  const files = {
    "src/lib/site/places.ts": generatePlaces(context),
    "src/lib/find-my-home/neighbourhoods.ts": generateNeighbourhoods(context),
    "src/lib/constants/areas.ts": generateConstantAreas(context),
    "src/app/dashboard/landlord/listings/new/location-areas.ts": generateListingAreas(context),
  };
  const summary = {
    counties: catalogue.counties.length,
    towns: catalogue.towns.length,
    areas: catalogue.towns.reduce((total, town) => total + town.areas.length, 0),
    findMyHomeMemberships: catalogue.towns.reduce((total, town) => total + town.fmhAreaIds.length, 0),
    staticMemberships: catalogue.towns.reduce((total, town) => total + town.staticAreaIds.length, 0),
    providerMappings: catalogue.legacy.providerRows.length,
  };
  return { files, summary };
}

function main() {
  const args = process.argv.slice(2);
  assertCatalogue(args.every((arg) => arg === "--check"), `unknown arguments: ${args.join(" ")}`);
  const check = args.includes("--check");
  const catalogue = JSON.parse(readFileSync(cataloguePath, "utf8"));
  const { files, summary } = generateLocationFiles(catalogue);

  if (check) {
    const stale = Object.entries(files).filter(([relativePath, content]) => {
      const absolutePath = path.join(repositoryRoot, relativePath);
      if (!existsSync(absolutePath)) return true;
      const actual = readFileSync(absolutePath, "utf8");
      return normalizeLineEndings(actual) !== normalizeLineEndings(content);
    });
    if (stale.length > 0) {
      for (const [relativePath] of stale) console.error(`Stale or missing generated file: ${relativePath}`);
      console.error(`Run node ${generatorName} and commit the regenerated files.`);
      process.exitCode = 1;
      return;
    }
  } else {
    for (const [relativePath, content] of Object.entries(files)) {
      const absolutePath = path.join(repositoryRoot, relativePath);
      mkdirSync(path.dirname(absolutePath), { recursive: true });
      writeFileSync(absolutePath, content);
    }
  }

  console.log(JSON.stringify({ mode: check ? "check" : "write", ...summary }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
