"use server";

// =============================================================================
// MITASAFI: CUSTOMER QUOTE ACTIONS — ACCEPT / REJECT
// =============================================================================
// Server actions for the customer to respond to a provider's quote.
//
// acceptQuote:
//   booking_quotes.status → accepted, booking.status → quote_accepted
//   Sets agreed_price = quoted_price
//
// rejectQuote:
//   booking_quotes.status → rejected, booking.status → quote_rejected
//   Stores customer_response (reason) on the quote for provider feedback
//
// DB triggers (auto_log) read session variables for audit trail.
// =============================================================================

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  notifyProviderQuoteAccepted,
  notifyProviderQuoteRejected,
} from "@/lib/notifications/triggers";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import {
  acceptBookingQuote,
  quoteChangedMessage,
} from "@/lib/services/booking-quote-acceptance";

// =============================================================================
// TYPES
// =============================================================================

interface ActionResult {
  success: boolean;
  error?: string;
  quoteChanged?: boolean;
}

// =============================================================================
// HELPERS
// =============================================================================

/**
 * Authenticate the current user and verify they own this booking as a customer.
 */
async function verifyCustomerOwnership(bookingId: string): Promise<
  | {
      valid: true;
      userId: string;
      booking: {
        id: string;
        customer_id: string;
        provider_id: string | null;
        status: string | null;
        service_id: string;
        quoted_price: number | null;
      };
    }
  | { valid: false; error: string }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { valid: false, error: "Please sign in." };
  }

  const admin = createAdminClient();

  const { data: booking, error } = await admin
    .from("bookings")
    .select("id, customer_id, provider_id, status, service_id, quoted_price")
    .eq("id", bookingId)
    .single();

  if (error || !booking) {
    return { valid: false, error: "Booking not found." };
  }

  if (booking.customer_id !== user.id) {
    return { valid: false, error: "This booking does not belong to you." };
  }

  return { valid: true, userId: user.id, booking };
}

/**
 * Get customer name for notifications.
 */
async function getCustomerName(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  userId: string,
): Promise<string> {
  const { data } = await admin
    .from("profiles")
    .select("full_name")
    .eq("id", userId)
    .single();

  return data?.full_name ?? "Customer";
}

/**
 * Get provider user_id (for notifications) and service name.
 */
async function getProviderAndServiceInfo(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  providerId: string | null,
  serviceId: string,
): Promise<{ providerUserId: string | null; serviceName: string }> {
  if (!providerId) {
    const serviceResult = await admin
      .from("services")
      .select("name")
      .eq("id", serviceId)
      .single();
    return {
      providerUserId: null,
      serviceName: serviceResult.data?.name ?? "your service",
    };
  }

  const [providerResult, serviceResult] = await Promise.all([
    admin
      .from("service_providers")
      .select("user_id")
      .eq("id", providerId)
      .single(),
    admin.from("services").select("name").eq("id", serviceId).single(),
  ]);

  return {
    providerUserId: providerResult.data?.user_id ?? null,
    serviceName: serviceResult.data?.name ?? "your service",
  };
}

// =============================================================================
// ACCEPT QUOTE
// =============================================================================

/**
 * Customer accepts a provider's quote.
 *
 * Transitions:
 *   booking_quotes.status → accepted, set responded_at
 *   bookings.status: quote_sent → quote_accepted
 *   bookings.agreed_price = quoted_price
 *
 * Note: The booking transition to `confirmed` happens separately
 * when the provider calls confirmBookingAfterQuote.
 */
export async function acceptQuote(
  bookingId: string,
  quoteId: string,
  offerVersion: string,
): Promise<ActionResult> {
  try {
    const verification = await verifyCustomerOwnership(bookingId);
    if (!verification.valid) {
      return { success: false, error: verification.error };
    }

    const { userId, booking } = verification;

    const admin = createAdminClient();

    const decision = await acceptBookingQuote(
      admin,
      bookingId,
      quoteId,
      userId,
      offerVersion,
    );
    if (!decision.success) {
      return {
        success: false,
        error: decision.message,
        ...(decision.quoteChanged && { quoteChanged: true }),
      };
    }

    // ── Notify provider ──
    const customerName = await getCustomerName(admin, userId);
    const { providerUserId, serviceName } = await getProviderAndServiceInfo(
      admin,
      booking.provider_id,
      booking.service_id,
    );

    if (providerUserId) {
      notifyProviderQuoteAccepted({
        providerUserId,
        providerId: booking.provider_id ?? "",
        bookingId,
        customerName,
        serviceName,
        agreedPrice: decision.price,
      }).catch((err) => {
        console.error("[CustomerQuote] Notification failed:", err);
      });
    }

    // ── Revalidate ──
    revalidatePath(`/dashboard/bookings/${bookingId}`);
    revalidatePath(`/dashboard/bookings/${bookingId}/quote`);
    revalidatePath(`/dashboard/bookings`);
    revalidatePath(`/dashboard/provider/jobs/${bookingId}`);
    revalidatePath(`/dashboard/provider/jobs`);
    revalidatePath("/dashboard/provider/quotes");

    return { success: true };
  } catch {
    console.error("[CustomerQuote] Acceptance operation failed.");
    return {
      success: false,
      error: "An unexpected error occurred. Please try again.",
    };
  }
}

// =============================================================================
// REJECT QUOTE
// =============================================================================

const declineResult = z.object({
  changed: z.boolean(),
  reason: z.string().nullable(),
});
const declineError = "Couldn’t decline this quote. Please try again.";
const knownDeclineErrors = new Set([
  "Booking not found.",
  "This booking does not belong to your account.",
  "Quote not found.",
  "This booking cannot decline a quote in its current state.",
  "This quote can no longer be declined.",
]);

/**
 * Customer declines a provider's quote.
 *
 * Transitions:
 *   booking_quotes.status → rejected, customer_response = reason
 *   bookings.status: quote_sent → quote_rejected
 *
 * The provider can then revise and resubmit.
 */
export async function rejectQuote(
  bookingId: string,
  quoteId: string,
  revisionCount: number,
  reason?: string,
): Promise<ActionResult> {
  try {
    const verification = await verifyCustomerOwnership(bookingId);
    if (!verification.valid) {
      return { success: false, error: verification.error };
    }

    const { userId, booking } = verification;

    if (!Number.isSafeInteger(revisionCount) || revisionCount < 0) {
      return {
        success: false,
        error: quoteChangedMessage,
        quoteChanged: true,
      };
    }
    if (reason !== undefined && typeof reason !== "string") {
      return { success: false, error: declineError };
    }

    const admin = createAdminClient();
    const { data, error } = await admin.rpc("decline_service_booking_quote", {
      p_booking_id: bookingId,
      p_quote_id: quoteId,
      p_customer_id: userId,
      p_revision_count: revisionCount,
      p_reason: reason?.trim() || null,
    });
    if (error?.message === quoteChangedMessage) {
      return { success: false, error: quoteChangedMessage, quoteChanged: true };
    }
    if (error && knownDeclineErrors.has(error.message)) {
      return { success: false, error: error.message };
    }
    const result = declineResult.safeParse(data);
    if (error || !result.success) {
      console.error("[CustomerQuote] Decline operation failed.");
      return { success: false, error: declineError };
    }

    const { changed, reason: savedReason } = result.data;
    if (changed) {
      after(async () => {
        try {
          const [customerName, { providerUserId, serviceName }] =
            await Promise.all([
              getCustomerName(admin, userId),
              getProviderAndServiceInfo(
                admin,
                booking.provider_id,
                booking.service_id,
              ),
            ]);
          if (providerUserId) {
            await notifyProviderQuoteRejected({
              providerUserId,
              providerId: booking.provider_id ?? "",
              bookingId,
              customerName,
              serviceName,
              reason: savedReason ?? undefined,
            });
          }
        } catch {
          console.error("[CustomerQuote] Decline notification failed.");
        }
      });
    }

    // ── Revalidate ──
    revalidatePath(`/dashboard/bookings/${bookingId}`);
    revalidatePath(`/dashboard/bookings/${bookingId}/quote`);
    revalidatePath(`/dashboard/bookings`);
    revalidatePath(`/dashboard/provider/jobs/${bookingId}`);
    revalidatePath(`/dashboard/provider/jobs/${bookingId}/quote`);
    revalidatePath(`/dashboard/provider/jobs`);
    revalidatePath("/dashboard/provider/quotes");

    return { success: true };
  } catch {
    console.error("[CustomerQuote] Decline operation failed.");
    return { success: false, error: declineError };
  }
}
