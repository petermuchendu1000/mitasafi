import { places } from "@/lib/site/places";

export const marketplaceDemandEndpoint = "/api/analytics/demand";
export const demandMarkets = ["services", "rentals"] as const;
export const demandAxes = [
  "area",
  "category",
  "budget",
  "area_category",
] as const;
export const demandOutcomes = ["matches", "no_matches", "unavailable"] as const;

export type DemandMarket = (typeof demandMarkets)[number];
export type DemandAxis = (typeof demandAxes)[number];
export type DemandObservation = {
  market: DemandMarket;
  area: string;
  category: string;
  budget: string;
  outcome: (typeof demandOutcomes)[number];
};

export const demandAreaKeys = [
  "any",
  "other",
  "multiple",
  ...places.map(({ slug }) => slug),
];
export const demandCategoryKeys = {
  services: [
    "any",
    "other",
    "plumbing",
    "electrical",
    "hvac",
    "locksmith",
    "appliance-repair",
    "roofing",
    "glass",
    "cleaning",
    "pest-control",
    "laundry",
    "moving",
    "interior-design",
    "painting",
    "flooring",
    "carpentry",
    "renovation",
    "tech-support",
    "water-services",
    "waste-management",
    "catering",
    "events",
    "childcare",
    "landscaping",
    "security",
    "pet-care",
    "masonry",
    "metalwork",
    "property-maintenance",
    "repairs",
    "interior",
    "utilities",
    "lifestyle",
    "pets",
  ],
  rentals: [
    "any",
    "other",
    "apartment",
    "bedsitter",
    "studio",
    "house",
    "townhouse",
    "villa",
    "maisonette",
  ],
} as const satisfies Record<DemandMarket, readonly string[]>;

const budgetBands = [
  ["under_5k", 0, 5_000, "Up to KES 5,000"],
  ["5k_to_15k", 5_000, 15_000, "KES 5,000–15,000"],
  ["15k_to_30k", 15_000, 30_000, "KES 15,000–30,000"],
  ["30k_to_50k", 30_000, 50_000, "KES 30,000–50,000"],
  ["50k_to_100k", 50_000, 100_000, "KES 50,000–100,000"],
  ["100k_plus", 100_000, null, "KES 100,000+"],
  ["under_20k", 0, 20_000, "Up to KES 20,000"],
  ["20k_to_40k", 20_000, 40_000, "KES 20,000–40,000"],
  ["40k_to_70k", 40_000, 70_000, "KES 40,000–70,000"],
  ["70k_to_100k", 70_000, 100_000, "KES 70,000–100,000"],
  ["100k_to_150k", 100_000, 150_000, "KES 100,000–150,000"],
  ["150k_plus", 150_000, null, "KES 150,000+"],
] as const;
export const demandBudgetKeys = [
  "any",
  "custom",
  ...budgetBands.map(([key]) => key),
];

function normalizedName(value: string) {
  return value.toLowerCase().trim().replace(/[’']/g, "");
}

export function demandArea(placeSlug?: string, areas?: readonly string[]) {
  if (placeSlug && demandAreaKeys.includes(placeSlug)) return placeSlug;
  const names = [...new Set(areas?.map(normalizedName).filter(Boolean))];
  if (!names.length) return "any";
  if (names.length > 1) return "multiple";
  const [name] = names;
  const place =
    places.find(
      (candidate) =>
        normalizedName(candidate.name) === name || candidate.slug === name,
    ) ??
    places.find(
      (candidate) =>
        !candidate.slug.endsWith("-county") &&
        candidate.areas.some((area) => normalizedName(area) === name),
    );
  return place?.slug ?? "other";
}

export function demandCategory(market: DemandMarket, category?: string | null) {
  if (!category) return "any";
  return (demandCategoryKeys[market] as readonly string[]).includes(category)
    ? category
    : "other";
}

export function demandBudget(min?: number | null, max?: number | null) {
  if ((min == null || min === 0) && max == null) return "any";
  return (
    budgetBands.find(
      ([, lower, upper]) => (min ?? 0) === lower && (max ?? null) === upper,
    )?.[0] ?? "custom"
  );
}

export function isDemandBucket(
  market: DemandMarket,
  axis: DemandAxis,
  bucket: string,
): boolean {
  if (axis === "area") return demandAreaKeys.includes(bucket);
  if (axis === "category")
    return (demandCategoryKeys[market] as readonly string[]).includes(bucket);
  if (axis === "budget")
    return (demandBudgetKeys as readonly string[]).includes(bucket);
  const [area, category, extra] = bucket.split(":");
  return (
    extra === undefined &&
    Boolean(area && category) &&
    isDemandBucket(market, "area", area) &&
    isDemandBucket(market, "category", category)
  );
}

export function demandBucketLabel(
  market: DemandMarket,
  axis: DemandAxis,
  bucket: string,
): string {
  if (axis === "area") {
    if (bucket === "any") return "Any location";
    if (bucket === "other") return "Other location";
    if (bucket === "multiple") return "Multiple locations";
    return places.find(({ slug }) => slug === bucket)?.name ?? bucket;
  }
  if (axis === "budget") {
    if (bucket === "any") return "Any budget";
    if (bucket === "custom") return "Custom range";
    return budgetBands.find(([key]) => key === bucket)?.[3] ?? bucket;
  }
  if (axis === "area_category") {
    const [area, category] = bucket.split(":");
    return `${demandBucketLabel(market, "area", area)} · ${demandBucketLabel(market, "category", category)}`;
  }
  if (bucket === "any")
    return market === "rentals" ? "Any home type" : "Any service";
  if (bucket === "other")
    return market === "rentals" ? "Other home type" : "Other service";
  if (bucket === "hvac") return "HVAC";
  return bucket
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
