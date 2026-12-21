import {
  DEFAULT_HOME_JOURNEY_CRITERIA,
  homeJourneyAlertCriteria,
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
    expect(homeJourneyStepError(4, { ...validSale, priceMin: 20, priceMax: 10 })).toMatch(/maximum budget/i);
    const land = { ...validSale, propertyType: "land", bedroomsMin: 2, bedroomsMax: null };
    expect(homeJourneyStepError(5, land)).toMatch(/do not apply/i);
  });

  it("projects intent into alert identity", () => {
    expect(homeJourneyAlertCriteria(validSale).intent).toBe("sale");
    expect(homeJourneyAlertCriteria(validSale).priceMax).toBe(12_000_000_000);
  });

  it("does not treat an empty initial location as a valid final search", () => {
    expect(homeJourneyStepError(3, DEFAULT_HOME_JOURNEY_CRITERIA)).toMatch(/choose a town/i);
  });
});
