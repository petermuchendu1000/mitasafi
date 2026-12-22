import { homeJourneyLeadSchema } from "./lead";

const searchLead = {
  lead_type: "search",
  intent: "rent",
  name: "Faith Susan",
  email: "faith@example.com",
  criteria: { intent: "rent", bedroomsMin: 1, bedroomsMax: 6 },
};

describe("search lead bedroom validation", () => {
  it("accepts the shared 0 to 6 range", () => {
    expect(homeJourneyLeadSchema.safeParse(searchLead).success).toBe(true);
    expect(homeJourneyLeadSchema.safeParse({
      ...searchLead,
      criteria: { intent: "rent", bedroomsMin: 0, bedroomsMax: 0 },
    }).success).toBe(true);
  });

  it("rejects excessive and reversed bedroom filters", () => {
    expect(homeJourneyLeadSchema.safeParse({
      ...searchLead,
      criteria: { intent: "rent", bedroomsMax: 10000 },
    }).success).toBe(false);
    expect(homeJourneyLeadSchema.safeParse({
      ...searchLead,
      criteria: { intent: "rent", bedroomsMin: 6, bedroomsMax: 2 },
    }).success).toBe(false);
  });

  it("does not apply search-filter rules to a property enquiry about one listing", () => {
    const result = homeJourneyLeadSchema.safeParse({
      lead_type: "property",
      intent: "sale",
      listing_id: "a0000000-0000-4000-a000-000000000001",
      name: "Faith Susan",
      email: "faith@example.com",
      criteria: { bedroomsMax: 10000 },
    });
    expect(result.success).toBe(true);
  });
});
