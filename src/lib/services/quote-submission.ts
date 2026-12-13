import "server-only";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { notifyCustomerQuoteSent } from "@/lib/notifications/triggers";
import {
  isJobValueAllowed,
  loadCommissionConfig,
  minimumJobAmount,
} from "@/lib/payments/commission";
import { createAdminClient } from "@/lib/supabase/admin";
import type { BookingQuote } from "@/types/bookings";

const unavailable = "This provider is currently unavailable.";
const quoteConflict =
  "A quote already exists. Review its terms before sending again.";
const quoteStateConflict =
  "This booking cannot send a quote in its current state.";

const quoteInput = z.object({
  quotedPrice: z
    .number()
    .positive("Quoted price must be greater than zero.")
    .max(99_999_999.99, "Enter a valid amount in Kenyan shillings.")
    .refine(
      (price) => price === Number(price.toFixed(2)),
      "Enter a price with up to two decimal places.",
    ),
  breakdown: z
    .array(
      z.object({
        label: z.string().min(1),
        amount: z.number().nonnegative(),
        quantity: z.number().int().positive().optional(),
        note: z.string().optional(),
      }),
    )
    .nullish()
    .transform((items) => items ?? []),
  description: z
    .string()
    .nullish()
    .transform((description) => description?.trim() || null),
  validityDays: z
    .number()
    .int()
    .min(1, "Validity must be between 1 and 90 days.")
    .max(90, "Validity must be between 1 and 90 days.")
    .nullish()
    .transform((days) => days ?? 7),
});

const quoteResponse = z.object({
  quote: z
    .object({
      id: z.string(),
      status: z.enum(["sent", "viewed"]),
      quoted_price: z.number(),
    })
    .passthrough(),
  notify: z.boolean(),
  isRevision: z.boolean(),
});

type Submission =
  | { success: true; quote: BookingQuote }
  | { success: false; status: number; error: string };

export async function sendServiceQuote(
  bookingId: string,
  userId: string,
  input: unknown,
  allowRevision: boolean,
): Promise<Submission> {
  const parsed = quoteInput.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      status: 400,
      error: parsed.error.issues[0]?.path.length
        ? parsed.error.issues[0].message
        : "Check the quote details.",
    };
  }

  const admin = createAdminClient();
  const { data: booking, error: bookingError } = await admin
    .from("bookings")
    .select("provider_id, customer_id, service_id")
    .eq("id", bookingId)
    .single();
  if (!booking || bookingError) {
    return { success: false, status: 404, error: "Booking not found." };
  }
  if (!booking.provider_id) {
    return {
      success: false,
      status: 400,
      error: "No provider assigned to this booking.",
    };
  }
  const { data: provider, error: providerError } = await admin
    .from("service_providers")
    .select("user_id, account_status, business_name")
    .eq("id", booking.provider_id)
    .single();
  if (providerError || provider?.user_id !== userId) {
    return {
      success: false,
      status: 403,
      error: "Only the assigned provider can send a quote.",
    };
  }
  if (provider.account_status === "suspended") {
    return { success: false, status: 409, error: unavailable };
  }

  const { quotedPrice, breakdown, description, validityDays } = parsed.data;
  const { config } = await loadCommissionConfig(admin);
  if (!isJobValueAllowed(quotedPrice, config)) {
    const minimum = minimumJobAmount(config).toLocaleString("en-KE");
    return {
      success: false,
      status: 400,
      error: `The minimum job value is KES ${minimum}. Quote at or above that, or decline the job.`,
    };
  }

  const { data, error } = await admin.rpc("send_service_quote", {
    p_booking_id: bookingId,
    p_provider_user_id: userId,
    p_quoted_price: quotedPrice,
    p_breakdown: breakdown,
    p_description: description,
    p_validity_days: validityDays,
    p_allow_revision: allowRevision,
  });
  if (error) {
    if (error.message === "Booking not found.") {
      return { success: false, status: 404, error: error.message };
    }
    if (error.message === "Only the assigned provider can send a quote.") {
      return { success: false, status: 403, error: error.message };
    }
    if (error.message === "No provider assigned to this booking.") {
      return { success: false, status: 400, error: error.message };
    }
    if (
      [unavailable, quoteConflict, quoteStateConflict].includes(error.message)
    ) {
      return { success: false, status: 409, error: error.message };
    }
    if (error.code === "23505") {
      return { success: false, status: 409, error: quoteConflict };
    }
    if (
      error.code === "23514" &&
      error.message.startsWith("Quoted price ") &&
      error.message.includes("below the minimum job value")
    ) {
      return {
        success: false,
        status: 400,
        error: "The quoted price is below the current minimum job value.",
      };
    }
    console.error("[Quote] Couldn’t send service quote", error.code);
    return {
      success: false,
      status: 500,
      error: "Couldn’t send the quote. Try again.",
    };
  }

  const result = quoteResponse.safeParse(data);
  if (!result.success) {
    console.error(
      "[Quote] Service quote response did not match the expected shape.",
    );
    return {
      success: false,
      status: 500,
      error: "Couldn’t read the sent quote. Try again.",
    };
  }
  const quote = result.data.quote as unknown as BookingQuote;

  revalidatePath("/dashboard/provider/jobs");
  revalidatePath(`/dashboard/provider/jobs/${bookingId}`);
  revalidatePath(`/dashboard/provider/jobs/${bookingId}/quote`);
  revalidatePath("/dashboard/provider/quotes");
  revalidatePath(`/dashboard/bookings/${bookingId}`);
  revalidatePath("/dashboard/bookings");

  if (result.data.notify) {
    after(async () => {
      try {
        const { data: service } = await admin
          .from("services")
          .select("name")
          .eq("id", booking.service_id)
          .single();
        await notifyCustomerQuoteSent({
          customerUserId: booking.customer_id,
          bookingId,
          providerName: provider.business_name ?? "Your provider",
          serviceName: service?.name ?? "your service",
          quotedPrice: quote.quoted_price,
          isRevision: result.data.isRevision,
        });
      } catch {
        console.error(
          "[Quote] Couldn’t notify the customer about the sent quote.",
        );
      }
    });
  }

  return { success: true, quote };
}
