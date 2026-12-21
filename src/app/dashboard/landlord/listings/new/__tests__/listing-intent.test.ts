import {
  isValidSalePrice,
  listingIntentError,
  MAX_LISTING_SALE_PRICE,
  normalizePropertyFormData,
  normalizedListingIntent,
} from "../listing-intent";
import { validateResidentialStep } from "../residential-required-fields-config";
import { DEFAULT_FORM_DATA, type PropertyFormData } from "../types";

function form(overrides: Partial<PropertyFormData> = {}): PropertyFormData {
  return {
    ...DEFAULT_FORM_DATA,
    propertyType: "house",
    ...overrides,
  };
}

describe("listing intent normalization", () => {
  it("keeps commercial listings rent-only", () => {
    const normalized = normalizePropertyFormData(
      form({
        listingCategory: "commercial",
        intent: "sale",
        salePrice: 5_000_000,
      }),
    );

    expect(normalized.intent).toBe("rent");
    expect(normalized.salePrice).toBeNull();
    expect(normalizedListingIntent(normalized)).toBe("rent");
  });

  it("clears rental pricing and policy fields from a sale", () => {
    const normalized = normalizePropertyFormData(
      form({
        intent: "sale",
        salePrice: 8_500_000,
        rentAmount: 100_000,
        rentNegotiable: true,
        depositMonths: 2,
        depositAmount: 200_000,
        serviceCharge: 5_000,
        paymentMethods: ["mpesa"],
        availableFrom: "2027-01-01",
        rentIncludes: ["water"],
      }),
    );

    expect(normalized).toMatchObject({
      intent: "sale",
      salePrice: 8_500_000,
      rentAmount: null,
      currency: "KES",
      rentNegotiable: false,
      depositMonths: 0,
      depositAmount: null,
      serviceCharge: null,
      minLeaseMonths: 0,
      paymentMethods: [],
      availableFrom: null,
      rentIncludes: [],
    });
  });

  it("normalizes land without erasing valid land features on draft load", () => {
    const normalized = normalizePropertyFormData(
      form({
        intent: "sale",
        propertyType: "land",
        bedrooms: 4,
        bathrooms: 3,
        floorLevel: "2",
        totalFloors: 5,
        yearBuilt: 2020,
        condition: "good",
        furnishing: "fully_furnished",
        parking: "garage",
        parkingSpaces: 2,
        amenities: ["road_access", "gym", "title_deed_available"],
      }),
    );

    expect(normalized).toMatchObject({
      propertyType: "land",
      bedrooms: 0,
      bathrooms: 0,
      floorLevel: "",
      totalFloors: null,
      yearBuilt: null,
      condition: null,
      furnishing: "unfurnished",
      parking: "none",
      parkingSpaces: 0,
      amenities: ["road_access", "title_deed_available"],
    });
  });

  it("does not allow land or bedsitter combinations to bypass validation", () => {
    expect(
      listingIntentError(
        form({ intent: "rent", propertyType: "land" }),
        false,
      ),
    ).toMatch(/land must be listed for sale/i);
    expect(
      listingIntentError(
        form({ intent: "sale", propertyType: "bedsitter" }),
        false,
      ),
    ).toMatch(/bedsitters.*rent only/i);
  });
});

describe("sale price boundaries", () => {
  it.each([1, 8_500_000, MAX_LISTING_SALE_PRICE])(
    "accepts whole positive price %s",
    (price) => {
      expect(isValidSalePrice(price)).toBe(true);
    },
  );

  it.each([
    null,
    undefined,
    0,
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    MAX_LISTING_SALE_PRICE + 1,
  ])("rejects invalid price %s", (price) => {
    expect(isValidSalePrice(price)).toBe(false);
  });

  it("requires a price only when publishing", () => {
    const draft = form({ intent: "sale", salePrice: null });
    expect(listingIntentError(draft, false)).toBeNull();
    expect(listingIntentError(draft, true)).toMatch(/sale price/i);
  });
});

describe("intent-aware residential step validation", () => {
  it("requires sale price instead of rent and rental fields for a sale", () => {
    const errors = validateResidentialStep(
      6,
      form({
        intent: "sale",
        salePrice: 8_500_000,
        rentAmount: null,
        availableFrom: null,
        paymentMethods: [],
        depositMonths: 0,
      }),
    );

    expect(errors).toEqual({});
  });

  it("does not apply sale-price validation to a rental", () => {
    const errors = validateResidentialStep(
      6,
      form({
        intent: "rent",
        salePrice: null,
        rentAmount: 85_000,
        availableFrom: "2027-01-01",
        paymentMethods: ["mpesa"],
        depositMonths: 2,
      }),
    );

    expect(errors).not.toHaveProperty("salePrice");
    expect(errors).toEqual({});
  });

  it("validates sale price again at review and enforces the sale title limit", () => {
    const errors = validateResidentialStep(
      7,
      form({
        intent: "sale",
        salePrice: null,
        title: "A".repeat(61),
        description: "A".repeat(50),
      }),
    );

    expect(errors).toHaveProperty("salePrice");
    expect(errors).toHaveProperty("title");
    expect(errors).not.toHaveProperty("description");
  });
});
