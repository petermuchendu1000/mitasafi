import { NAIROBI_AREAS as LISTING_AREAS } from "@/app/dashboard/landlord/listings/new/location-areas";
import { NAIROBI_AREAS as PUBLIC_LISTING_AREAS } from "@/app/dashboard/landlord/listings/new/types";
import { NAIROBI_AREAS as PUBLIC_SERVICE_AREAS } from "@/lib/constants";
import {
  AREA_GROUPS,
  NAIROBI_AREAS as SERVICE_AREAS,
} from "@/lib/constants/areas";
import {
  NEIGHBOURHOODS_BY_TOWN,
  neighbourhoodSuggestions,
} from "@/lib/find-my-home/neighbourhoods";
import {
  findMarketplaceArea,
  marketplaceAreaNames,
} from "@/lib/site/marketplace";
import {
  counties,
  findPlace,
  places,
  townNames,
  towns,
} from "@/lib/site/places";
import catalogue from "./catalogue.json";

const namesById = new Map<string, string>();
for (const county of catalogue.counties) namesById.set(county.id, county.name);
for (const town of catalogue.towns) {
  namesById.set(town.id, town.name);
  for (const area of town.areas) namesById.set(area.id, area.name);
}

function nameFor(id: string): string {
  const name = namesById.get(id);
  if (!name) throw new Error(`Missing canonical location ${id}`);
  return name;
}

function countyBaseName(id: string): string {
  return nameFor(id).replace(/ County$/, "");
}

describe("canonical location catalogue", () => {
  it("contains the reviewed baseline with unique IDs and no production UUIDs", () => {
    const ids = [...namesById.keys()];
    const areaCount = catalogue.towns.reduce((sum, town) => sum + town.areas.length, 0);
    expect(catalogue.counties).toHaveLength(27);
    expect(catalogue.towns).toHaveLength(42);
    expect(areaCount).toBe(1381);
    expect(ids).toHaveLength(27 + 42 + 1381);
    expect(new Set(ids).size).toBe(ids.length);
    expect(catalogue.towns.reduce((sum, town) => sum + town.fmhAreaIds.length, 0)).toBe(1368);
    expect(catalogue.towns.reduce((sum, town) => sum + town.staticAreaIds.length, 0)).toBe(52);
    expect(catalogue.legacy.marketplaceAreaIds).toHaveLength(52);
    expect(catalogue.legacy.nairobiAreaIds).toHaveLength(12);
    expect(catalogue.legacy.providerRows).toHaveLength(94);
    expect(catalogue.legacy.listingGroups.reduce((sum, group) => sum + group.areas.length, 0)).toBe(39);
    expect(JSON.stringify(catalogue)).not.toMatch(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
    );
  });

  it("preserves every static place value and its ordering", () => {
    const expectedTowns: {
      slug: string;
      name: string;
      county: string;
      areas?: string[];
    }[] = catalogue.towns.map((town) => ({
      slug: town.slug,
      name: town.name,
      county: town.county,
      ...(town.staticAreaIds.length > 0
        ? { areas: town.staticAreaIds.map(nameFor) }
        : {}),
    }));
    expect(towns).toEqual(expectedTowns);

    const countyNames = catalogue.legacy.countyPlaceIds.map(countyBaseName);
    const expectedCounties = countyNames.map((county) => ({
      slug: `${county.toLowerCase()}-county`,
      name: `${county} County`,
      areas: [
        `${county} County`,
        ...expectedTowns
          .filter((town) => town.county === county)
          .flatMap((town) => [town.name, ...(town.areas ?? [])]),
      ],
    }));
    expect(counties).toEqual(expectedCounties);

    const standalone = catalogue.legacy.standalonePlaces.map((place) => ({
      slug: place.areaName.toLowerCase().replace(/ /g, "-"),
      name: place.areaName === "Langata" ? "Lang’ata" : place.areaName,
      areas: [place.areaName],
      county: "Nairobi",
    }));
    const expectedPlaces = [
      ...expectedCounties,
      ...expectedTowns.map((town) => ({
        ...town,
        areas: [town.name, ...(town.areas ?? [])],
      })),
      ...standalone,
    ];
    expect(places).toEqual(expectedPlaces);
    expect(townNames).toEqual(
      expectedTowns.map((town) => town.name).sort((a, b) => a.localeCompare(b, "en-KE")),
    );
    for (const place of expectedPlaces) expect(findPlace(place.slug)).toEqual(place);
    expect(findPlace("unknown")).toBeUndefined();
  });

  it("preserves every Find My Home suggestion and its town ordering", () => {
    const expected = Object.fromEntries(
      catalogue.towns.map((town) => [town.slug, town.fmhAreaIds.map(nameFor)]),
    );
    expect(NEIGHBOURHOODS_BY_TOWN).toEqual(expected);
    for (const town of catalogue.towns) {
      expect(neighbourhoodSuggestions(town.slug)).toEqual(expected[town.slug]);
    }
    expect(neighbourhoodSuggestions("unknown")).toEqual([]);
  });

  it("preserves service constants and their original public re-export", () => {
    expect(SERVICE_AREAS).toEqual(catalogue.legacy.nairobiAreaIds.map(nameFor));
    expect(AREA_GROUPS).toEqual(
      Object.fromEntries(
        Object.entries(catalogue.legacy.areaGroups).map(([group, ids]) => [
          group,
          ids.map(nameFor),
        ]),
      ),
    );
    expect(PUBLIC_SERVICE_AREAS).toEqual(SERVICE_AREAS);
  });

  it("preserves listing-wizard values and their original public re-export", () => {
    const expected = Object.fromEntries(
      catalogue.legacy.listingGroups.map((group) => [
        group.key,
        {
          label: group.label,
          areas: group.areas.map((entry) => ({ id: entry.legacyId, name: entry.name })),
        },
      ]),
    );
    expect(LISTING_AREAS).toEqual(expected);
    expect(PUBLIC_LISTING_AREAS).toEqual(LISTING_AREAS);
    for (const group of catalogue.legacy.listingGroups) {
      for (const entry of group.areas) expect(nameFor(entry.canonicalId)).toBe(entry.name);
    }
  });

  it("keeps marketplace derivation aligned with canonical marketplace IDs", () => {
    const expectedNames = Array.from(
      new Set([
        ...catalogue.legacy.nairobiAreaIds.map(nameFor),
        ...catalogue.towns.map((town) => town.name),
      ]),
    ).sort((a, b) => a.localeCompare(b, "en-KE"));
    expect(marketplaceAreaNames).toEqual(expectedNames);
    expect(catalogue.legacy.marketplaceAreaIds.map(nameFor).sort()).toEqual(
      [...expectedNames].sort(),
    );
    expect(findMarketplaceArea("upper hill")).toBe("Upper Hill");
    expect(findMarketplaceArea("Lang’ata")).toBe("Langata");
    expect(findMarketplaceArea("not-a-place")).toBeUndefined();
  });

  it("maps reviewed legacy provider slugs without embedding database IDs", () => {
    const rows = new Map(catalogue.legacy.providerRows.map((row) => [row.slug, row]));
    const expected = {
      buruburu: "area:nairobi:buruburu",
      upperhill: "area:nairobi:upper-hill",
      tena: "area:nairobi:tena-estate",
      "athi-river": "town:athi-river",
      kitengela: "town:kitengela",
      mlolongo: "town:mlolongo",
      ngong: "town:ngong",
      ruiru: "town:ruiru",
      syokimau: "town:syokimau",
    };
    for (const [slug, canonicalId] of Object.entries(expected)) {
      expect(rows.get(slug)?.canonicalId).toBe(canonicalId);
    }
  });
});
