import "server-only";

import { requireAdmin } from "@/lib/identity/require-admin";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createAdminClient } from "@/lib/supabase/admin";

export async function getAdminPaymentDetail(paymentId: string) {
  const missing = { kind: "missing" } as const;
  const unavailable = { kind: "error" } as const;
  const id = sanitizeUUID(paymentId);
  if (!id) return missing;

  try {
    const { error: authError } = await requireAdmin();
    if (authError) return unavailable;
    const admin = createAdminClient();
    const { data: payment, error } = await admin
      .from("booking_payments")
      .select(
        `
        id, booking_id, payer_id, provider_id, status, payment_method, amount, currency, platform_fee,
        provider_amount, initiated_at, confirmed_at, failed_at, refunded_at, updated_at,
        mpesa_checkout_request_id, mpesa_receipt_number, mpesa_phone, settlement_verified_by,
        collection_gateway, palpluss_reference, palpluss_transaction_id, reconciliation_note,
        amount_mismatch, claimed_amount, needs_reconciliation, reconciliation_reviewed_at,
        settlement_conflict:metadata->>settlement_conflict,
        booking:bookings!booking_payments_booking_id_fkey (
          status, payment_status, currency, customer_id, provider_id,
          service:services!bookings_service_id_fkey (name)
        ),
        payer:profiles!booking_payments_payer_id_fkey (full_name),
        provider:service_providers!booking_payments_provider_id_fkey (business_name)
      `,
      )
      .eq("id", id)
      .maybeSingle();
    if (error) {
      console.error("[Admin payments] Payment read failed", error.code);
      return unavailable;
    }
    if (!payment) return missing;

    const [ledger, history, attempts, otherSettlement, disputes, queueState] =
      await Promise.all([
        admin
          .from("provider_wallet_ledger")
          .select("amount, created_at, provider_id")
          .eq("payment_id", id)
          .eq("entry_type", "credit_payment")
          .maybeSingle(),
        admin
          .from("audit_log")
          .select(
            "id, action, created_at, details, operator:profiles!audit_log_user_id_fkey(full_name)",
          )
          .eq("entity_type", "booking_payment")
          .eq("entity_id", id)
          .like("action", "booking_payment_reconciliation_%")
          .order("created_at", { ascending: false, nullsFirst: false })
          .order("id")
          .limit(30),
        admin
          .from("booking_payments")
          .select("id, amount, currency, status, created_at")
          .eq("booking_id", payment.booking_id)
          .neq("id", id)
          .order("created_at", { ascending: false })
          .order("id")
          .limit(10),
        admin
          .from("booking_payments")
          .select("id", { count: "exact", head: true })
          .eq("booking_id", payment.booking_id)
          .neq("id", id)
          .in("status", ["completed", "refunded"]),
        admin
          .from("booking_disputes")
          .select("id, status")
          .eq("booking_id", payment.booking_id)
          .order("created_at", { ascending: false, nullsFirst: false })
          .order("id")
          .limit(8),
        admin
          .from("admin_booking_payment_queue")
          .select("stale, booking_out_of_sync")
          .eq("payment_id", id)
          .maybeSingle(),
      ]);

    if (
      ledger.error ||
      history.error ||
      attempts.error ||
      otherSettlement.error ||
      disputes.error ||
      queueState.error
    ) {
      console.error(
        "[Admin payments] Reconciliation context incomplete",
        ledger.error?.code,
        history.error?.code,
        attempts.error?.code,
        otherSettlement.error?.code,
        disputes.error?.code,
        queueState.error?.code,
      );
    }

    const {
      payer_id: payerId,
      provider_id: providerId,
      mpesa_phone: phone,
      booking,
      ...details
    } = payment;
    const phoneSuffix = phone?.replace(/\D/g, "").match(/\d{4}$/)?.[0] ?? null;
    return {
      kind: "found",
      payment: details,
      phoneSuffix,
      booking: booking
        ? {
            status: booking.status,
            paymentStatus: booking.payment_status,
            currency: booking.currency,
            serviceName: booking.service?.name ?? null,
            partiesMatch:
              booking.customer_id === payerId &&
              booking.provider_id === providerId,
          }
        : null,
      ledger:
        ledger.error || !ledger.data
          ? null
          : {
              amount: ledger.data.amount,
              created_at: ledger.data.created_at,
              matches:
                ledger.data.amount === payment.provider_amount &&
                ledger.data.provider_id === providerId,
            },
      history: history.error ? null : history.data,
      attempts: attempts.error ? null : attempts.data,
      hasOtherSettlement:
        otherSettlement.error || otherSettlement.count === null
          ? null
          : otherSettlement.count > 0,
      disputes: disputes.error ? null : disputes.data,
      ledgerAvailable: !ledger.error,
      queueState: queueState.error ? null : queueState.data,
    } as const;
  } catch (error) {
    console.error(
      "[Admin payments] Case read failed",
      error instanceof Error ? error.name : "unknown",
    );
    return unavailable;
  }
}
