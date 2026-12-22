import { towns } from "@/lib/site/places";
import { NEIGHBOURHOODS_BY_TOWN, neighbourhoodSuggestions } from "./neighbourhoods";

describe("neighbourhood suggestions", () => {
  it("covers every journey town with unique, usable suggestions", () => {
    expect(Object.keys(NEIGHBOURHOODS_BY_TOWN).sort()).toEqual(
      towns.map((town) => town.slug).sort(),
    );
    for (const town of towns) {
      const areas = neighbourhoodSuggestions(town.slug);
      expect(areas.length).toBeGreaterThan(0);
      expect(new Set(areas.map((area) => area.toLocaleLowerCase())).size).toBe(areas.length);
      for (const area of areas) {
        expect(area.trim()).toBe(area);
        expect(area.length).toBeGreaterThan(0);
        expect(area.length).toBeLessThanOrEqual(100);
      }
    }
  });

  it("includes established local names and scoped cross-boundary areas", () => {
    expect(neighbourhoodSuggestions("nairobi")).toEqual(
      expect.arrayContaining(["Kilimani", "Kasarani Mwiki", "Utawala", "Kamulu"]),
    );
    expect(neighbourhoodSuggestions("ruiru")).toContain("Githurai Mwiki");
    expect(neighbourhoodSuggestions("athi-river")).toContain("Utawala");
    expect(neighbourhoodSuggestions("ongata-rongai")).toContain("Gataka");
    expect(neighbourhoodSuggestions("ngong")).not.toContain("Gataka");
    expect(neighbourhoodSuggestions("kangundo")).not.toContain("Kamulu");
    expect(neighbourhoodSuggestions("ukunda")).toContain("Diani");
  });

  it("returns no directory suggestions for an unknown place without blocking typed input", () => {
    expect(neighbourhoodSuggestions("unknown-town")).toEqual([]);
  });
});
