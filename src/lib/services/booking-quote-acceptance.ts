import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { z } from "zod";

export const quoteOfferVersion = z.string().uuid();
export const quoteChangedMessage =
  "This quote has changed. Reload to review the latest quote.";

const responses = new Map<string, number>([
  ["Booking not found.", 404],
  ["This booking does not belong to your account.", 403],
  ["Quote not found.", 404],
  ["This booking cannot accept a quote in its current state.", 409],
  ["This quote is no longer available to accept.", 409],
  ["This provider is currently unavailable.", 409],
]);

export async function acceptBookingQuote(
  admin: ReturnType<typeof createAdminClient>,
  bookingId: string,
  quoteId: string,
  customerId: string,
  offerVersion: string,
): Promise<
  | { success: true; price: number }
  | { success: false; message: string; status: number; quoteChanged?: true }
> {
  if (!quoteOfferVersion.safeParse(offerVersion).success) {
    return {
      success: false,
      message: quoteChangedMessage,
      status: 428,
      quoteChanged: true,
    };
  }
  const { data, error } = await admin.rpc("accept_service_booking_quote", {
    p_booking_id: bookingId,
    p_quote_id: quoteId,
    p_customer_id: customerId,
    p_offer_version: offerVersion,
  });
  if (!error && data !== null) return { success: true, price: data };

  if (error?.message === quoteChangedMessage) {
    return {
      success: false,
      message: quoteChangedMessage,
      status: 409,
      quoteChanged: true,
    };
  }
  const status = error ? responses.get(error.message) : undefined;
  if (error && status)
    return { success: false, message: error.message, status };
  console.error("[Quote acceptance] Couldn’t accept quote.");
  return {
    success: false,
    message: "Couldn’t accept this quote. Please try again.",
    status: 500,
  };
}
