import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  commercialLaundryCadence,
  commercialLaundryQuantityUnit,
  commercialLaundryRequestSchema,
  commercialLaundryWindowError,
} from "./commercial-laundry-model";

export { isCommercialLaundryBooking } from "./commercial-laundry-model";

const requestResponse = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("created"), booking_id: z.string().uuid() }),
  z.object({ outcome: z.literal("existing"), booking_id: z.string().uuid() }),
  z.object({ outcome: z.literal("invalid") }),
  z.object({ outcome: z.literal("not_available") }),
  z.object({ outcome: z.literal("conflict") }),
]);

type RequestResult =
  | { ok: true; bookingId: string }
  | { ok: false; error: string; status: 400 | 404 | 409 | 503; retrySafe?: boolean };

const uncertain: RequestResult = {
  ok: false,
  status: 503,
  retrySafe: true,
  error: "We couldn’t confirm the request. Retry to check the same first batch.",
};

export async function createCommercialLaundryForCustomer(actorId: string, input: unknown): Promise<RequestResult> {
  const parsed = commercialLaundryRequestSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, status: 400, error: "Check the business site, laundry details and time windows." };
  }
  const request = parsed.data;
  const windowError = commercialLaundryWindowError(request);
  if (windowError) return { ok: false, status: 400, error: windowError };
  const address = request.newLocation;

  try {
    const { data, error } = await createAdminClient().rpc("create_commercial_laundry_request", {
      p_actor: actorId,
      p_provider_service_id: request.providerServiceId,
      p_request_key: request.requestKey,
      p_location_id: request.locationId ?? null,
      p_new_location: address ? {
        address_line1: address.addressLine1,
        address_line2: address.addressLine2 ?? null,
        area: address.area ?? null,
        city: address.city,
        access_notes: address.accessNotes ?? null,
        location_type: address.locationType ?? null,
        is_saved: address.saveLocation ?? false,
        label: address.locationLabel ?? null,
      } : null,
      p_description: request.description,
      p_cadence: request.cadence,
      p_quantity: request.quantity,
      p_quantity_unit: request.quantityUnit,
      p_pickup_start: request.pickupStart,
      p_pickup_end: request.pickupEnd,
      p_return_start: request.returnStart,
      p_return_end: request.returnEnd,
    });
    const result = requestResponse.safeParse(data);
    if (error || !result.success) return uncertain;

    switch (result.data.outcome) {
      case "created":
      case "existing":
        return { ok: true, bookingId: result.data.booking_id };
      case "not_available":
        return { ok: false, status: 404, error: "This commercial laundry offer or business site is unavailable." };
      case "invalid":
        return { ok: false, status: 400, error: "Check the laundry details and requested windows, including the offer’s pickup notice." };
      case "conflict":
        return { ok: false, status: 409, error: "A different request used this reference. Check your bookings before submitting again." };
    }
  } catch {
    return uncertain;
  }
}

const timestamp = z.string().datetime({ offset: true });
const details = z.object({
  outcome: z.literal("ok"),
  cadence: commercialLaundryCadence,
  description: z.string().nullable(),
  quantity: z.number(),
  quantity_unit: commercialLaundryQuantityUnit,
  pickup_start: timestamp,
  pickup_end: timestamp,
  return_start: timestamp,
  return_end: timestamp,
});

export type CommercialLaundryRequest = {
  cadence: z.infer<typeof commercialLaundryCadence>;
  description: string | null;
  quantity: number;
  quantityUnit: z.infer<typeof commercialLaundryQuantityUnit>;
  pickupStart: string;
  pickupEnd: string;
  returnStart: string;
  returnEnd: string;
};

export async function getCommercialLaundryRequestForBooking(bookingId: string, actorId: string): Promise<CommercialLaundryRequest | null> {
  try {
    const { data, error } = await createAdminClient().rpc("read_commercial_laundry_request", {
      p_actor: actorId,
      p_booking_id: bookingId,
    });
    const result = details.safeParse(data);
    if (error || !result.success) return null;
    return {
      cadence: result.data.cadence,
      description: result.data.description,
      quantity: result.data.quantity,
      quantityUnit: result.data.quantity_unit,
      pickupStart: result.data.pickup_start,
      pickupEnd: result.data.pickup_end,
      returnStart: result.data.return_start,
      returnEnd: result.data.return_end,
    };
  } catch {
    return null;
  }
}
