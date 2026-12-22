import {
  MAX_SEARCH_BEDROOMS,
  normalizeBedroomInput,
  parseSearchBedroomRange,
  parseSearchBedrooms,
} from "./search-bedrooms";

describe("search bedroom limits", () => {
  it("uses one maximum of 6", () => {
    expect(MAX_SEARCH_BEDROOMS).toBe(6);
    expect(parseSearchBedrooms("6")).toBe(6);
    expect(parseSearchBedrooms("7")).toBeUndefined();
    expect(parseSearchBedrooms("10000")).toBeUndefined();
    expect(parseSearchBedrooms("1.5")).toBeUndefined();
    expect(parseSearchBedrooms(6)).toBe(6);
    expect(parseSearchBedrooms(7)).toBeUndefined();
  });

  it("clamps pasted journey input instead of storing an excessive filter", () => {
    expect(normalizeBedroomInput("10000")).toBe(6);
    expect(normalizeBedroomInput("-2")).toBe(0);
    expect(normalizeBedroomInput("2.9")).toBe(2);
    expect(normalizeBedroomInput("")).toBeNull();
  });

  it("resolves property URL filters without accepting values above 6", () => {
    expect(parseSearchBedroomRange({ bedroomsMin: "6", bedroomsMax: "6" })).toEqual({
      minBedrooms: 6,
      maxBedrooms: 6,
    });
    expect(parseSearchBedroomRange({ bedroomsMin: "7", bedroomsMax: "10000" })).toEqual({
      minBedrooms: undefined,
      maxBedrooms: undefined,
    });
    expect(parseSearchBedroomRange({ bedrooms: "6" })).toEqual({
      minBedrooms: 6,
      maxBedrooms: 6,
    });
  });

  it("keeps legacy minimum filters bounded and makes 6 an exact maximum choice", () => {
    expect(parseSearchBedroomRange({ beds: "5" })).toEqual({
      minBedrooms: 5,
      maxBedrooms: undefined,
    });
    expect(parseSearchBedroomRange({ beds: "6" })).toEqual({
      minBedrooms: 6,
      maxBedrooms: 6,
    });
    expect(parseSearchBedroomRange({ beds: "10000" })).toEqual({
      minBedrooms: undefined,
      maxBedrooms: undefined,
    });
  });
});
