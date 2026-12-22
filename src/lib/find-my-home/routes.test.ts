import {
  homeJourneyQuery,
  legacyHomeJourneyRedirect,
  parseHomeJourneyRouteParams,
} from "./routes";

function fullParams(intent: "rent" | "sale", type: string) {
  return new URLSearchParams({
    intent,
    type,
    location: "nairobi",
    area: "Kilimani",
    minPrice: intent === "rent" ? "20000" : "8000000",
    maxPrice: intent === "rent" ? "50000" : "12000000",
    timeline: "1-3-months",
    ...(type === "land" ? {} : { bedroomsMin: "1", bedroomsMax: "3" }),
  });
}

describe("separate Find My Home routes", () => {
  it("redirects legacy rent and sale links without dropping their query", () => {
    const rent = fullParams("rent", "apartment");
    const sale = fullParams("sale", "house");
    expect(legacyHomeJourneyRedirect(rent)).toBe(`/find-my-home/rent?${rent.toString()}`);
    expect(legacyHomeJourneyRedirect(sale)).toBe(`/find-my-home/buy?${sale.toString()}`);
    expect(legacyHomeJourneyRedirect(new URLSearchParams("location=nairobi"))).toBeNull();
  });

  it("preserves repeated query values when reading Next.js search params", () => {
    const query = homeJourneyQuery({ intent: "sale", area: ["Kilimani", "Lavington"], empty: "" });
    expect(query.getAll("area")).toEqual(["Kilimani", "Lavington"]);
    expect(query.has("empty")).toBe(false);
  });

  it("forces the route intent instead of trusting a conflicting query", () => {
    const params = fullParams("sale", "house");
    const rent = parseHomeJourneyRouteParams(params, "rent");
    expect(rent?.intent).toBe("rent");
    expect(rent?.propertyType).toBe("house");
    const buy = parseHomeJourneyRouteParams(fullParams("rent", "house"), "buy");
    expect(buy?.intent).toBe("sale");
    expect(buy?.availableNow).toBe(false);
  });

  it("does not accept land criteria on the rental route", () => {
    expect(parseHomeJourneyRouteParams(fullParams("sale", "land"), "rent")).toBeUndefined();
    const land = parseHomeJourneyRouteParams(fullParams("sale", "land"), "buy");
    expect(land).toMatchObject({ intent: "sale", propertyType: "land", bedroomsMin: null, bedroomsMax: null });
  });
});
