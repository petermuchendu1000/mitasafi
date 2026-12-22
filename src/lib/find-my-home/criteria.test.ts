import {
  DEFAULT_HOME_JOURNEY_CRITERIA,
  homeJourneyAlertCriteria,
  homeJourneyCriteriaSchema,
  homeJourneySearchParams,
  homeJourneyStepError,
  parseHomeJourneySearchParams,
} from "./criteria";

const validSale = {
  ...DEFAULT_HOME_JOURNEY_CRITERIA,
  intent: "sale" as const,
  propertyType: "house",
  location: "nairobi",
  area: "Kilimani",
  priceMin: 8_000_000_000,
  priceMax: 12_000_000_000,
  bedroomsMin: 3,
  bedroomsMax: 4,
  timeline: "1-3-months" as const,
};

describe("find my home criteria", () => {
  it("round-trips a sale search without losing its intent or large budget", () => {
    const params = homeJourneySearchParams(validSale);
    expect(params.get("currency")).toBe("KES");
    expect(params.get("residential")).toBe("1");
    const parsed = parseHomeJourneySearchParams(params);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).toEqual(validSale);
  });

  it("rejects a reversed budget and a bedroom filter on land", () => {
    expect(homeJourneyStepError(3, { ...validSale, priceMin: 20, priceMax: 10 })).toMatch(/maximum budget/i);
    const land = { ...validSale, propertyType: "land", bedroomsMin: 2, bedroomsMax: null };
    expect(homeJourneyStepError(4, land)).toMatch(/do not apply/i);
  });

  it("projects intent into alert identity", () => {
    expect(homeJourneyAlertCriteria(validSale).intent).toBe("sale");
    expect(homeJourneyAlertCriteria(validSale).priceMax).toBe(12_000_000_000);
  });

  it("does not treat an empty initial location as a valid final search", () => {
    expect(homeJourneyStepError(2, DEFAULT_HOME_JOURNEY_CRITERIA)).toMatch(/choose a town/i);
  });

  it("accepts an arbitrary typed neighbourhood instead of requiring a directory exact match", () => {
    const parsed = parseHomeJourneySearchParams(new URLSearchParams({
      intent: "rent",
      rental: "any",
      location: "nairobi",
      area: "A newly named estate",
    }));
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.area).toBe("A newly named estate");
  });

  it("keeps legacy direct property-type links valid", () => {
    const parsed = parseHomeJourneySearchParams(new URLSearchParams({
      intent: "rent",
      type: "apartment",
      location: "nairobi",
    }));
    expect(parsed.success).toBe(true);
  });

  it("uses real bedroom filters for bedroom-led rental choices without inventing a property type", () => {
    const criteria = {
      ...DEFAULT_HOME_JOURNEY_CRITERIA,
      intent: "rent" as const,
      rentalOption: "two_bedroom",
      propertyType: "",
      location: "nairobi",
      bedroomsMin: 2,
      bedroomsMax: 2,
    };
    expect(homeJourneyCriteriaSchema.safeParse(criteria).success).toBe(true);
    expect(homeJourneyAlertCriteria(criteria).propertyTypes).toBeUndefined();
    expect(homeJourneyAlertCriteria(criteria).bedroomsMin).toBe(2);
    expect(homeJourneyAlertCriteria(criteria).bedroomsMax).toBe(2);
    const parsed = parseHomeJourneySearchParams(homeJourneySearchParams(criteria));
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).toEqual(criteria);
  });

  it("labels single rooms and short stays as assisted without mapping them to another listing type", () => {
    for (const rentalOption of ["single_room", "short_stay"]) {
      const criteria = {
        ...DEFAULT_HOME_JOURNEY_CRITERIA,
        rentalOption,
        propertyType: "",
        location: "nairobi",
      };
      expect(homeJourneyCriteriaSchema.safeParse(criteria).success).toBe(true);
      expect(homeJourneyAlertCriteria(criteria).propertyTypes).toBeUndefined();
    }
  });

  it("does not let a bedroom-led choice contradict its actual filters", () => {
    const criteria = {
      ...DEFAULT_HOME_JOURNEY_CRITERIA,
      intent: "rent" as const,
      rentalOption: "two_bedroom",
      propertyType: "",
      location: "nairobi",
      bedroomsMin: 3,
      bedroomsMax: 3,
    };
    expect(homeJourneyCriteriaSchema.safeParse(criteria).success).toBe(false);
    expect(homeJourneyStepError(4, criteria)).toMatch(/Any rental home/);
  });

  it("caps journey bedrooms at 6", () => {
    const criteria = { ...validSale, bedroomsMax: 7 };
    expect(homeJourneyCriteriaSchema.safeParse(criteria).success).toBe(false);
    expect(homeJourneyStepError(4, criteria)).toMatch(/between 0 and 6/i);
    expect(homeJourneyStepError(4, { ...validSale, bedroomsMax: 6 })).toBeNull();
  });
});
