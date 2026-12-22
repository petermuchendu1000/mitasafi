import { searchListings } from "@/lib/listings/search";
import {
  canonicalListingLocationFilter,
  resolveListingLocationMatches,
} from "@/lib/listings/location";

type Call = { method: string; args: unknown[] };

function builderSpy() {
  const calls: Call[] = [];
  const builder: Record<string, unknown> = {};
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(_target, prop) {
      if (prop === "then") {
        return (resolve: (value: unknown) => unknown) =>
          resolve({ data: [], error: null, count: 0 });
      }
      return (...args: unknown[]) => {
        calls.push({ method: String(prop), args });
        return proxy;
      };
    },
  };
  const proxy = new Proxy(builder, handler);
  return {
    calls,
    client: {
      from: (table: string) => {
        calls.push({ method: "from", args: [table] });
        return proxy;
      },
    },
  };
}

function clientForSearch(client: ReturnType<typeof builderSpy>["client"]) {
  return client as unknown as NonNullable<Parameters<typeof searchListings>[1]>;
}

function orFilters(calls: Call[]) {
  return calls
    .filter((call) => call.method === "or")
    .map((call) => String(call.args[0]));
}

describe("canonical listing location resolution", () => {
  it("uses the selected town to resolve specific and ambiguous areas", () => {
    const juja = resolveListingLocationMatches({
      locationKey: "town/juja",
      area: "Juja Town",
    });
    expect(juja.locationMatch?.location.canonical_key).toBe("town/juja");
    expect(juja.areaMatch?.location.canonical_key).toBe("neighbourhood/juja/juja-town");

    expect(resolveListingLocationMatches({
      locationKey: "town/nairobi",
      area: "Lavington",
    }).areaMatch?.location.canonical_key).toBe("neighbourhood/nairobi/lavington");
    expect(resolveListingLocationMatches({
      locationKey: "town/kitale",
      area: "Lavington",
    }).areaMatch?.location.canonical_key).toBe("neighbourhood/kitale/lavington");
    expect(resolveListingLocationMatches({ area: "Lavington" }).areaMatch).toBeUndefined();
  });

  it("resolves case variants and unique legacy values despite an incorrect city", () => {
    expect(resolveListingLocationMatches({
      locationKey: "town/nairobi",
      area: "buruburu",
    }).areaMatch?.location.id).toBe("06f17c4f-81b6-4eea-8641-b4dbbb76544b");
    expect(resolveListingLocationMatches({
      area: "Juja",
      city: "Nairobi",
    }).areaMatch?.location.canonical_key).toBe("town/juja");
    expect(resolveListingLocationMatches({
      area: "ruiru",
      city: "Nairobi",
    }).areaMatch?.location.canonical_key).toBe("town/ruiru");
  });

  it("keeps arbitrary typed text on the legacy substring path", () => {
    expect(resolveListingLocationMatches({ area: "My Custom Estate" }).areaMatch).toBeUndefined();
  });
});

describe("canonical listing PostgREST filters", () => {
  it("does not reference ID columns before the schema migration", () => {
    const { areaMatch } = resolveListingLocationMatches({
      locationKey: "town/juja",
      area: "Juja Town",
    });
    expect(areaMatch).toBeDefined();
    const filter = canonicalListingLocationFilter(areaMatch!);
    expect(filter).toContain("Juja Town");
    expect(filter).toContain("Juja");
    expect(filter).not.toContain("Gachororo");
    expect(filter).not.toContain("location_id");
    expect(filter).not.toContain("town_id");
  });

  it("applies specific area and broad town filters independently", async () => {
    const { calls, client } = builderSpy();
    await searchListings({
      locationKey: "town/juja",
      area: "Juja Town",
      residentialOnly: true,
    }, clientForSearch(client));

    const filters = orFilters(calls);
    const locationFilters = filters.filter((filter) => filter.includes("area.imatch"));
    expect(locationFilters).toHaveLength(2);
    expect(locationFilters.some((filter) => filter.includes("Juja Town") && !filter.includes("Gachororo"))).toBe(true);
    expect(locationFilters.some((filter) => filter.includes("Gachororo") && filter.includes("city.imatch"))).toBe(true);
    expect(locationFilters.every((filter) => !filter.includes("location_id") && !filter.includes("town_id"))).toBe(true);
  });

  it("combines multiple selected areas in one OR group", async () => {
    const { calls, client } = builderSpy();
    await searchListings({
      locationKey: "town/nairobi",
      areas: ["buruburu", "Tena"],
      residentialOnly: true,
    }, clientForSearch(client));

    const filters = orFilters(calls);
    const areaFilter = filters.find((filter) =>
      filter.includes("Buruburu") &&
      filter.includes("Tena Estate") &&
      !filter.includes("city.imatch"),
    );
    expect(areaFilter).toBeDefined();
    expect(areaFilter).not.toContain("location_id");
    expect(areaFilter).not.toContain("town_id");
  });

  it("uses canonical casing for known areas and substring matching for unknown text", async () => {
    const known = builderSpy();
    await searchListings({ area: "buruburu" }, clientForSearch(known.client));
    const knownFilters = orFilters(known.calls);
    expect(knownFilters).toHaveLength(1);
    expect(knownFilters[0]).toContain("Buruburu");
    expect(knownFilters[0]).not.toContain("***=buruburu");

    const unknown = builderSpy();
    await searchListings({ area: "My Custom Estate" }, clientForSearch(unknown.client));
    expect(orFilters(unknown.calls)).toEqual(['area.imatch."***=My Custom Estate"']);
  });
});
