import catalogue from "./catalogue.json";
import {
  getCountyForLocation,
  getLocationById,
  getParentTown,
  getTownBySlug,
  listAreasInTown,
  normalizeLocationName,
  resolveArea,
  resolveCounty,
  resolveLocation,
  resolveProviderSlug,
  resolveTown,
} from "./resolver";
import type {
  CanonicalLocation,
  LocationResolution,
} from "./types";

function expectResolved<T extends CanonicalLocation>(
  resolution: LocationResolution<T>,
  expectedId: string,
): T {
  if (resolution.status !== "resolved") {
    throw new Error(`Expected ${expectedId}, received ${resolution.status}`);
  }
  expect(resolution.location.id).toBe(expectedId);
  return resolution.location;
}

function expectAmbiguous<T extends CanonicalLocation>(
  resolution: LocationResolution<T>,
): readonly T[] {
  if (resolution.status !== "ambiguous") {
    throw new Error(`Expected ambiguity, received ${resolution.status}`);
  }
  return resolution.candidates;
}

describe("canonical location resolver", () => {
  it("normalizes case, spacing, punctuation, and slugs without fuzzy matching", () => {
    expect(normalizeLocationName("  Upper-Hill ")).toBe("upperhill");
    expect(normalizeLocationName("Lang’ata")).toBe(normalizeLocationName("Langata"));
    expect(normalizeLocationName("???")).toBe("");

    expectResolved(resolveArea("nairobi", "buruburu"), "area:nairobi:buruburu");
    expectResolved(resolveArea("nairobi", "BURUBURU"), "area:nairobi:buruburu");
    expectResolved(resolveArea("nairobi", "Upperhill"), "area:nairobi:upper-hill");
    expectResolved(resolveArea("nairobi", "upper-hill"), "area:nairobi:upper-hill");
    expectResolved(resolveArea("nairobi", "Lang’ata"), "area:nairobi:langata");
    expect(resolveArea("nairobi", "Burubur")).toEqual({ status: "not_found" });
  });

  it("looks up stable IDs exactly and exposes town slugs", () => {
    expect(getLocationById("area:nairobi:upper-hill")).toMatchObject({
      kind: "area",
      name: "Upper Hill",
      townId: "town:nairobi",
      countyId: "county:nairobi",
    });
    expect(getLocationById("AREA:NAIROBI:UPPER-HILL")).toBeUndefined();
    expect(getTownBySlug("ruiru")).toMatchObject({
      id: "town:ruiru",
      county: "Kiambu",
      countyId: "county:kiambu",
    });
    expect(getTownBySlug("unknown")).toBeUndefined();
  });

  it("uses explicit aliases for reviewed non-normalized equivalents", () => {
    expectResolved(resolveArea("nairobi", "Tena"), "area:nairobi:tena-estate");
    expectResolved(resolveArea("nairobi", "Tena Estate"), "area:nairobi:tena-estate");
    expect(resolveArea("nairobi", "Tena Estates")).toEqual({ status: "not_found" });
  });

  it("keeps identical area names town-scoped and reports global ambiguity", () => {
    const global = expectAmbiguous(resolveLocation("Githurai 45"));
    expect(global.map((location) => location.id)).toEqual([
      "area:nairobi:githurai-45",
      "area:ruiru:githurai-45",
    ]);
    expectResolved(resolveArea("nairobi", "Githurai 45"), "area:nairobi:githurai-45");
    expectResolved(resolveArea("ruiru", "Githurai 45"), "area:ruiru:githurai-45");
  });

  it("distinguishes county and town matches when their names overlap", () => {
    const global = expectAmbiguous(resolveLocation("Kiambu"));
    expect(global.map((location) => location.id)).toEqual(["county:kiambu", "town:kiambu"]);
    expectResolved(resolveCounty("Kiambu"), "county:kiambu");
    expectResolved(resolveTown("Kiambu"), "town:kiambu");
  });

  it("preserves parent-town hierarchy for coarse stored values", () => {
    const jujaTown = expectResolved(resolveArea("juja", "Juja Town"), "area:juja:juja-town");
    expect(jujaTown.townId).toBe("town:juja");
    expect(getParentTown(jujaTown)?.id).toBe("town:juja");
    expect(getCountyForLocation(jujaTown)?.id).toBe("county:kiambu");

    const ruiruCentre = expectResolved(
      resolveArea("ruiru", "Ruiru Town Centre"),
      "area:ruiru:ruiru-town-centre",
    );
    expect(getParentTown(ruiruCentre)?.id).toBe("town:ruiru");
    expect(getParentTown("town:ruiru")?.id).toBe("town:ruiru");
    expect(getParentTown("county:kiambu")).toBeUndefined();
  });

  it("resolves legacy provider slugs to canonical geography", () => {
    expectResolved(resolveProviderSlug("upperhill"), "area:nairobi:upper-hill");
    expectResolved(resolveProviderSlug("tena"), "area:nairobi:tena-estate");

    const corrections = {
      "athi-river": ["town:athi-river", "Machakos"],
      kitengela: ["town:kitengela", "Kajiado"],
      mlolongo: ["town:mlolongo", "Machakos"],
      ngong: ["town:ngong", "Kajiado"],
      ruiru: ["town:ruiru", "Kiambu"],
      syokimau: ["town:syokimau", "Machakos"],
    } as const;
    for (const [slug, [expectedId, expectedCounty]] of Object.entries(corrections)) {
      const location = expectResolved(resolveProviderSlug(slug), expectedId);
      expect(location.kind).toBe("town");
      if (location.kind === "town") expect(location.county).toBe(expectedCounty);
    }
  });

  it("returns not_found for blank, unknown, and incorrectly scoped input", () => {
    expect(resolveLocation("")).toEqual({ status: "not_found" });
    expect(resolveLocation("???")).toEqual({ status: "not_found" });
    expect(resolveLocation("not-a-place")).toEqual({ status: "not_found" });
    expect(resolveArea("unknown", "Buruburu")).toEqual({ status: "not_found" });
    expect(resolveProviderSlug("not-a-provider-slug")).toEqual({ status: "not_found" });
  });

  it("lists canonical areas by town without exposing suggestion ordering as identity", () => {
    const juja = catalogue.towns.find((town) => town.slug === "juja");
    const areas = listAreasInTown("juja");
    expect(areas).toHaveLength(juja?.areas.length ?? 0);
    expect(areas.every((area) => area.townSlug === "juja")).toBe(true);
    expect(listAreasInTown("unknown")).toEqual([]);
  });

  it("returns deterministic candidate ordering for highly ambiguous names", () => {
    const first = expectAmbiguous(resolveLocation("Majengo"));
    const second = expectAmbiguous(resolveLocation("majengo"));
    expect(first.length).toBeGreaterThan(2);
    expect(first.map((location) => location.id)).toEqual(second.map((location) => location.id));
    expect(first.map((location) => location.id)).toEqual(
      first.map((location) => location.id).sort(),
    );
  });
});
