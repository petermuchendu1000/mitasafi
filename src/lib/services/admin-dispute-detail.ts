import "server-only";

import { requireAdmin } from "@/lib/identity/require-admin";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { disputeEvidenceReference } from "@/lib/storage/dispute-evidence";
import { createSignedUrl } from "@/lib/storage/signed-url";
import { createAdminClient } from "@/lib/supabase/admin";

export async function getAdminDisputeDetail(disputeId: string) {
  const unavailable = { kind: "error" } as const;
  const missing = { kind: "missing" } as const;
  const id = sanitizeUUID(disputeId);
  if (!id) return missing;

  try {
    const { error: authError } = await requireAdmin();
    if (authError) return unavailable;
    const admin = createAdminClient();
    const { data: dispute, error } = await admin
      .from("booking_disputes")
      .select(
        `
      id, booking_id, reported_by_role, dispute_type, severity, description,
      desired_resolution, status, resolution, resolved_at, refund_amount, refund_status,
      refund_review_reason, refund_payment_id, refund_confirmed_at,
      created_at, updated_at, evidence_urls,
      booking:bookings!booking_disputes_booking_id_fkey (
        status, agreed_price, currency, scheduled_start, completed_at,
        customer:profiles!bookings_customer_id_fkey(full_name),
        provider:service_providers!bookings_provider_id_fkey(business_name),
        service:services!bookings_service_id_fkey(name)
      )
    `,
      )
      .eq("id", id)
      .maybeSingle();
    if (error) {
      console.error("[Admin disputes] Case lookup failed", error.code);
      return unavailable;
    }
    if (!dispute) return missing;

    const isRefundCandidate =
      dispute.status === "investigating" &&
      dispute.refund_status === null &&
      !dispute.refund_amount &&
      !dispute.refund_payment_id;
    const hasOutcome =
      dispute.refund_status === "approved" ||
      (dispute.refund_status === "processed" && dispute.refund_confirmed_at);
    const [timeline, payments, decisions, refundSource, refundOutcome] = await Promise.all([
      admin
        .from("booking_status_history")
        .select("id, from_status, to_status, created_at")
        .eq("booking_id", dispute.booking_id)
        .order("created_at", { ascending: false, nullsFirst: false })
        .order("id")
        .limit(25),
      admin
        .from("booking_payments")
        .select(
          "id, status, amount, currency, created_at, needs_reconciliation, amount_mismatch",
        )
        .eq("booking_id", dispute.booking_id)
        .order("created_at", { ascending: false })
        .order("id")
        .limit(5),
      admin
        .from("audit_log")
        .select("id, action, created_at")
        .eq("entity_type", "booking_dispute")
        .eq("entity_id", dispute.id)
        .in("action", [
          "booking_dispute_investigating",
          "booking_dispute_resolved",
          "booking_dispute_closed",
          "booking_dispute_refund_referred",
          "booking_dispute_refund_declined",
          "booking_dispute_refund_approved",
          "booking_dispute_refund_processed",
        ])
        .order("created_at", { ascending: true, nullsFirst: false })
        .order("id"),
      isRefundCandidate
        ? admin
            .from("booking_payments")
            .select("id", { count: "exact", head: true })
            .eq("booking_id", dispute.booking_id)
            .eq("status", "completed")
            .eq("payment_method", "mpesa")
            .eq("currency", "KES")
            .gt("amount", 0)
            .eq("needs_reconciliation", false)
            .eq("amount_mismatch", false)
            .not("confirmed_at", "is", null)
            .not("mpesa_receipt_number", "is", null)
            .in("settlement_verified_by", [
              "authoritative_query",
              "manual_reconciliation",
            ])
        : null,
      hasOutcome
        ? admin
            .from("booking_dispute_refund_outcomes")
            .select("approved_at, proof_reference")
            .eq("dispute_id", dispute.id)
            .maybeSingle()
        : null,
    ]);

    if (
      timeline.error ||
      payments.error ||
      decisions.error ||
      refundSource?.error ||
      refundOutcome?.error
    ) {
      console.error(
        "[Admin disputes] Context lookup incomplete",
        timeline.error?.code,
        payments.error?.code,
        decisions.error?.code,
        refundSource?.error?.code,
        refundOutcome?.error?.code,
      );
    }
    const {
      evidence_urls: evidence,
      refund_payment_id: refundPayment,
      ...report
    } = dispute;
    return {
      kind: "found",
      report,
      evidenceCount: Array.isArray(evidence) ? evidence.length : 0,
      timeline: timeline.error ? null : timeline.data,
      payments: payments.error ? null : payments.data,
      decisions: decisions.error ? null : decisions.data,
      refundSourceEligible:
        refundSource && !refundSource.error ? refundSource.count === 1 : null,
      refundCanDecline:
        dispute.refund_status === "pending" &&
        Boolean(refundPayment && dispute.refund_review_reason?.trim()),
      refundPaymentId: refundPayment,
      refundOutcome: refundOutcome?.error
        ? null
        : (refundOutcome?.data ?? null),
      refundOutcomeUnavailable: Boolean(refundOutcome?.error),
    } as const;
  } catch (error) {
    console.error(
      "[Admin disputes] Case read failed",
      error instanceof Error ? error.name : "unknown",
    );
    return unavailable;
  }
}

export async function getAdminDisputeEvidence(
  disputeId: string,
  index: number,
) {
  const id = sanitizeUUID(disputeId);
  if (!id || !Number.isSafeInteger(index) || index < 0) return null;
  const { error: authError } = await requireAdmin();
  if (authError) return null;

  const { data, error } = await createAdminClient()
    .from("booking_disputes")
    .select("booking_id, reported_by, evidence_urls")
    .eq("id", id)
    .maybeSingle();
  if (error || !data || !Array.isArray(data.evidence_urls)) return null;

  const reference = disputeEvidenceReference(
    data.evidence_urls[index],
    data.reported_by,
    data.booking_id,
  );
  return reference
    ? createSignedUrl(reference.bucket, reference.path, 90)
    : null;
}
