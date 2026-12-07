import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  demandArea,
  demandAreaKeys,
  demandBudget,
  demandBudgetKeys,
  demandBucketLabel,
  demandCategory,
  demandCategoryKeys,
  isDemandBucket,
} from "./demand";

test("maps recognized places and structured results into public reporting codes", () => {
  expect(demandArea("juja")).toBe("juja");
  expect(demandArea(undefined, [" Kamakis "])).toBe("ruiru");
  expect(demandArea(undefined, ["Kitengela", "Ngong"])).toBe("multiple");
  expect(demandArea(undefined, ["Unlisted address, number 19"])).toBe("other");
  expect(demandArea()).toBe("any");
  expect(demandCategory("rentals", "plumbing")).toBe("other");
  expect(demandCategory("services", "plumbing")).toBe("plumbing");
  expect(demandCategory("services", "42-secret-command")).toBe("other");
});

test("uses only recognized budget bands and paired categories", () => {
  expect(demandBudget(undefined, 20_000)).toBe("under_20k");
  expect(demandBudget(5_000, 15_000)).toBe("5k_to_15k");
  expect(demandBudget(7_940, 18_123)).toBe("custom");
  expect(demandBudget(null, null)).toBe("any");
  expect(isDemandBucket("services", "area_category", "juja:plumbing")).toBe(
    true,
  );
  expect(isDemandBucket("rentals", "area_category", "juja:plumbing")).toBe(
    false,
  );
  expect(
    isDemandBucket("rentals", "area_category", "juja:bedsitter:extra"),
  ).toBe(false);
  expect(demandBucketLabel("rentals", "area_category", "juja:bedsitter")).toBe(
    "Juja · Bedsitter",
  );
});

test("keeps the intake and database vocabularies in sync", () => {
  const sql = readFileSync(
    resolve(
      process.cwd(),
      "supabase/migrations/20261208101900_marketplace_demand.sql",
    ),
    "utf8",
  );

  function codes(pattern: RegExp) {
    const parts = sql.match(pattern)?.[1] ?? "";
    return Array.from(parts.matchAll(/'([^']+)'/g), (match) => match[1]).sort();
  }

  expect(codes(/SELECT area IN \(([^)]+)\)/)).toEqual(
    [...demandAreaKeys].sort(),
  );
  for (const market of ["rentals", "services"] as const) {
    expect(
      codes(new RegExp(`WHEN '${market}' THEN category IN \\(([^)]+)\\)`)),
    ).toEqual([...demandCategoryKeys[market]].sort());
  }
  expect(codes(/WHEN 'budget' THEN p_bucket IN \(([^)]+)\)/)).toEqual(
    [...demandBudgetKeys].sort(),
  );
});
