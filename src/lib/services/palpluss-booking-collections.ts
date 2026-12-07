import "server-only";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import {
  notifyCustomerPaymentConfirmed,
  notifyCustomerPaymentFailed,
  notifyProviderPaymentReceived,
} from "@/lib/notifications/triggers";
import {
  findPalplussTransaction,
  getPalplussCollectionConfig,
  getPalplussTransaction,
  initiatePalplussStk,
  normalizePalplussPhone,
  PalplussApiError,
  type PalplussCollectionConfig,
  type PalplussStkTransaction,
} from "@/lib/payments/palpluss";
import { createAdminClient } from "@/lib/supabase/admin";
import type { InitiatePaymentResult } from "@/types/payments";

type AdminClient = ReturnType<typeof createAdminClient>;
type BookingPalplussOutcome =
  | "settled"
  | "failed"
  | "pending"
  | "duplicate"
  | "unmatched"
  | "mismatch"
  | "unavailable";

interface CollectionAttempt {
  palpluss_reference: string | null;
  palpluss_channel_id: string | null;
  palpluss_transaction_id: string | null;
}

const bookingReference = /^B[0-9A-F]{11}$/;
const unknownStartNote =
  "PalPluss initiation was not confirmed. Verify the original charge in PalPluss.";

function refreshBookingPayment(bookingId: string) {
  revalidatePath("/dashboard/bookings");
  revalidatePath(`/dashboard/bookings/${bookingId}`);
  revalidatePath(`/dashboard/bookings/${bookingId}/payment`);
  revalidatePath("/dashboard/provider/jobs");
  revalidatePath("/dashboard/provider/earnings");
  revalidatePath("/admin/payments");
}

async function notifyOutcome(
  admin: AdminClient,
  paymentId: string,
  outcome: "settled" | "failed",
  receipt: string | null,
  reason?: string,
) {
  const { data: payment } = await admin
    .from("booking_payments")
    .select("booking_id, payer_id, provider_id, amount, provider_amount")
    .eq("id", paymentId)
    .single();
  if (!payment) return;

  try {
    refreshBookingPayment(payment.booking_id);
  } catch {
    // Deferred webhook handling can run without a revalidation context.
  }
  if (outcome === "failed") {
    await notifyCustomerPaymentFailed({
      customerUserId: payment.payer_id,
      bookingId: payment.booking_id,
      reason: reason || "M-Pesa did not complete the payment",
    });
    return;
  }
  if (!receipt) return;

  const [booking, provider, customer] = await Promise.all([
    admin
      .from("bookings")
      .select("services(name)")
      .eq("id", payment.booking_id)
      .single(),
    admin
      .from("service_providers")
      .select("user_id, business_name")
      .eq("id", payment.provider_id)
      .single(),
    admin
      .from("profiles")
      .select("full_name")
      .eq("id", payment.payer_id)
      .single(),
  ]);
  const serviceName = booking.data?.services?.name || "your service";
  await Promise.all([
    notifyCustomerPaymentConfirmed({
      customerUserId: payment.payer_id,
      bookingId: payment.booking_id,
      providerName: provider.data?.business_name || "your provider",
      serviceName,
      amount: payment.amount,
      mpesaReceipt: receipt,
    }),
    provider.data?.user_id
      ? notifyProviderPaymentReceived({
          providerUserId: provider.data.user_id,
          providerId: payment.provider_id,
          bookingId: payment.booking_id,
          customerName: customer.data?.full_name || "the customer",
          serviceName,
          amount: payment.provider_amount,
          mpesaReceipt: receipt,
        })
      : undefined,
  ]);
}

/** Only an authenticated PalPluss API response may advance a booking payment. */
export async function applyBookingPalplussTransaction(
  transaction: PalplussStkTransaction,
  signedReceipt?: string | null,
): Promise<BookingPalplussOutcome> {
  if (
    !transaction.reference ||
    !bookingReference.test(transaction.reference) ||
    transaction.type !== "STK"
  )
    return "unmatched";
  const queryReceipt = transaction.receipt?.trim().toUpperCase() || null;
  const callbackReceipt = signedReceipt?.trim().toUpperCase() || null;
  if (queryReceipt && callbackReceipt && queryReceipt !== callbackReceipt)
    return "mismatch";
  const receipt = queryReceipt || callbackReceipt;
  const admin = createAdminClient();
  const { data, error } = await admin.rpc(
    "apply_booking_palpluss_transaction",
    {
      p_reference: transaction.reference,
      p_transaction_id: transaction.id,
      p_channel_id: transaction.channelId,
      p_phone: transaction.phone,
      p_amount: transaction.amount,
      p_currency: transaction.currency,
      p_status: transaction.status,
      ...(receipt ? { p_receipt: receipt } : {}),
    },
  );
  if (error) {
    console.error("[Payments] PalPluss booking status application failed", {
      code: error.code,
    });
    return "unavailable";
  }

  const result = data as {
    outcome?: BookingPalplussOutcome;
    payment_id?: string;
    reason?: string;
  } | null;
  if (
    (result?.outcome === "settled" || result?.outcome === "failed") &&
    result.payment_id
  ) {
    try {
      await notifyOutcome(
        admin,
        result.payment_id,
        result.outcome,
        receipt,
        result.reason,
      );
    } catch {
      console.error("[Payments] PalPluss booking notification failed", {
        paymentId: result.payment_id,
      });
    }
  }
  return result?.outcome || "unavailable";
}

export async function refreshPalplussBookingAttempt(
  attempt: CollectionAttempt,
  config = getPalplussCollectionConfig(),
): Promise<BookingPalplussOutcome> {
  const {
    palpluss_reference: reference,
    palpluss_channel_id: channel,
    palpluss_transaction_id: transactionId,
  } = attempt;
  if (!config || !reference || !channel) return "unavailable";

  try {
    const transaction = transactionId
      ? await getPalplussTransaction(config, transactionId)
      : await findPalplussTransaction(config, reference, channel);
    if (!transaction) return "pending";
    if (transaction.reference !== reference) return "mismatch";
    return await applyBookingPalplussTransaction(transaction);
  } catch {
    return "unavailable";
  }
}

export async function recoverBookingPalplussCollections(
  config: PalplussCollectionConfig,
) {
  const admin = createAdminClient();
  const { data: attempts, error } = await admin.rpc(
    "claim_booking_palpluss_recovery",
  );
  if (error) {
    console.error("[Payments] PalPluss booking recovery queue unavailable", {
      code: error.code,
    });
    throw new Error("Booking payment recovery is unavailable.");
  }

  const outcomes = [];
  for (let start = 0; start < attempts.length; start += 3) {
    outcomes.push(
      ...(await Promise.all(
        attempts
          .slice(start, start + 3)
          .map((attempt) => refreshPalplussBookingAttempt(attempt, config)),
      )),
    );
  }
  return {
    checked: attempts.length,
    reconciled: outcomes.filter(
      (outcome) => outcome === "settled" || outcome === "failed",
    ).length,
  };
}

export async function startBookingPalplussCollection(
  bookingId: string,
  customerId: string,
  inputPhone: string,
): Promise<InitiatePaymentResult> {
  const phone = normalizePalplussPhone(inputPhone);
  if (!phone)
    return {
      success: false,
      error: "Enter a valid Kenyan M-Pesa phone number.",
    };

  const config = getPalplussCollectionConfig();
  const channelId = config?.bookingChannelId;
  if (!config || !channelId)
    return {
      success: false,
      error:
        "M-Pesa payments are temporarily unavailable. Please try again later.",
    };

  const admin = createAdminClient();
  const idempotencyKey = randomUUID();
  const reference = `B${randomUUID().replace(/-/g, "").slice(0, 11).toUpperCase()}`;
  const { data, error } = await admin.rpc("reserve_booking_palpluss_payment", {
    p_booking_id: bookingId,
    p_customer_id: customerId,
    p_reference: reference,
    p_channel_id: channelId,
    p_phone: phone,
    p_idempotency_key: idempotencyKey,
  });
  if (error) {
    console.error("[Payments] Could not reserve a PalPluss booking payment", {
      code: error.code,
    });
    return {
      success: false,
      error:
        "We couldn’t start the payment. Check your booking before trying again.",
    };
  }

  const reservation = data as {
    outcome?: string;
    payment_id?: string;
    amount?: number;
  } | null;
  const paymentId = reservation?.payment_id;
  if (reservation?.outcome === "open" && paymentId) {
    return {
      success: true,
      paymentId,
      customerMessage:
        "A payment is already pending. Check its status before sending a new prompt.",
    };
  }
  if (
    reservation?.outcome !== "reserved" ||
    !paymentId ||
    !Number.isFinite(reservation.amount) ||
    reservation.amount === undefined
  ) {
    const messages: Record<string, string> = {
      not_found: "Booking not found.",
      already_paid: "This booking already has a payment recorded.",
      not_payable: "This booking is currently unavailable for M-Pesa payment.",
    };
    return {
      success: false,
      error:
        messages[reservation?.outcome || ""] ||
        "M-Pesa payments are temporarily unavailable. Please try again later.",
    };
  }

  const pending: InitiatePaymentResult = {
    success: true,
    paymentId,
    customerMessage:
      "We’re checking whether the prompt was sent. If you receive it, check the amount before approving.",
  };

  try {
    const transaction = await initiatePalplussStk(config, {
      phone,
      amount: reservation.amount,
      channelId,
      reference,
      description: "MitaSafi Pay",
      idempotencyKey,
    });
    // Initiation can only prove acceptance. A later authenticated GET determines the result.
    const applied = await applyBookingPalplussTransaction({
      ...transaction,
      status: "PENDING",
      receipt: null,
    });
    if (applied === "pending" || applied === "duplicate") {
      refreshBookingPayment(bookingId);
      return {
        success: true,
        paymentId,
        customerMessage: "Check your phone for the M-Pesa prompt.",
      };
    }
  } catch (gatewayError) {
    if (gatewayError instanceof PalplussApiError && gatewayError.definitive) {
      const { data: rejected, error: rejectionError } = await admin.rpc(
        "reject_booking_palpluss_start",
        { p_payment_id: paymentId },
      );
      if (rejected && !rejectionError) {
        refreshBookingPayment(bookingId);
        return {
          success: false,
          paymentId,
          error: "M-Pesa could not send the prompt. Please try again shortly.",
        };
      }
    }
  }

  // No second STK request is sent after an indeterminate result. The webhook or status lookup can recover the first.
  const { error: reviewError } = await admin
    .from("booking_payments")
    .update({
      needs_reconciliation: true,
      reconciliation_note: unknownStartNote,
    })
    .eq("id", paymentId)
    .in("status", ["pending", "processing"])
    .is("reconciliation_note", null);
  if (reviewError)
    console.error("[Payments] Could not flag uncertain booking initiation", {
      paymentId,
      code: reviewError.code,
    });
  refreshBookingPayment(bookingId);
  return pending;
}
