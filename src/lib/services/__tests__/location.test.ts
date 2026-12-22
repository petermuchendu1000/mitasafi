import { getProviders } from "@/lib/services/providers";
import {
  providerAreaTextFilter,
  providerLocationFilter,
  resolveProviderLocationMatches,
} from "@/lib/services/location";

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

function clientForProviders(client: ReturnType<typeof builderSpy>["client"]) {
  return client as unknown as NonNullable<Parameters<typeof getProviders>[1]>;
}

describe("canonical provider location resolution", () => {
  it("uses place context for aliases and ambiguous names", () => {
    const nairobi = resolveProviderLocationMatches({
      locationKey: "town/nairobi",
      area: ["buruburu", "Tena", "Upperhill", "Lavington"],
    });
    expect(nairobi.locationMatch?.location.canonical_key).toBe("town/nairobi");
    expect(nairobi.areaMatches.map(({ match }) => match?.location.canonical_key)).toEqual([
      "neighbourhood/nairobi/buruburu",
      "neighbourhood/nairobi/tena-estate",
      "neighbourhood/nairobi/upper-hill",
      "neighbourhood/nairobi/lavington",
    ]);

    expect(resolveProviderLocationMatches({ area: "Lavington" }).areaMatches[0].match)
      .toBeUndefined();
    expect(resolveProviderLocationMatches({
      locationKey: "town/kitale",
      area: "Lavington",
    }).areaMatches[0].match?.location.canonical_key).toBe("neighbourhood/kitale/lavington");
  });

  it("normalizes casing and aliases to the same filter", () => {
    for (const [left, right] of [["Buruburu", "buruburu"], ["Tena", "Tena Estate"], ["Upper Hill", "Upperhill"]]) {
      expect(providerLocationFilter({ locationKey: "town/nairobi", area: [left] }))
        .toBe(providerLocationFilter({ locationKey: "town/nairobi", area: [right] }));
    }
  });

  it("keeps unknown text exact and escaped", () => {
    expect(providerAreaTextFilter("A+B (North)")).toBe(
      'area_name.imatch."^(A\\+B \\(North\\))$"',
    );
    expect(providerLocationFilter({ area: ["My Custom Estate"] })).toContain("My Custom Estate");
    expect(providerLocationFilter({ area: ["My Custom Estate"] })).not.toContain("***=");
  });
});

describe("provider location query builder", () => {
  it("uses one embedded OR group for multi-area filters and no missing ID columns", async () => {
    const { calls, client } = builderSpy();
    await getProviders({
      filters: {
        locationKey: "town/nairobi",
        area: ["buruburu", "Tena"],
      },
    }, clientForProviders(client));

    const locationCalls = calls.filter((call) =>
      call.method === "or" &&
      typeof call.args[1] === "object" &&
      (call.args[1] as { referencedTable?: string }).referencedTable === "provider_service_areas",
    );
    expect(locationCalls).toHaveLength(1);
    const filter = String(locationCalls[0].args[0]);
    expect(filter).toContain("Buruburu");
    expect(filter).toContain("Tena Estate");
    expect(filter).not.toContain("location_id");
    expect(filter).not.toContain("town_id");
    expect(calls.find((call) => call.method === "select")?.args[0])
      .toEqual(expect.stringContaining("provider_service_areas!inner"));
  });

  it("uses a selected area as context rather than re-adding every sibling", async () => {
    const { calls, client } = builderSpy();
    await getProviders({
      filters: { locationKey: "town/juja", area: ["Juja Town"] },
    }, clientForProviders(client));
    const filter = String(calls.find((call) =>
      call.method === "or" &&
      (call.args[1] as { referencedTable?: string } | undefined)?.referencedTable === "provider_service_areas",
    )?.args[0]);
    expect(filter).toContain("Juja Town");
    expect(filter).toContain("Juja");
    expect(filter).not.toContain("Gachororo");
  });
});
