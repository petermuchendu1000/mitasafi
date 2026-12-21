import { z } from "zod";
import {
  MAX_LISTING_SALE_PRICE,
  type ListingIntent,
} from "@/lib/listings/intent";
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

export const MAX_HOME_JOURNEY_PRICE = MAX_LISTING_SALE_PRICE;

const optionalPrice = z.number().int().min(0).max(MAX_HOME_JOURNEY_PRICE).nullable();
const optionalBedrooms = z.number().int().min(0).max(20).nullable();
const propertyTypeValues = HOME_JOURNEY_PROPERTY_TYPES.map(({ value }) => value);

export const homeJourneyCriteriaSchema = z
  .object({
    intent: z.enum(["rent", "sale"]).default("rent"),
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
    const allowedType = HOME_JOURNEY_PROPERTY_TYPES.find(
      (type) =>
        type.value === criteria.propertyType &&
        (type.intents as readonly string[]).includes(criteria.intent),
    );
    if (!allowedType) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["propertyType"],
        message: "Choose a property type available for this intent.",
      });
    }
    const place = findPlace(criteria.location);
    if (!place) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["location"],
        message: "Choose a supported town or area.",
      });
    } else if (
      criteria.area &&
      !place.areas.some((area) => area.toLowerCase() === criteria.area.toLowerCase())
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["area"],
        message: "Choose an area within the selected town.",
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
  if (step === 1 && !["rent", "sale"].includes(criteria.intent)) return "Choose rent or buy.";
  if (step === 2) {
    const allowed = HOME_JOURNEY_PROPERTY_TYPES.some(
      (type) => type.value === criteria.propertyType && (type.intents as readonly string[]).includes(criteria.intent),
    );
    return allowed ? null : "Choose a property type.";
  }
  if (step === 3) {
    const place = findPlace(criteria.location);
    if (!place) return "Choose a town or area.";
    if (
      criteria.area &&
      !place.areas.some(
        (area) => area.toLowerCase() === criteria.area.toLowerCase(),
      )
    ) {
      return "Choose a neighbourhood within the selected town.";
    }
  }
  if (step === 4) {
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
  if (step === 5) {
    if (
      [criteria.bedroomsMin, criteria.bedroomsMax].some(
        (bedrooms) =>
          bedrooms !== null &&
          (!Number.isSafeInteger(bedrooms) || bedrooms < 0 || bedrooms > 20),
      )
    ) {
      return "Enter a bedroom count between 0 and 20.";
    }
    if (criteria.propertyType === "land" && (criteria.bedroomsMin !== null || criteria.bedroomsMax !== null)) {
      return "Bedrooms do not apply to land.";
    }
    if (criteria.bedroomsMin !== null && criteria.bedroomsMax !== null && criteria.bedroomsMin > criteria.bedroomsMax) {
      return "Choose a valid bedroom range.";
    }
  }
  if (step === 6 && !HOME_JOURNEY_TIMELINES.includes(criteria.timeline)) return "Choose your timeline.";
  if (step === 7 && !homeJourneyCriteriaSchema.safeParse(criteria).success) return "Review your choices before searching.";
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
    type: criteria.propertyType,
    location: criteria.location,
    timeline: criteria.timeline,
    currency: "KES",
    residential: "1",
  });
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
    propertyTypes: [criteria.propertyType],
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
