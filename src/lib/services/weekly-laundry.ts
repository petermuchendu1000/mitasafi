import { z } from "zod";
import {
  weeklyLaundryRequestSchema,
  weeklyLaundryWindowError,
} from "@/lib/booking/weekly-laundry";
import { createAdminClient } from "@/lib/supabase/admin";

const requestResponse = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("created"), booking_id: z.string().uuid(), series_id: z.string().uuid() }),
  z.object({ outcome: z.literal("existing"), booking_id: z.string().uuid(), series_id: z.string().uuid() }),
  z.object({ outcome: z.literal("invalid_request") }),
  z.object({ outcome: z.literal("not_available") }),
  z.object({ outcome: z.literal("capacity_unavailable") }),
  z.object({ outcome: z.literal("conflict") }),
]);

type WeeklyLaundryRequestResult =
  | { success: true; bookingId: string; seriesId: string }
  | { success: false; status: 400 | 404 | 409 | 503; error: string; retrySafe?: boolean; restartRequired?: boolean };

const unavailableRequest: WeeklyLaundryRequestResult = {
  success: false,
  status: 503,
  retrySafe: true,
  error: "We couldn’t confirm the request. Retry to check the same request.",
};

export function weeklyLaundryEnabled() {
  return process.env.WEEKLY_LAUNDRY_ENABLED === "true";
}

export async function createWeeklyLaundryForCustomer(
  actorId: string,
  input: unknown,
): Promise<WeeklyLaundryRequestResult> {
  if (!weeklyLaundryEnabled()) {
    return { success: false, status: 503, error: "New weekly laundry requests are currently paused." };
  }
  const request = weeklyLaundryRequestSchema.safeParse(input);
  if (!request.success) {
    return { success: false, status: 400, error: "Check the address, visit count, time windows and laundry details." };
  }

  const fields = request.data;
  const dateError = weeklyLaundryWindowError(fields);
  if (dateError) return { success: false, status: 400, error: dateError };

  try {
    const { data, error } = await createAdminClient().rpc("create_weekly_household_laundry", {
      p_customer_id: actorId,
      p_offer_id: fields.providerServiceId,
      p_request_key: fields.requestKey,
      p_location_id: fields.locationId ?? null,
      p_new_location: fields.address ? {
        address_line1: fields.address.addressLine1,
        address_line2: fields.address.addressLine2 ?? null,
        area: fields.address.area ?? null,
        city: fields.address.city,
        access_notes: fields.address.accessNotes ?? null,
        location_type: fields.address.locationType ?? null,
        is_saved: fields.address.saveLocation ?? false,
        label: fields.address.locationLabel ?? null,
      } : null,
      p_item_description: fields.itemDescription,
      p_quantity: fields.quantity,
      p_occurrences: fields.occurrences,
      p_pickup_start: fields.pickupStart,
      p_pickup_end: fields.pickupEnd,
      p_return_start: fields.returnStart,
      p_return_end: fields.returnEnd,
      p_acknowledged_risk: fields.acknowledgedRisk,
    });
    const result = requestResponse.safeParse(data);
    if (error || !result.success) return unavailableRequest;
    switch (result.data.outcome) {
      case "created":
      case "existing":
        return { success: true, bookingId: result.data.booking_id, seriesId: result.data.series_id };
      case "not_available":
        return { success: false, status: 404, error: "This weekly laundry offer or pickup address is unavailable." };
      case "capacity_unavailable":
        return { success: false, status: 409, error: "The first pickup window is unavailable. Choose another time." };
      case "conflict":
        return {
          success: false,
          status: 409,
          restartRequired: true,
          error: "A different plan used this request reference. Check your weekly laundry before starting a new request.",
        };
      case "invalid_request":
        return { success: false, status: 400, error: "Check the address, visit count, time windows and laundry details." };
    }
  } catch {
    return unavailableRequest;
  }
}

const timestamp = z.string().datetime({ offset: true });

const seriesResponse = z.array(z.object({
  series_id: z.string().uuid(),
  booking_id: z.string().uuid(),
  provider_name: z.string().nullable(),
  occurrence_count: z.number().int(),
  generated_count: z.number().int(),
  skipped_count: z.number().int(),
  next_pickup_at: timestamp.nullable(),
  state: z.enum(["waiting_for_first_visit", "active", "paused", "finished"]),
  occurrences: z.array(z.object({
    booking_id: z.string().uuid(),
    occurrence: z.number().int(),
    status: z.string(),
    pickup_start: timestamp,
  })),
  last_skip_reason: z.string().nullable().optional(),
}));

export type WeeklyLaundrySeries = z.infer<typeof seriesResponse>[number];

export async function readWeeklyLaundryForCustomer(actorId: string) {
  try {
    const { data, error } = await createAdminClient().rpc("read_weekly_household_laundry", {
      p_customer_id: actorId,
    });
    const result = seriesResponse.safeParse(data);
    if (!error && result.success) return result.data;
  } catch {
    // The page distinguishes an unavailable response from an empty series list.
  }
  return null;
}

const bookingResponse = z.object({
  quantity: z.number(),
  item_description: z.string(),
  pickup_start: timestamp,
  pickup_end: timestamp,
  return_start: timestamp,
  return_end: timestamp,
  occurrence: z.number().int(),
  occurrence_count: z.number().int(),
});

export type WeeklyLaundryBooking = z.infer<typeof bookingResponse>;

export async function readWeeklyLaundryBooking(actorId: string, bookingId: string) {
  try {
    const { data, error } = await createAdminClient().rpc("read_weekly_household_laundry_booking", {
      p_actor_id: actorId,
      p_booking_id: bookingId,
    });
    const result = bookingResponse.safeParse(data);
    if (!error && result.success) return result.data;
  } catch {
    // Individual booking actions remain available when series details cannot be read.
  }
  return null;
}

export async function setWeeklyLaundryPauseForCustomer(actorId: string, seriesId: string, paused: boolean) {
  const outcome = z.object({ outcome: z.enum(["paused", "resumed", "not_found", "finished"]) });
  try {
    const { data, error } = await createAdminClient().rpc("set_weekly_household_laundry_pause", {
      p_customer_id: actorId,
      p_series_id: seriesId,
      p_paused: paused,
    });
    const result = outcome.safeParse(data);
    if (!error && result.success) return result.data.outcome;
  } catch {
    // The owner can retry an unconfirmed pause/resume safely.
  }
  return "unavailable" as const;
}
