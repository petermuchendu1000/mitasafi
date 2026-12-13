import { z } from "zod";
import { formatVisitDate, formatVisitTime, getVisitFields, parseVisitTime } from "@/lib/booking-time";

export const weeklyLaundryServiceSlug = "recurring-household-laundry-collection";
export const weeklyLaundryPath = "/dashboard/bookings/laundry";
export const weeklyLaundryVisitRange = Array.from({ length: 11 }, (_, index) => index + 2);

export const laundryRequestAddressSchema = z.object({
  addressLine1: z.string().trim().min(1).max(200),
  addressLine2: z.string().trim().max(200).optional(),
  area: z.string().trim().max(100).optional(),
  city: z.string().trim().min(1).max(100),
  accessNotes: z.string().trim().max(500).optional(),
  locationType: z.enum(["home", "office", "public_place", "in_vehicle", "other"]).optional(),
  saveLocation: z.boolean().optional(),
  locationLabel: z.string().trim().max(100).optional(),
});

export const weeklyLaundryQuantitySchema = z.number().finite().min(0.01).max(99_999_999.99).multipleOf(0.01);

const zonedTimestamp = z.string().datetime({ offset: true });

export const weeklyLaundryWindowSchema = z.object({
  pickupStart: zonedTimestamp,
  pickupEnd: zonedTimestamp,
  returnStart: zonedTimestamp,
  returnEnd: zonedTimestamp,
});

export const weeklyLaundryRequestSchema = weeklyLaundryWindowSchema.extend({
  providerServiceId: z.string().uuid(),
  requestKey: z.string().uuid(),
  locationId: z.string().uuid().optional(),
  address: laundryRequestAddressSchema.optional(),
  itemDescription: z.string().trim().min(1).max(500),
  quantity: weeklyLaundryQuantitySchema,
  occurrences: z.number().int().min(2).max(12),
  acknowledgedRisk: z.literal(true),
}).strict().refine((input) => Boolean(input.locationId) !== Boolean(input.address), {
  message: "Choose a saved address or enter one pickup and return address.",
  path: ["locationId"],
});

export type WeeklyLaundryRequestInput = z.infer<typeof weeklyLaundryRequestSchema>;
type WeeklyLaundryWindow = z.infer<typeof weeklyLaundryWindowSchema>;

export function weeklyLaundryWindowError(window: WeeklyLaundryWindow, now?: number, noticeHours = 24) {
  const pickupStart = Date.parse(window.pickupStart);
  const returnEnd = Date.parse(window.returnEnd);
  if (now !== undefined && pickupStart < now + noticeHours * 60 * 60 * 1000) {
    return "Choose a pickup at least " + noticeHours + " hours from now.";
  }
  const sequenceError = laundryWindowSequenceError(window);
  if (sequenceError) return sequenceError;
  if (returnEnd >= pickupStart + 7 * 24 * 60 * 60 * 1000) {
    return "End the return window before the next weekly pickup.";
  }
  return null;
}

export function laundryWindowSequenceError(window: WeeklyLaundryWindow) {
  const pickupStart = Date.parse(window.pickupStart);
  const pickupEnd = Date.parse(window.pickupEnd);
  const returnStart = Date.parse(window.returnStart);
  const returnEnd = Date.parse(window.returnEnd);
  if (pickupEnd <= pickupStart) return "Pick a pickup end time after its start.";
  if (returnStart <= pickupEnd) return "Start the return window after the pickup window ends.";
  if (returnEnd <= returnStart) return "Pick a return end time after its start.";
  return null;
}

export function weeklyLaundryWindow(
  pickup: { date: string; start: string; end: string },
  dropoff: { date: string; start: string; end: string },
): WeeklyLaundryWindow | null {
  const pickupStart = parseVisitTime(pickup.date, pickup.start);
  const pickupEnd = parseVisitTime(pickup.date, pickup.end);
  const returnStart = parseVisitTime(dropoff.date, dropoff.start);
  const returnEnd = parseVisitTime(dropoff.date, dropoff.end);
  if (!pickupStart || !pickupEnd || !returnStart || !returnEnd) return null;
  return {
    pickupStart: pickupStart.toISOString(),
    pickupEnd: pickupEnd.toISOString(),
    returnStart: returnStart.toISOString(),
    returnEnd: returnEnd.toISOString(),
  };
}

export function formatWeeklyLaundryWindow(start: string, end: string) {
  const from = new Date(start);
  const to = new Date(end);
  const sameDate = getVisitFields(from).date === getVisitFields(to).date;
  const endLabel = sameDate ? formatVisitTime(to) : formatVisitDate(to) + ", " + formatVisitTime(to);
  return formatVisitDate(from) + ", " + formatVisitTime(from) + " to " + endLabel + " EAT";
}
