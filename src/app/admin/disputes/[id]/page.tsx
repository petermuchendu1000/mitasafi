import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, ExternalLink, Paperclip } from "lucide-react";
import { getBookingStatusConfig } from "@/lib/constants/booking";
import { DISPUTE_REASONS, DISPUTE_RESOLUTIONS } from "@/lib/constants/disputes";
import { getAdminDisputeDetail } from "@/lib/services/admin-dispute-detail";
import type { DesiredResolution, DisputeType } from "@/types/bookings";
import { auditHref } from "../../audit/audit-view";
import {
  disputeQueueHref,
  readDisputeQueueView,
  type DisputeQueueParams,
} from "../queue-view";
import { DisputeDecision, ReloadDisputeCase } from "./DisputeDecision";
import { RefundOutcomeForm } from "./RefundOutcomeForm";
import { RefundReviewForm } from "./RefundReviewForm";
import styles from "./case.module.css";

export const metadata: Metadata = { title: "Dispute details | MitaSafi Admin" };

const date = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi",
  dateStyle: "medium",
  timeStyle: "short",
});
const number = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 });
const caseLabels = new Map([
  ["open", "Open"],
  ["investigating", "Under review"],
  ["resolved", "Resolved"],
  ["closed", "Closed"],
]);
const paymentLabels = new Map([
  ["pending", "Pending"],
  ["processing", "Processing"],
  ["completed", "Paid"],
  ["failed", "Failed"],
  ["cancelled", "Cancelled"],
  ["refunded", "Refunded"],
]);
const refundLabels = new Map([
  ["pending", "Awaiting approval"],
  ["approved", "Awaiting payment confirmation"],
  ["rejected", "Declined"],
]);
const decisionLabels = new Map([
  ["booking_dispute_investigating", "Review started"],
  ["booking_dispute_resolved", "Outcome recorded"],
  ["booking_dispute_closed", "Case closed"],
  ["booking_dispute_refund_referred", "Refund referred for review"],
  ["booking_dispute_refund_declined", "Refund request declined"],
  ["booking_dispute_refund_approved", "Refund approved"],
  ["booking_dispute_refund_processed", "Confirmed refund recorded"],
]);

function DateTime({ value }: { value: string | null }) {
  if (!value || !Number.isFinite(Date.parse(value)))
    return <span>Date unavailable</span>;
  return <time dateTime={value}>{date.format(new Date(value))} EAT</time>;
}

export default async function AdminDisputeCasePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<DisputeQueueParams>;
}) {
  const [{ id }, filters] = await Promise.all([params, searchParams]);
  const view = readDisputeQueueView(filters);
  const back = disputeQueueHref(view);
  const data = await getAdminDisputeDetail(id);
  if (data.kind === "missing") notFound();

  if (data.kind === "error") {
    return (
      <section className={styles.workspace}>
        <Link className={styles.back} href={back}>
          <ArrowLeft size={17} aria-hidden="true" /> Disputes
        </Link>
        <header className={styles.heading}>
          <h1>Dispute details</h1>
        </header>
        <p role="alert">Couldn’t load this dispute.</p>
        <ReloadDisputeCase>Try again</ReloadDisputeCase>
      </section>
    );
  }

  const {
    report,
    evidenceCount,
    timeline,
    payments,
    decisions,
    refundSourceEligible,
    refundCanDecline,
    refundPaymentId,
    refundOutcome,
    refundOutcomeUnavailable,
  } = data;
  const { booking } = report;
  const status = report.status ?? "";
  const finished = status === "resolved" || status === "closed";
  const resolutionLabel =
    report.desired_resolution &&
    Object.hasOwn(DISPUTE_RESOLUTIONS, report.desired_resolution)
      ? DISPUTE_RESOLUTIONS[report.desired_resolution as DesiredResolution]
      : null;
  const reason = Object.hasOwn(DISPUTE_REASONS, report.dispute_type)
    ? DISPUTE_REASONS[report.dispute_type as DisputeType]
    : "Other booking issue";
  const reviewerAction =
    status === "open" || status === "investigating" ? status : null;
  const refundAwaitingDecision =
    report.refund_status === "pending" || report.refund_status === "approved";
  const refundConfirmedAt =
    report.refund_status === "processed" ? report.refund_confirmed_at : null;
  const refundWasRequested =
    report.desired_resolution === "full_refund" ||
    report.desired_resolution === "partial_refund";
  const bookingNeedsFollowUp = finished && booking?.status === "disputed";
  const hasPriority =
    report.dispute_type === "safety" || report.severity === "high";

  return (
    <div className={styles.workspace}>
      <Link className={styles.back} href={back}>
        <ArrowLeft size={17} aria-hidden="true" /> Disputes
      </Link>
      <header className={styles.heading}>
        <div className={styles.eyeline}>
          <span className={styles.state}>
            <span aria-hidden="true" />
            {caseLabels.get(status) ?? "Status unavailable"}
          </span>
          {hasPriority && (
            <span className={styles.urgent}>
              {report.dispute_type === "safety"
                ? "Safety concern"
                : "High priority"}
            </span>
          )}
        </div>
        <h1>{booking?.service?.name ?? "Booking dispute"}</h1>
        <p>
          Reported <DateTime value={report.created_at} />
        </p>
      </header>

      <div className={styles.grid}>
        <section
          className={styles.panel}
          aria-labelledby="dispute-report-title"
        >
          <header className={styles.sectionHeader}>
            <h2 id="dispute-report-title">The report</h2>
            <p>{reason}</p>
          </header>
          <p className={styles.prose}>{report.description}</p>
          <dl className={styles.reportFacts}>
            <div>
              <dt>Reported by</dt>
              <dd>
                {report.reported_by_role === "provider"
                  ? "Provider"
                  : report.reported_by_role === "customer"
                    ? "Customer"
                    : "Unavailable"}
              </dd>
            </div>
            {resolutionLabel && (
              <div>
                <dt>Requested outcome</dt>
                <dd>{resolutionLabel}</dd>
              </div>
            )}
          </dl>
          <div className={styles.files}>
            <h3>Evidence</h3>
            {evidenceCount ? (
              <ul role="list">
                {Array.from({ length: evidenceCount }, (_, index) => (
                  <li key={index}>
                    <a
                      href={`/admin/disputes/${report.id}/evidence/${index}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open photo ${index + 1} in a new tab`}
                    >
                      <Paperclip size={17} aria-hidden="true" /> Photo{" "}
                      {index + 1} <ExternalLink size={15} aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No photos attached.</p>
            )}
          </div>
        </section>

        <section
          className={styles.panel}
          aria-labelledby="dispute-booking-title"
        >
          <header className={styles.sectionHeader}>
            <h2 id="dispute-booking-title">Booking details</h2>
          </header>
          <dl className={styles.context}>
            <div>
              <dt>Booking status</dt>
              <dd>
                {booking
                  ? getBookingStatusConfig(booking.status).label
                  : "Unavailable"}
              </dd>
            </div>
            <div>
              <dt>Customer</dt>
              <dd>{booking?.customer?.full_name || "Name unavailable"}</dd>
            </div>
            <div>
              <dt>Provider</dt>
              <dd>
                {booking?.provider?.business_name || "No provider on record"}
              </dd>
            </div>
            {booking?.scheduled_start && (
              <div>
                <dt>Scheduled for</dt>
                <dd>
                  <DateTime value={booking.scheduled_start} />
                </dd>
              </div>
            )}
            {booking?.completed_at && (
              <div>
                <dt>Work completed</dt>
                <dd>
                  <DateTime value={booking.completed_at} />
                </dd>
              </div>
            )}
            {booking?.agreed_price != null && (
              <div>
                <dt>Agreed price</dt>
                <dd>
                  {booking.currency ?? "KES"}{" "}
                  {number.format(booking.agreed_price)}
                </dd>
              </div>
            )}
            <div>
              <dt>Booking ID</dt>
              <dd className={styles.reference}>{report.booking_id}</dd>
            </div>
            <div>
              <dt>Dispute ID</dt>
              <dd className={styles.reference}>{report.id}</dd>
            </div>
          </dl>
        </section>

        <section
          className={styles.panel}
          aria-labelledby="dispute-payment-title"
        >
          <header className={styles.sectionHeader}>
            <h2 id="dispute-payment-title">Payment activity</h2>
            {payments && payments.length === 5 && <p>Latest 5 attempts</p>}
          </header>
          {payments === null ? (
            <p role="status">
              Payment activity is unavailable. Reload to try again.
            </p>
          ) : payments.length === 0 ? (
            <p>No payment attempts on record.</p>
          ) : (
            <ul className={styles.activity} role="list">
              {payments.map((payment) => (
                <li key={payment.id}>
                  <div>
                    <strong>
                      {paymentLabels.get(payment.status) ?? "Unknown state"}
                    </strong>
                    {(payment.needs_reconciliation ||
                      payment.amount_mismatch) && (
                      <span className={styles.urgent}>
                        Payment needs reconciliation
                      </span>
                    )}
                  </div>
                  <span>
                    {payment.currency} {number.format(payment.amount)}
                  </span>
                  <DateTime value={payment.created_at} />
                    <Link
                      className={styles.back}
                      href={`/admin/payments/${payment.id}?status=all&reference=${report.booking_id}`}
                      prefetch={false}
                    >
                      View payment <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                </li>
              ))}
            </ul>
          )}
          {report.refund_status && (
            <div className={styles.refund}>
              <strong>Refund</strong>
              <span>
                {report.refund_status === "processed"
                  ? refundConfirmedAt
                    ? "Payment confirmed"
                    : "Previously recorded"
                  : refundLabels.get(report.refund_status) ??
                    "Check payment records"}
                {report.refund_amount !== null
                  ? ` · KES ${number.format(report.refund_amount)}${report.refund_status === "pending" || report.refund_status === "rejected" ? " proposed" : ""}`
                  : ""}
              </span>
              {refundConfirmedAt && (
                <p>Confirmed <DateTime value={refundConfirmedAt} /></p>
              )}
              {refundOutcome?.proof_reference && (
                <p>Refund receipt <span className={styles.reference}>{refundOutcome.proof_reference}</span></p>
              )}
              {report.refund_status === "processed" && !refundConfirmedAt && (
                <p>Payment confirmation is unavailable for this historical record.</p>
              )}
              {report.refund_review_reason && (
                <p className={styles.prose}>{report.refund_review_reason}</p>
              )}
              {refundPaymentId && (
                <Link
                  className={styles.back}
                  href={`/admin/payments/${refundPaymentId}?status=all&reference=${report.booking_id}`}
                  prefetch={false}
                >
                  View original payment <ArrowRight size={15} aria-hidden="true" />
                </Link>
              )}
            </div>
          )}
        </section>

        <section
          className={styles.panel}
          aria-labelledby="dispute-decision-title"
        >
          <header className={styles.sectionHeader}>
            <h2 id="dispute-decision-title">
              {finished ? "Outcome" : "Review decision"}
            </h2>
          </header>
          {finished ? (
            <>
              <p className={styles.prose}>
                {report.resolution || "No outcome note was recorded."}
              </p>
              {report.resolved_at && (
                <p>
                  <DateTime value={report.resolved_at} />
                </p>
              )}
              {bookingNeedsFollowUp && (
                <p className={styles.followup}>
                  Booking follow-up needed. The case decision is recorded and
                  the booking remains disputed.
                </p>
              )}
            </>
          ) : status === "investigating" && refundAwaitingDecision ? (
            <p className={styles.followup}>
              {report.refund_status === "approved"
                ? "The case stays open until finance records payment confirmation."
                : "Review the proposed amount before approving or declining the refund."}
            </p>
          ) : reviewerAction ? (
            <DisputeDecision
              key={`${status}-${report.updated_at}`}
              id={report.id}
              version={report.updated_at}
              status={reviewerAction}
            />
          ) : (
            <p role="status">Reload this case to check its review status.</p>
          )}
          {status === "investigating" &&
            report.refund_status === "pending" &&
            (refundCanDecline && report.refund_amount && report.updated_at ? (
              <RefundOutcomeForm
                key={`approve-${report.updated_at}`}
                id={report.id}
                version={report.updated_at}
                amount={report.refund_amount}
                mode="approve"
              />
            ) : (
              <p className={styles.followup}>
                Check the referral and original payment before approving.
              </p>
            ))}
          {status === "investigating" && refundCanDecline && (
            <RefundReviewForm
              key={report.updated_at}
              id={report.id}
              version={report.updated_at}
              mode="decline"
            />
          )}
          {status === "investigating" &&
            report.refund_status === "approved" &&
            (refundOutcome && report.refund_amount && report.updated_at ? (
              <RefundOutcomeForm
                key={`confirm-${report.updated_at}`}
                id={report.id}
                version={report.updated_at}
                amount={report.refund_amount}
                mode="confirm"
              />
            ) : (
              <p className={styles.followup}>
                {refundOutcomeUnavailable
                  ? "The approval record is unavailable. Reload to try again."
                  : "Check the approval history before recording a payment confirmation."}
              </p>
            ))}
          {status === "investigating" &&
            report.refund_status === null &&
            (refundSourceEligible ? (
              <RefundReviewForm
                key={report.updated_at}
                id={report.id}
                version={report.updated_at}
                mode="refer"
              />
            ) : refundWasRequested ? (
              <p className={styles.followup}>
                {refundSourceEligible === null
                  ? "Refund eligibility could not be checked. Reload the case to try again."
                  : "Refund review requires one confirmed M-Pesa payment for this booking."}
              </p>
            ) : null)}
          {decisions === null ? (
            <p role="status">
              Case activity is unavailable. Reload to try again.
            </p>
          ) : (
            decisions.length > 0 && (
              <div className={styles.files}>
                <h3>Case activity</h3>
                <ol className={styles.timeline} role="list">
                  {decisions.map((event) => (
                    <li key={event.id}>
                      <strong>{decisionLabels.get(event.action)}</strong>
                      <DateTime value={event.created_at} />
                    </li>
                  ))}
                </ol>
              </div>
            )
          )}
        </section>

        <section
          className={styles.panel}
          aria-labelledby="dispute-history-title"
        >
          <header className={styles.sectionHeader}>
            <h2 id="dispute-history-title">Booking history</h2>
            {timeline && timeline.length === 25 && <p>Latest 25 changes</p>}
          </header>
          {timeline === null ? (
            <p role="status">
              Booking history is unavailable. Reload to try again.
            </p>
          ) : timeline.length === 0 ? (
            <p>No status changes on record.</p>
          ) : (
            <ol className={styles.timeline} role="list">
              {timeline.map((event) => (
                <li key={event.id}>
                  <strong>
                    {getBookingStatusConfig(event.to_status).label}
                  </strong>
                  <DateTime value={event.created_at} />
                </li>
              ))}
            </ol>
          )}
          <Link className={styles.back} href={auditHref({ reference: report.id })} prefetch={false}>
            Dispute audit log <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </section>
      </div>
    </div>
  );
}
