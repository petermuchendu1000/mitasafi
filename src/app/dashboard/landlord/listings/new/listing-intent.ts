import {
  MAX_LISTING_SALE_PRICE,
  type ListingIntent,
} from "@/lib/listings/intent";
import type { PropertyFormData } from "./types";

export { MAX_LISTING_SALE_PRICE } from "@/lib/listings/intent";

export const MIN_SALE_DESCRIPTION_LENGTH = 50;
export const RESIDENTIAL_LAND_FEATURE_IDS = [
  "road_access",
  "water_nearby",
  "electricity_nearby",
  "fenced",
  "title_deed_available",
  "ready_for_development",
] as const;

export function isValidSalePrice(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_LISTING_SALE_PRICE
  );
}

/**
 * Normalize only intent-dependent fields. The wizard calls this when intent,
 * category, or property type changes and when it loads a draft. The service
 * repeats the write-side normalization so a stale client cannot bypass it.
 */
export function normalizePropertyFormData(
  formData: PropertyFormData,
): PropertyFormData {
  if (formData.listingCategory === "commercial") {
    return { ...formData, intent: "rent", salePrice: null };
  }

  if (formData.intent !== "sale") {
    const unsupportedLand = formData.propertyType === "land";
    return {
      ...formData,
      intent: "rent",
      salePrice: null,
      ...(unsupportedLand ? { propertyType: null } : {}),
      ...(!unsupportedLand && formData.bathrooms === 0
        ? { bathrooms: 1 }
        : {}),
    };
  }

  const land = formData.propertyType === "land";
  const unsupportedBedsitter = formData.propertyType === "bedsitter";
  return {
    ...formData,
    intent: "sale",
    currency: "KES",
    ...(unsupportedBedsitter ? { propertyType: null } : {}),
    salePrice: formData.salePrice,
    rentAmount: null,
    rentNegotiable: false,
    depositMonths: 0,
    depositAmount: null,
    agentFee: null,
    serviceCharge: null,
    customFees: [],
    minLeaseDuration: 0,
    minLeaseMonths: 0,
    paymentMethods: [],
    availableFrom: null,
    availableNow: true,
    rentIncludes: [],
    acceptsMpesa: false,
    acceptsBank: false,
    acceptsCash: false,
    petPolicy: "not_allowed",
    smokingPolicy: "not_allowed",
    petsAllowed: false,
    smokingAllowed: false,
    petsPolicy: "not_allowed",
    airbnbAllowed: false,
    partyFriendly: false,
    ...(!land && formData.bathrooms === 0 ? { bathrooms: 1 } : {}),
    ...(land
      ? {
          bedrooms: 0,
          bathrooms: 0,
          floorLevel: "",
          totalFloors: null,
          yearBuilt: null,
          condition: null,
          lastRenovated: null,
          furnishing: "unfurnished" as const,
          amenities: formData.amenities.filter((feature) =>
            (RESIDENTIAL_LAND_FEATURE_IDS as readonly string[]).includes(feature),
          ),
          parking: "none" as const,
          parkingSpaces: 0,
          visitorParking: false,
          kitchenType: "none" as const,
          securityGuard: "none" as const,
          cctv: "none" as const,
          accessControl: "none" as const,
          hasWaterStorage: false,
          backupPower: "none" as const,
          internetReady: false,
          availableIsps: [],
        }
      : {}),
  };
}

export function listingIntentError(
  formData: PropertyFormData,
  publishing: boolean,
): string | null {
  if (formData.listingCategory === "commercial") return null;
  if (formData.propertyType === "land" && formData.intent !== "sale") {
    return "Residential land must be listed for sale.";
  }
  if (formData.intent === "sale" && formData.propertyType === "bedsitter") {
    return "Bedsitters are currently available for rent only.";
  }
  if (
    publishing &&
    formData.intent === "sale" &&
    !isValidSalePrice(formData.salePrice)
  ) {
    return `Enter a whole sale price between 1 and ${MAX_LISTING_SALE_PRICE.toLocaleString("en-KE")} KES.`;
  }
  return null;
}

export function normalizedListingIntent(
  formData: PropertyFormData,
): ListingIntent {
  return formData.listingCategory === "residential" &&
    formData.intent === "sale"
    ? "sale"
    : "rent";
}
