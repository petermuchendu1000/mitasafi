import {
  isResidentialLand,
  listingPrice,
  listingPriceColumn,
  listingRentedStatusLabel,
  listingShareDescription,
  listingSize,
  normalizeListingIntent,
} from "../intent";

describe("listing intent", () => {
  it("keeps legacy and unknown values on the rental path", () => {
    expect(normalizeListingIntent(undefined)).toBe("rent");
    expect(normalizeListingIntent("unexpected")).toBe("rent");
    expect(listingPriceColumn(undefined)).toBe("rent_amount");
    expect(listingPrice({ rent_amount: 45000, sale_price: 9000000 })).toBe(45000);
  });

  it("uses sale pricing without treating a missing draft price as zero", () => {
    expect(listingPriceColumn("sale")).toBe("sale_price");
    expect(
      listingPrice({ intent: "sale", rent_amount: 0, sale_price: 9000000 }),
    ).toBe(9000000);
    expect(
      listingPrice({ intent: "sale", rent_amount: 0, sale_price: null }),
    ).toBeNull();
  });

  it("distinguishes residential land from commercial land", () => {
    expect(
      isResidentialLand({ property_type: "land", listing_category: "residential" }),
    ).toBe(true);
    expect(
      isResidentialLand({ property_type: "land", listing_category: "commercial" }),
    ).toBe(false);
    expect(isResidentialLand({ property_type: "house" })).toBe(false);
  });

  it("preserves the selected land size unit and supports legacy plot columns", () => {
    expect(
      listingSize({
        property_type: "land",
        listing_category: "residential",
        size_sqft: 6000,
        size_unit: "sqft",
      }),
    ).toEqual({ value: 6000, unit: "sq ft" });
    expect(
      listingSize({
        property_type: "land",
        listing_category: "residential",
        size_sqft: 450,
        size_unit: "sqm",
      }),
    ).toEqual({ value: 450, unit: "m²" });
    expect(
      listingSize({
        property_type: "land",
        listing_category: "residential",
        size_sqm: 375,
      }),
    ).toEqual({ value: 375, unit: "m²" });
    expect(
      listingSize({
        property_type: "land",
        listing_category: "residential",
        plot_size_acres: 0.25,
        size_sqft: 6000,
        size_unit: "sqft",
      }),
    ).toEqual({ value: 6000, unit: "sq ft" });
    expect(
      listingSize({
        property_type: "land",
        listing_category: "residential",
        plot_size_acres: 0.25,
      }),
    ).toEqual({ value: 0.25, unit: "acres" });
  });

  it("uses the same size adapter for ordinary homes and rejects empty sizes", () => {
    expect(
      listingSize({ property_type: "house", size_sqft: 1200, size_unit: "sqft" }),
    ).toEqual({ value: 1200, unit: "sq ft" });
    expect(
      listingSize({ property_type: "land", size_sqft: 0, size_sqm: null }),
    ).toBeNull();
  });

  it("writes sale, rental, and land share text without zero-bedroom wording", () => {
    expect(
      listingShareDescription({
        intent: "sale",
        property_type: "land",
        listing_category: "residential",
        bedrooms: 0,
        area: "Kajiado",
      }),
    ).toBe("residential land for sale in Kajiado");
    expect(
      listingShareDescription({
        property_type: "house",
        bedrooms: 2,
        area: "Kilimani",
      }),
    ).toBe("2 bed house for rent in Kilimani");
    expect(
      listingShareDescription({
        intent: "sale",
        property_type: "apartment",
        bedrooms: 0,
        area: "Nairobi",
      }),
    ).toBe("apartment for sale in Nairobi");
  });

  it("never labels an explicitly sale listing as rented", () => {
    expect(listingRentedStatusLabel("sale")).toBe("Unavailable");
    expect(listingRentedStatusLabel("rent")).toBe("Rented");
    expect(listingRentedStatusLabel(undefined)).toBe("Rented");
  });
});
