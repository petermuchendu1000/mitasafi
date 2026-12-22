import { z } from "zod";
import {
  MAX_LISTING_SALE_PRICE,
  type ListingIntent,
} from "@/lib/listings/intent";
import {
  isValidSearchBedrooms,
  MAX_SEARCH_BEDROOMS,
} from "@/lib/listings/search-bedrooms";
import type { SearchCriteria } from "@/lib/search/criteria-hash";
import { findPlace } from "@/lib/site/places";

export const HOME_JOURNEY_TIMELINES = [
  "asap",
  "1-3-months",
  "3-6-months",
  "exploring",
] as const;

export const HOME_JOURNEY_PROPERTY_TYPES = [
  { value: "apartment", label: "Apartment", intents: ["rent", "sale"] },
  { value: "bedsitter", label: "Bedsitter", intents: ["rent"] },
  { value: "studio", label: "Studio", intents: ["rent", "sale"] },
  { value: "house", label: "House", intents: ["rent", "sale"] },
  { value: "townhouse", label: "Townhouse", intents: ["rent", "sale"] },
  { value: "maisonette", label: "Maisonette", intents: ["rent", "sale"] },
  { value: "villa", label: "Villa", intents: ["rent", "sale"] },
  { value: "land", label: "Land", intents: ["sale"] },
] as const;

export interface HomeJourneyRentalOption {
  value: string;
  label: string;
  /** Empty means no property-type filter, not a silent mapping to another type. */
  propertyType: string;
  bedroomsMin?: number;
  bedroomsMax?: number;
  assisted?: boolean;
}

/**
 * Rental choices describe how people actually search. Bedroom-led choices use
 * the real bedroom filter without pretending that every home is an apartment.
 * Single rooms and short stays stay team-assisted because listings has no
 * honest direct property-type filter for them.
 */
export const HOME_JOURNEY_RENTAL_OPTIONS: readonly HomeJourneyRentalOption[] = [
  { value: "single_room", label: "Single room", propertyType: "", assisted: true },
  { value: "bedsitter", label: "Bedsitter", propertyType: "bedsitter" },
  { value: "studio", label: "Studio", propertyType: "studio" },
  { value: "one_bedroom", label: "1-bedroom home", propertyType: "", bedroomsMin: 1, bedroomsMax: 1 },
  { value: "two_bedroom", label: "2-bedroom home", propertyType: "", bedroomsMin: 2, bedroomsMax: 2 },
  { value: "three_bedroom", label: "3-bedroom home", propertyType: "", bedroomsMin: 3, bedroomsMax: 3 },
  { value: "apartment", label: "Apartment", propertyType: "apartment" },
  { value: "house", label: "House", propertyType: "house" },
  { value: "townhouse", label: "Townhouse", propertyType: "townhouse" },
  { value: "maisonette", label: "Maisonette", propertyType: "maisonette" },
  { value: "villa", label: "Villa", propertyType: "villa" },
  { value: "short_stay", label: "Airbnb / short stay", propertyType: "", assisted: true },
  { value: "any", label: "Any rental home", propertyType: "" },
];

export const MAX_HOME_JOURNEY_PRICE = MAX_LISTING_SALE_PRICE;

const optionalPrice = z.number().int().min(0).max(MAX_HOME_JOURNEY_PRICE).nullable();
const optionalBedrooms = z.number().int().min(0).max(MAX_SEARCH_BEDROOMS).nullable();
const propertyTypeValues = HOME_JOURNEY_PROPERTY_TYPES.map(({ value }) => value);

export function findHomeJourneyRentalOption(value: string | undefined) {
  return HOME_JOURNEY_RENTAL_OPTIONS.find((option) => option.value === value);
}

interface PropertySelection {
  intent: "rent" | "sale";
  propertyType: string;
  rentalOption: string;
}

interface RentalBedroomSelection {
  intent: "rent" | "sale";
  rentalOption: string;
  bedroomsMin: number | null;
  bedroomsMax: number | null;
}

function rentalBedroomSelectionError(
  criteria: RentalBedroomSelection,
): string | null {
  if (criteria.intent !== "rent") return null;
  const option = findHomeJourneyRentalOption(criteria.rentalOption);
  if (option?.bedroomsMin === undefined) return null;
  return criteria.bedroomsMin === option.bedroomsMin &&
    criteria.bedroomsMax === (option.bedroomsMax ?? null)
    ? null
    : "Choose Any rental home to use a custom bedroom range.";
}

function propertySelectionError(criteria: PropertySelection): string | null {
  if (criteria.intent === "sale") {
    if (criteria.rentalOption) return "Rental options do not apply to a purchase.";
    const allowed = HOME_JOURNEY_PROPERTY_TYPES.some(
      (type) =>
        type.value === criteria.propertyType &&
        (type.intents as readonly string[]).includes("sale"),
    );
    return allowed ? null : "Choose a property type to buy.";
  }

  if (criteria.rentalOption) {
    const option = findHomeJourneyRentalOption(criteria.rentalOption);
    if (!option) return "Choose a valid rental option.";
    return criteria.propertyType === option.propertyType
      ? null
      : "Choose a valid rental option.";
  }

  // Direct property-type URLs from the earlier journey remain valid.
  const allowed = HOME_JOURNEY_PROPERTY_TYPES.some(
    (type) =>
      type.value === criteria.propertyType &&
      (type.intents as readonly string[]).includes("rent"),
  );
  return allowed ? null : "Choose a rental option.";
}

export const homeJourneyCriteriaSchema = z
  .object({
    intent: z.enum(["rent", "sale"]).default("rent"),
    rentalOption: z.string().trim().max(50).default(""),
    propertyType: z.string().trim().max(50).default(""),
    location: z.string().trim().max(80).default(""),
    area: z.string().trim().max(100).default(""),
    priceMin: optionalPrice.default(null),
    priceMax: optionalPrice.default(null),
    bedroomsMin: optionalBedrooms.default(null),
    bedroomsMax: optionalBedrooms.default(null),
    timeline: z.enum(HOME_JOURNEY_TIMELINES).default("exploring"),
    verifiedOnly: z.boolean().default(false),
    availableNow: z.boolean().default(false),
    hasTour: z.boolean().default(false),
  })
  .superRefine((criteria, context) => {
    const selectionError = propertySelectionError(criteria);
    if (selectionError) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["propertyType"],
        message: selectionError,
      });
    }
    const bedroomSelectionError = rentalBedroomSelectionError(criteria);
    if (bedroomSelectionError) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["bedroomsMin"],
        message: bedroomSelectionError,
      });
    }
    if (!findPlace(criteria.location)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["location"],
        message: "Choose a supported town or area.",
      });
    }
    if (criteria.priceMin !== null && criteria.priceMax !== null && criteria.priceMin > criteria.priceMax) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["priceMax"],
        message: "Maximum budget must be at least the minimum budget.",
      });
    }
    if (criteria.priceMax === 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["priceMax"],
        message: "Maximum budget must be greater than zero.",
      });
    }
    if (criteria.bedroomsMin !== null && criteria.bedroomsMax !== null && criteria.bedroomsMin > criteria.bedroomsMax) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["bedroomsMax"],
        message: "Maximum bedrooms must be at least the minimum bedrooms.",
      });
    }
    if (criteria.propertyType === "land" && (criteria.bedroomsMin !== null || criteria.bedroomsMax !== null)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["bedroomsMin"],
        message: "Bedrooms do not apply to land.",
      });
    }
  });

export type HomeJourneyCriteria = z.infer<typeof homeJourneyCriteriaSchema>;

export const DEFAULT_HOME_JOURNEY_CRITERIA: HomeJourneyCriteria = {
  intent: "rent",
  rentalOption: "",
  propertyType: "",
  location: "",
  area: "",
  priceMin: null,
  priceMax: null,
  bedroomsMin: null,
  bedroomsMax: null,
  timeline: "exploring",
  verifiedOnly: false,
  availableNow: false,
  hasTour: false,
};

export function homeJourneyStepError(step: number, criteria: HomeJourneyCriteria): string | null {
  if (step === 1) return propertySelectionError(criteria);
  if (step === 2 && !findPlace(criteria.location)) return "Choose a town or area.";
  if (step === 3) {
    if (
      [criteria.priceMin, criteria.priceMax].some(
        (price) =>
          price !== null &&
          (!Number.isSafeInteger(price) || price < 0 || price > MAX_HOME_JOURNEY_PRICE),
      )
    ) {
      return "Enter a valid budget within the supported range.";
    }
    if (criteria.priceMax === 0) return "Maximum budget must be greater than zero.";
    if (criteria.priceMin !== null && criteria.priceMax !== null && criteria.priceMin > criteria.priceMax) {
      return "Maximum budget must be at least the minimum budget.";
    }
  }
  if (step === 4) {
    if (
      [criteria.bedroomsMin, criteria.bedroomsMax].some(
        (bedrooms) => bedrooms !== null && !isValidSearchBedrooms(bedrooms),
      )
    ) {
      return `Enter a bedroom count between 0 and ${MAX_SEARCH_BEDROOMS}.`;
    }
    if (criteria.propertyType === "land" && (criteria.bedroomsMin !== null || criteria.bedroomsMax !== null)) {
      return "Bedrooms do not apply to land.";
    }
    if (criteria.bedroomsMin !== null && criteria.bedroomsMax !== null && criteria.bedroomsMin > criteria.bedroomsMax) {
      return "Choose a valid bedroom range.";
    }
    return rentalBedroomSelectionError(criteria);
  }
  if (step === 5 && !HOME_JOURNEY_TIMELINES.includes(criteria.timeline)) return "Choose your timeline.";
  if (step === 6 && !homeJourneyCriteriaSchema.safeParse(criteria).success) return "Review your choices before searching.";
  return null;
}

function queryNumber(params: URLSearchParams, key: string): number | null {
  const value = params.get(key);
  if (value === null || value.trim() === "") return null;
  return Number(value);
}

export function parseHomeJourneySearchParams(params: URLSearchParams) {
  return homeJourneyCriteriaSchema.safeParse({
    intent: params.get("intent") ?? "rent",
    rentalOption: params.get("rental") ?? "",
    propertyType: params.get("type") ?? "",
    location: params.get("location") ?? "",
    area: params.get("area") ?? "",
    priceMin: queryNumber(params, "minPrice"),
    priceMax: queryNumber(params, "maxPrice"),
    bedroomsMin: queryNumber(params, "bedroomsMin"),
    bedroomsMax: queryNumber(params, "bedroomsMax"),
    timeline: params.get("timeline") ?? "exploring",
    verifiedOnly: params.get("verified") === "true",
    availableNow: params.get("available") === "true",
    hasTour: params.get("tour") === "true",
  });
}

export function homeJourneySearchParams(criteria: HomeJourneyCriteria): URLSearchParams {
  const params = new URLSearchParams({
    intent: criteria.intent,
    location: criteria.location,
    timeline: criteria.timeline,
    currency: "KES",
    residential: "1",
  });
  if (criteria.intent === "rent" && criteria.rentalOption) {
    params.set("rental", criteria.rentalOption);
  }
  if (criteria.propertyType) params.set("type", criteria.propertyType);
  if (criteria.area) params.set("area", criteria.area);
  if (criteria.priceMin !== null) params.set("minPrice", String(criteria.priceMin));
  if (criteria.priceMax !== null) params.set("maxPrice", String(criteria.priceMax));
  if (criteria.bedroomsMin !== null) params.set("bedroomsMin", String(criteria.bedroomsMin));
  if (criteria.bedroomsMax !== null) params.set("bedroomsMax", String(criteria.bedroomsMax));
  if (criteria.verifiedOnly) params.set("verified", "true");
  if (criteria.availableNow) params.set("available", "true");
  if (criteria.hasTour) params.set("tour", "true");
  return params;
}

export function homeJourneyAlertCriteria(criteria: HomeJourneyCriteria): SearchCriteria {
  return {
    intent: criteria.intent,
    propertyTypes: criteria.propertyType ? [criteria.propertyType] : undefined,
    bedroomsMin: criteria.bedroomsMin ?? undefined,
    bedroomsMax: criteria.bedroomsMax ?? undefined,
    priceMin: criteria.priceMin ?? undefined,
    priceMax: criteria.priceMax ?? undefined,
    verifiedOnly: criteria.verifiedOnly,
    availableNow: criteria.availableNow,
    hasTour: criteria.hasTour,
    areas: criteria.area ? [criteria.area] : undefined,
    browseFilters: {
      location: criteria.location,
      ...(criteria.area ? { area: criteria.area } : {}),
      currency: "KES",
      residential: true,
    },
  };
}

export function homeJourneyIntentLabel(intent: ListingIntent): string {
  return intent === "sale" ? "Buy" : "Rent";
}

export const HOME_JOURNEY_PROPERTY_TYPE_VALUES = propertyTypeValues;
