import { z } from "zod";
import {
  laundryRequestAddressSchema,
  laundryWindowSequenceError,
  weeklyLaundryQuantitySchema,
  weeklyLaundryWindowSchema,
} from "@/lib/booking/weekly-laundry";

const commercialLaundrySlugs = new Set([
  "hospitality-linen-laundry",
  "restaurant-linen-laundry",
  "salon-and-gym-towel-laundry",
  "workwear-and-uniform-laundry",
]);

export function isCommercialLaundryOffer(slug: string | null | undefined) {
  return typeof slug === "string" && commercialLaundrySlugs.has(slug);
}

export function isCommercialLaundryBooking(metadata: unknown) {
  return typeof metadata === "object" && metadata !== null &&
    "commercial_laundry_request" in metadata && metadata.commercial_laundry_request === true;
}

export const commercialLaundryCadence = z.enum([
  "trial", "daily", "multiple_weekly", "weekly", "fortnightly", "other",
]);

export const commercialLaundryCadenceLabels: Record<z.infer<typeof commercialLaundryCadence>, string> = {
  trial: "Trial batch",
  daily: "Daily",
  multiple_weekly: "Multiple times a week",
  weekly: "Weekly",
  fortnightly: "Every two weeks",
  other: "Other cadence",
};

export const commercialLaundryQuantityUnit = z.enum(["kg", "pieces"]);

export const commercialLaundryRequestSchema = weeklyLaundryWindowSchema.extend({
  providerServiceId: z.string().uuid(),
  requestKey: z.string().uuid(),
  locationId: z.string().uuid().optional(),
  newLocation: laundryRequestAddressSchema.optional(),
  description: z.string().transform((value) => value.replace(/\r\n?/g, "\n").trim()).refine((value) => (
    value.length > 0 && [...value].length <= 500 && !/\p{Cc}/u.test(value.replace(/[\n\t]/g, ""))
  )),
  cadence: commercialLaundryCadence,
  quantity: weeklyLaundryQuantitySchema,
  quantityUnit: commercialLaundryQuantityUnit,
}).strict().refine((input) => Boolean(input.locationId) !== Boolean(input.newLocation), {
  message: "Choose or enter one pickup and return address.",
  path: ["locationId"],
}).refine((input) => input.quantityUnit !== "pieces" || Number.isInteger(input.quantity), {
  message: "Enter a whole number of pieces.",
  path: ["quantity"],
});

export type CommercialLaundryRequestInput = z.input<typeof commercialLaundryRequestSchema>;

export function commercialLaundryWindowError(
  window: z.infer<typeof weeklyLaundryWindowSchema>,
  now?: number,
  noticeHours = 0,
) {
  if (now !== undefined) {
    const pickupStart = Date.parse(window.pickupStart);
    if (noticeHours > 0 && pickupStart < now + noticeHours * 60 * 60 * 1000) {
      return `Choose a pickup at least ${noticeHours} hours from now.`;
    }
    if (pickupStart <= now) return "Choose a pickup in the future.";
  }
  return laundryWindowSequenceError(window);
}
