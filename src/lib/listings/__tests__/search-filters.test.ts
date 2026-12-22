import {
  listingAreaFilter,
  listingKeywordFilter,
  listingLocationFilter,
} from "../search-filters";

test("searches all three listing fields for the same case-insensitive substring", () => {
  expect(listingKeywordFilter("walk to shops")).toBe(
    'title.imatch."***=walk to shops",description.imatch."***=walk to shops",area.imatch."***=walk to shops"',
  );
});

test("matches explicit areas literally and includes exact town and hyphenated aliases", () => {
  expect(listingAreaFilter("Ruiru, Annex_*")).toBe(
    'area.imatch."***=Ruiru, Annex_*"',
  );
  const aliases = String.raw`"^(Juja Farm|juja-farm|North\\(Annex\\)|north\\(annex\\))$"`;
  expect(listingLocationFilter(["Juja Farm", "North(Annex)"])).toBe(
    `city.imatch.${aliases},area.imatch.${aliases}`,
  );
});

test("keeps punctuation, wildcards, and PostgREST syntax inside each literal value", () => {
  const keyword = String.raw`50% shade_*(Kasarani),"view"\lane.title.eq.test`;
  const literal = String.raw`"***=50% shade_*(Kasarani),\"view\"\\lane.title.eq.test"`;
  expect(listingKeywordFilter(keyword)).toBe(
    `title.imatch.${literal},description.imatch.${literal},area.imatch.${literal}`,
  );
  expect(listingAreaFilter(keyword)).toBe(`area.imatch.${literal}`);
});
