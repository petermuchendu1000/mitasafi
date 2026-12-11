"use server";

// =============================================================================
// MITASAFI: PAYMENT SERVER ACTIONS (M6)
// =============================================================================
// Server-side payment operations for the booking payment flow.
//
// PalPluss handles new M-Pesa attempts. Daraja status checks still support
// payments initiated before the cutover. Both use the same booking ledger.
//
// All operations use createAdminClient() since:
//   - Payments must be written across multiple users' data
//   - Wallet credits require elevated access
//   - Booking status updates need audit context
//
// Each action follows the same pattern as booking-lifecycle.ts:
//   authenticate → verify ownership → validate state → execute → notify → revalidate
// =============================================================================

import { createAdminClient } from "@/lib/supabase/admin";
import {
  TERMINAL_STK_FAILURE_CODES,
  parseStkResultCode,
} from "@/lib/payments/result-codes";
import { getCachedUser, getCachedProviderId } from "@/lib/cache/queries";
import { queryStkPushStatus } from "@/lib/payments/mpesa";
import {
  refreshPalplussBookingAttempt,
  startBookingPalplussCollection,
} from "@/lib/services/palpluss-booking-collections";
import { revalidatePath } from "next/cache";
import { payoutMpesaReceipt, payoutRequestReference, providerPayoutDispatchesSchema } from "@/lib/payments/provider-payout-status";
import type {
  InitiatePaymentResult,
  PaymentStatusResult,
  PayoutRequestResult,
  PaymentMethodType,
  EarningsSummary,
  EarningsTransaction,
  Payment,
} from "@/types/payments";
import { getVisitFields, parseVisitTime } from "@/lib/booking-time";
import { formatPayoutAmount, payoutAmountError, payoutPhone } from "@/lib/payments/payout";

// =============================================================================
// 1. INITIATE PAYMENT
// =============================================================================

/** Initiate a PalPluss M-Pesa STK Push for an authenticated booking customer. */
export async function initiatePayment(
  bookingId: string,
  phoneNumber: string,
  paymentMethod: PaymentMethodType = "mpesa",
): Promise<InitiatePaymentResult> {
  try {
    const { user, error: authError } = await getCachedUser();
    if (authError || !user) {
      return { success: false, error: "Please sign in to make a payment." };
    }
    if (paymentMethod !== "mpesa") {
      return { success: false, error: "Choose M-Pesa to pay for this booking." };
    }
    return await startBookingPalplussCollection(bookingId, user.id, phoneNumber);
  } catch {
    console.error("[Payments] Booking payment initiation failed");
    return { success: false, error: "We couldn’t confirm the payment request. Check the booking’s payment status." };
  }
}

// =============================================================================
// 2. PROCESS PAYMENT CALLBACK (called from API route)
// =============================================================================

// processPaymentCallback moved to ./payments-internal.ts so it is reachable
// only through the M-Pesa callback route, which performs the IP and config
// checks, rather than directly as a Server Action.

// =============================================================================
// 3. CHECK PAYMENT STATUS
// =============================================================================

/**
 * Get the current status of a payment.
 *
 * Reads the last recorded state without making an external gateway request.
 */
export async function getPaymentStatus(
  paymentId: string,
): Promise<PaymentStatusResult> {
  try {
    const { user, error: authError } = await getCachedUser();
    if (authError || !user) {
      return { success: false, error: "Please sign in." };
    }

    const admin = createAdminClient();

    const { data: payment, error } = await admin
      .from("booking_payments")
      .select("*")
      .eq("id", paymentId)
      .single();

    if (error || !payment) {
      return { success: false, error: "Payment not found." };
    }

    // Verify the caller is either the payer or the provider
    if (payment.payer_id !== user.id) {
      const { data: provider } = await admin
        .from("service_providers")
        .select("user_id")
        .eq("id", payment.provider_id)
        .single();

      if (!provider || provider.user_id !== user.id) {
        return { success: false, error: "Access denied." };
      }
    }

    return { success: true, payment: payment as unknown as Payment };
  } catch (err) {
    console.error("[Payments] getPaymentStatus error:", err);
    return {
      success: false,
      error:
        err instanceof Error ? err.message : "Failed to get payment status.",
    };
  }
}

/**
 * Poll M-Pesa for the latest status of a pending payment.
 * Used when the callback hasn't arrived yet.
 */
export async function pollPaymentStatus(
  paymentId: string,
): Promise<PaymentStatusResult> {
  try {
    const { user, error: authError } = await getCachedUser();
    if (authError || !user) {
      return { success: false, error: "Please sign in." };
    }

    const admin = createAdminClient();

    const { data: payment, error } = await admin
      .from("booking_payments")
      .select("*")
      .eq("id", paymentId)
      .single();

    if (error || !payment) {
      return { success: false, error: "Payment not found." };
    }

    if (payment.payer_id !== user.id) {
      return { success: false, error: "Access denied." };
    }

    if (payment.status !== "pending" && payment.status !== "processing") {
      return { success: true, payment: payment as unknown as Payment };
    }

    if (payment.collection_gateway === "palpluss") {
      await refreshPalplussBookingAttempt(payment);
      const { data: latest } = await admin.from("booking_payments").select("*").eq("id", paymentId).single();
      return { success: true, payment: (latest || payment) as unknown as Payment };
    }

    if (!payment.mpesa_checkout_request_id) {
      return { success: true, payment: payment as unknown as Payment };
    }

    // Query Daraja for an attempt created before the PalPluss cutover. This is the SAME authoritative source the callback path
    // now requires, so settling here is not a second mechanism — it is the
    // same one, reached without waiting for an inbound request. That matters
    // because the callback is forgeable and may also simply never arrive:
    // previously this function deliberately wrote nothing ("let the callback
    // handle it"), which left genuinely-paid bookings stuck at 'pending' with
    // no path to resolution, since no cron or admin surface could settle them.
    const queryResult = await queryStkPushStatus(
      payment.mpesa_checkout_request_id,
    );

    // NOTE: the old condition here was `queryResult.success &&
    // queryResult.resultCode`, and ResultCode 0 means SUCCESS — which is
    // falsy. So the branch was skipped in exactly the case that mattered.
    const polledCode = parseStkResultCode(queryResult.resultCode);

    if (queryResult.success && polledCode !== null) {
      if (polledCode === 0) {
        // Confirmed paid. Settle through the same atomic, exactly-once path as
        // the callback; if the callback already settled it, the compare-and-set
        // inside returns 'not_settleable' and nothing is credited twice.
        const { data: settleResult, error: settleError } = await admin.rpc(
          "settle_booking_payment",
          {
            p_payment_id: payment.id,
            // Omitted, not nulled: stkpushquery returns neither a receipt nor
            // an amount, and settle_booking_payment coalesces so an absent
            // receipt cannot erase one a callback already recorded.
            p_result_code: polledCode,
            p_result_desc:
              queryResult.resultDesc ?? "Confirmed by status query",
            p_verified_by: "authoritative_query",
          },
        );

        if (settleError) {
          console.error("[Payments] Poll settlement failed:", settleError);
        } else {
          console.log("[Payments] Poll settled payment:", {
            paymentId,
            outcome: (settleResult as { outcome?: string } | null)?.outcome,
          });
        }
      } else if (TERMINAL_STK_FAILURE_CODES.has(polledCode)) {
        // A definite, terminal failure (cancelled, timed out, wrong PIN...).
        // Anything else — e.g. 1037 "request in progress" — is left open.
        const { error: failError } = await admin.rpc("fail_booking_payment", {
          p_payment_id: payment.id,
          p_result_code: polledCode,
          p_result_desc: queryResult.resultDesc ?? "Payment failed",
        });
        if (failError) {
          console.error("[Payments] Poll failure recording failed:", failError);
        }
      } else {
        console.log("[Payments] Poll: payment still in progress:", {
          paymentId,
          resultCode: polledCode,
          desc: queryResult.resultDesc,
        });
      }
    }

    // Return current DB state (callback may have arrived between poll and response)
    const { data: freshPayment } = await admin
      .from("booking_payments")
      .select("*")
      .eq("id", paymentId)
      .single();

    return {
      success: true,
      payment: (freshPayment || payment) as unknown as Payment,
    };
  } catch (err) {
    console.error("[Payments] pollPaymentStatus error:", err);
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to poll payment.",
    };
  }
}

// =============================================================================
// 4. PROVIDER EARNINGS QUERIES
// =============================================================================

/**
 * Get the earnings summary for the authenticated provider.
 */
export async function getProviderEarnings(): Promise<{
  summary: EarningsSummary;
  error: string | null;
}> {
  const emptySummary: EarningsSummary = {
    totalEarnings: null,
    walletBalance: null,
    pendingPayouts: null,
    thisMonthEarnings: null,
  };

  try {
    const { providerId, error } = await getCachedProviderId();
    if (error || !providerId) {
      return { summary: emptySummary, error: "Provider profile not found." };
    }

    const admin = createAdminClient();
    const now = new Date();
    const month = getVisitFields(now).date.slice(0, 7);
    const monthStart = parseVisitTime(`${month}-01`, "00:00")!.toISOString();

    const [wallet, monthEarnings, pendingPayouts] = await Promise.all([
      admin
        .from("service_providers")
        .select("wallet_balance, total_earnings")
        .eq("id", providerId)
        .single(),
      sumEarningsRows(
        (start, end) =>
          admin
            .from("booking_payments")
            .select("provider_amount")
            .eq("provider_id", providerId)
            .eq("status", "completed")
            .gte("confirmed_at", monthStart)
            .lte("confirmed_at", now.toISOString())
            .order("confirmed_at")
            .order("id")
            .range(start, end),
        (row) => row.provider_amount,
      ),
      sumEarningsRows(
        (start, end) =>
          admin
            .from("provider_payouts")
            .select("amount")
            .eq("provider_id", providerId)
            .in("status", ["pending", "processing"])
            .order("id")
            .range(start, end),
        (row) => row.amount,
      ),
    ]);

    if (wallet.error)
      console.error("[Payments] Could not load wallet balance:", wallet.error);
    const summary = {
      totalEarnings: wallet.data?.total_earnings ?? null,
      walletBalance: wallet.data?.wallet_balance ?? null,
      pendingPayouts,
      thisMonthEarnings: monthEarnings,
    };

    return {
      summary,
      error: Object.values(summary).some((value) => value == null)
        ? "Some earnings information is unavailable."
        : null,
    };
  } catch (error) {
    console.error("[Payments] Could not load earnings:", error);
    return { summary: emptySummary, error: "Couldn’t load earnings." };
  }
}

async function sumEarningsRows<T>(
  read: (
    start: number,
    end: number,
  ) => PromiseLike<{ data: T[] | null; error: unknown }>,
  amount: (row: T) => number,
) {
  const pageSize = 500;
  let cents = 0;
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await read(start, start + pageSize - 1);
    if (error || !data) {
      console.error("[Payments] Could not load earnings totals:", error);
      return null;
    }
    for (const row of data) cents += Math.round(amount(row) * 100);
    if (data.length < pageSize) return cents / 100;
  }
}

/** Reads a chronological page of activity for the signed-in provider. */
export async function getProviderTransactions(params?: {
  type?: "payment" | "payout" | "all";
  before?: { date: string; id: string };
}): Promise<{
  transactions: EarningsTransaction[];
  hasMore: boolean;
  error: string | null;
}> {
  try {
    const [{ providerId, error }, { user }] = await Promise.all([getCachedProviderId(), getCachedUser()]);
    if (error || !providerId || !user) {
      return {
        transactions: [],
        hasMore: false,
        error: "Provider profile not found.",
      };
    }

    const type = params?.type ?? "all";
    const before = params?.before;
    const historyLimit = 20;
    const admin = createAdminClient();
    // Both tables use the same ordering so the last visible row can serve as a cursor.
    const cutoff =
      before &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[-+]\d\d:\d\d)$/.test(
        before.date,
      ) &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(before.id) &&
      Number.isFinite(Date.parse(before.date))
        ? `created_at.lt.${before.date},and(created_at.eq.${before.date},id.lt.${before.id})`
        : null;
    const payments = admin
      .from("booking_payments")
      .select(
        "id, provider_amount, status, platform_fee, mpesa_receipt_number, booking_id, created_at, payment_method",
      )
      .eq("provider_id", providerId)
      .eq("status", "completed")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(historyLimit + 1);
    const payouts = admin
      .from("provider_payouts")
      .select(
        `id, amount, status, mpesa_receipt_number, reference, created_at, payout_method, mpesa_phone,
         wallet_returns:provider_wallet_ledger!provider_wallet_ledger_payout_id_fkey(amount)`,
      )
      .eq("provider_id", providerId)
      .eq("wallet_returns.provider_id", providerId)
      .eq("wallet_returns.entry_type", "reversal_payout")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(historyLimit + 1);
    const [paymentResult, payoutResult] = await Promise.all([
      type === "payout" ? null : cutoff ? payments.or(cutoff) : payments,
      type === "payment" ? null : cutoff ? payouts.or(cutoff) : payouts,
    ]);

    if (paymentResult?.error || payoutResult?.error) {
      throw paymentResult?.error ?? payoutResult?.error;
    }

    const items: EarningsTransaction[] = [
      ...(paymentResult?.data ?? []).map((item) => ({
        id: item.id,
        type: "payment" as const,
        amount: item.provider_amount,
        status: item.status,
        method: item.payment_method,
        platformFee: item.platform_fee,
        reference: item.mpesa_receipt_number,
        bookingId: item.booking_id,
        createdAt: item.created_at,
      })),
      ...(payoutResult?.data ?? []).map((item) => ({
        id: item.id,
        type: "payout" as const,
        amount: -item.amount,
        status: item.status,
        method: item.payout_method,
        platformFee: null,
        reference: payoutRequestReference(item.reference),
        receipt: payoutMpesaReceipt(item.mpesa_receipt_number),
        destinationLastFour: item.mpesa_phone ? payoutPhone(item.mpesa_phone)?.slice(-4) : undefined,
        bookingId: null,
        createdAt: item.created_at,
        walletReturned: (item.status === "failed" || item.status === "cancelled") &&
          item.wallet_returns.length === 1 && item.wallet_returns[0].amount === item.amount,
      })),
    ];
    items.sort(
      (a, b) =>
        // The DB uses one time zone for serialized timestamps. Compare the whole
        // value on millisecond ties to keep PostgreSQL's microsecond ordering.
        Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
        b.createdAt.localeCompare(a.createdAt) ||
        b.id.localeCompare(a.id),
    );

    const transactions = items.slice(0, historyLimit);
    const payoutIds = transactions.filter((item) => item.type === "payout").map((item) => item.id);
    if (payoutIds.length) {
      const { data, error: dispatchError } = await admin.rpc("get_provider_payout_dispatches", {
        p_payout_ids: payoutIds,
        p_actor_id: user.id,
      });
      const projected = providerPayoutDispatchesSchema.safeParse(data);
      if (!dispatchError && projected.success) {
        const byId = new Map(projected.data.map((item) => [item.payout_id, item]));
        for (const transaction of transactions) {
          const dispatch = transaction.type === "payout" ? byId.get(transaction.id) : undefined;
          if (!dispatch) continue;
          transaction.dispatchState = dispatch.state;
          transaction.destinationLastFour = dispatch.last_four ?? transaction.destinationLastFour;
        }
      } else {
        console.error("[Payments] Payout status read failed", dispatchError?.code ?? "invalid-projection");
      }
    }

    return {
      transactions,
      hasMore: items.length > historyLimit,
      error: null,
    };
  } catch (error) {
    console.error("[Payments] Could not load activity:", error);
    return {
      transactions: [],
      hasMore: false,
      error: "Couldn’t load payment activity.",
    };
  }
}

// =============================================================================
// 5. PAYOUT REQUEST
// =============================================================================

/**
 * Request a payout from the provider's wallet balance.
 *
 * Prerequisites:
 *   - Provider must have sufficient wallet_balance
 *   - Amount must be at least KES 100 (M-Pesa minimum)
 *   - No existing pending payout
 */
export async function requestPayout(
  amount: number,
  payoutMethod: PaymentMethodType = "mpesa",
  mpesaPhone?: string,
): Promise<PayoutRequestResult> {
  try {
    const { user, error: authError } = await getCachedUser();
    if (authError || !user) {
      return { success: false, error: "Please sign in." };
    }

    const { providerId, error: providerError } = await getCachedProviderId();
    if (providerError || !providerId) {
      return { success: false, error: "Provider profile not found." };
    }

    if (typeof amount !== "number") {
      return { success: false, error: "Enter a valid payout amount." };
    }
    const amountError = payoutAmountError(amount);
    if (amountError) return { success: false, error: amountError };
    if (payoutMethod !== "mpesa") {
      return { success: false, error: "Choose M-Pesa for this payout." };
    }

    const admin = createAdminClient();

    const { data: provider, error: providerFetchError } = await admin
      .from("service_providers")
      .select("phone")
      .eq("id", providerId)
      .single();
    if (providerFetchError || !provider) {
      return { success: false, error: "Couldn’t open your provider account. Try again." };
    }
    const number = mpesaPhone ?? provider.phone;
    const normalizedPhone = typeof number === "string" ? payoutPhone(number) : null;
    if (!normalizedPhone) {
      return { success: false, error: "Enter a valid Kenyan M-Pesa number." };
    }

    const reference = `PO-${crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`;

    // One transaction: balance check under a row lock, payout row, wallet
    // debit, and the ledger entry. All of it, or none of it.
    //
    // WHAT WAS WRONG: the debit and the payout insert were two separate
    // transactions. If the process died between them — a serverless timeout is
    // enough — the provider's wallet was debited with no payout record
    // anywhere, and the compensating re-credit could not run because the code
    // that would have run it was already gone. That was the only genuinely
    // unrecoverable money-loss path in the system.
    //
    // The old compensating path was also wrong in its own right: it re-credited
    // via credit_provider_wallet, which increments total_earnings as well, so
    // every failed payout request permanently inflated the provider's lifetime
    // earnings figure. A payout moves money out of the wallet; it does not
    // un-earn it. request_provider_payout touches wallet_balance only.
    const { data: payoutResult, error: payoutError } = await admin.rpc(
      "request_provider_payout",
      {
        p_provider_id: providerId,
        p_amount: amount,
        p_payout_method: payoutMethod,
        p_mpesa_phone: normalizedPhone,
        p_reference: reference,
      },
    );

    if (payoutError) {
      console.error("[Payments] Payout request error:", payoutError);
      return {
        success: false,
        checkActivity: true,
        error: "We couldn’t confirm the request. Check your payout activity before trying again.",
      };
    }

    const result = payoutResult as {
      outcome?: string;
      payout_id?: string;
      available?: number;
      balance_after?: number;
    } | null;

    if (result?.outcome === "insufficient_balance") {
      return {
        success: false,
        error: `Your available balance is ${formatPayoutAmount(Number(result.available ?? 0))}. Choose a lower amount.`,
      };
    }

    if (result?.outcome === "payout_already_open") {
      return {
        success: false,
        error:
          "You already have a pending payout. Please wait for it to be processed.",
      };
    }

    if (result?.outcome !== "requested" || !result.payout_id) {
      console.error("[Payments] Unexpected payout outcome:", result);
      return { success: false, checkActivity: true, error: "We couldn’t confirm the request. Check your payout activity before trying again." };
    }

    revalidatePath("/dashboard/provider/earnings");

    return {
      success: true,
      payoutId: result.payout_id,
      reference,
      balanceAfter: typeof result.balance_after === "number" ? result.balance_after : null,
    };
  } catch (err) {
    console.error("[Payments] requestPayout error:", err);
    return {
      success: false,
      checkActivity: true,
      error: "We couldn’t confirm the request. Check your payout activity before trying again.",
    };
  }
}

// =============================================================================
// 6. CUSTOMER PAYMENT HISTORY
// =============================================================================

/**
 * Get payment details for a specific booking (customer view).
 */
export async function getBookingPayments(bookingId: string): Promise<{
  payments: Pick<Payment, "id" | "status" | "amount" | "currency" | "payment_method" | "collection_gateway" | "mpesa_receipt_number" | "mpesa_phone" | "failure_reason" | "created_at" | "confirmed_at">[];
  error: string | null;
}> {
  try {
    const { user, error: authError } = await getCachedUser();
    if (authError || !user) {
      return { payments: [], error: "Please sign in." };
    }

    const admin = createAdminClient();

    // Verify the caller owns this booking
    const { data: booking } = await admin
      .from("bookings")
      .select("customer_id, provider_id")
      .eq("id", bookingId)
      .single();

    if (!booking) {
      return { payments: [], error: "Booking not found." };
    }

    // Allow both customer and provider to view payments
    const isCustomer = booking.customer_id === user.id;
    const isProvider = await (async () => {
      if (isCustomer || !booking.provider_id) return false;
      const { data: sp } = await admin
        .from("service_providers")
        .select("user_id")
        .eq("id", booking.provider_id)
        .single();
      return sp?.user_id === user.id;
    })();

    if (!isCustomer && !isProvider) {
      return { payments: [], error: "Access denied." };
    }

    const { data: payments, error } = await admin
      .from("booking_payments")
      .select("id, status, amount, currency, payment_method, collection_gateway, mpesa_receipt_number, mpesa_phone, failure_reason, created_at, confirmed_at")
      .eq("booking_id", bookingId)
      .order("created_at", { ascending: false });

    if (error) {
      return { payments: [], error: error.message };
    }

    return { payments: payments || [], error: null };
  } catch (err) {
    console.error("[Payments] getBookingPayments error:", err);
    return {
      payments: [],
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}
