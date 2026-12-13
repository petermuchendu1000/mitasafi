"use server";

import { getCachedUser } from "@/lib/cache/queries";
import { sendServiceQuote } from "@/lib/services/quote-submission";
import type { QuoteActionResult, QuoteFormData } from "@/types/bookings";

export async function submitQuote(
  bookingId: string,
  formData: QuoteFormData,
): Promise<QuoteActionResult> {
  try {
    const { user, error } = await getCachedUser();
    if (!user || error) return { success: false, error: "Please sign in." };

    const result = await sendServiceQuote(bookingId, user.id, formData, true);
    return result.success
      ? { success: true, quoteId: result.quote.id }
      : { success: false, error: result.error };
  } catch {
    console.error("[Quote] Couldn’t submit the service quote.");
    return { success: false, error: "Couldn’t send the quote. Try again." };
  }
}
