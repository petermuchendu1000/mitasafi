import {
  isResidentialLand,
  listingPrice,
  listingPriceColumn,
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
});
