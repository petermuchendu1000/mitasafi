import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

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
): Promise<
  | { success: true; price: number }
  | { success: false; message: string; status: number }
> {
  const { data, error } = await admin.rpc("accept_service_booking_quote", {
    p_booking_id: bookingId,
    p_quote_id: quoteId,
    p_customer_id: customerId,
  });
  if (!error && data !== null) return { success: true, price: data };

  const status = error ? responses.get(error.message) : undefined;
  if (error && status)
    return { success: false, message: error.message, status };
  console.error("[Quote acceptance] Couldn't accept quote:", error?.code);
  return {
    success: false,
    message: "Couldn’t accept this quote. Please try again.",
    status: 500,
  };
}
