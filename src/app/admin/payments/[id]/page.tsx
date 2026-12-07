import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowUpRight, ChevronRight } from "lucide-react";
import { getBookingStatusConfig } from "@/lib/constants/booking";
import { getAdminPaymentDetail } from "@/lib/services/admin-payment-detail";
import type { Json } from "@/types/database";
import { auditHref } from "../../audit/audit-view";
import {
  paymentQueueHref,
  readPaymentQueueView,
  type PaymentQueueParams,
} from "../queue-view";
import {
  PaymentReviewForm,
  PaymentStatusCheck,
  ReloadPayment,
  type PaymentDecision,
} from "./PaymentReviewForm";
import styles from "./payment-case.module.css";

export const metadata: Metadata = { title: "Payment details | MitaSafi Admin" };

const time = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi",
  dateStyle: "medium",
  timeStyle: "short",
});
const number = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 });
const statuses = {
  pending: "Pending",
  processing: "Processing",
  completed: "Paid",
  failed: "Failed",
  cancelled: "Cancelled",
  refunded: "Refunded",
};
const methods = {
  mpesa: "M-Pesa",
  card: "Card",
  cash: "Cash",
  bank_transfer: "Bank transfer",
};
const bookingPaymentLabels = new Map([
  ["paid", "Paid"],
  ["pending", "Pending"],
  ["unpaid", "Unpaid"],
  ["failed", "Failed"],
  ["refunded", "Refunded"],
]);
const reviews = new Map([
  [
    "booking_payment_reconciliation_record_settlement",
    "Matched payment recorded",
  ],
  [
    "booking_payment_reconciliation_attach_receipt",
    "Receipt linked to recorded payment",
  ],
  [
    "booking_payment_reconciliation_sync_booking",
    "Booking payment status repaired",
  ],
  ["booking_payment_reconciliation_dismiss_no_charge", "No charge recorded"],
  ["booking_payment_reconciliation_flag_for_review", "Flagged for follow-up"],
  ["booking_payment_reconciliation_add_note", "Review note added"],
]);

function Timestamp({ value }: { value: string | null }) {
  if (!value || !Number.isFinite(Date.parse(value)))
    return <span>Date unavailable</span>;
  return <time dateTime={value}>{time.format(new Date(value))} EAT</time>;
}

function reviewNote(details: Json | null) {
  return details &&
    typeof details === "object" &&
    !Array.isArray(details) &&
    typeof details.reason === "string"
    ? details.reason
    : null;
}

export default async function AdminPaymentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<PaymentQueueParams>;
}) {
  const [{ id }, filters] = await Promise.all([params, searchParams]);
  const queue = paymentQueueHref(readPaymentQueueView(filters));
  const result = await getAdminPaymentDetail(id);
  if (result.kind === "missing") notFound();
  if (result.kind === "error")
    return (
      <section className={styles.page}>
        <Link className={styles.back} href={queue}>
          <ArrowLeft size={17} aria-hidden="true" /> Payments
        </Link>
        <header className={styles.heading}>
          <h1>Payment details</h1>
        </header>
        <p role="alert">Couldn’t load this payment.</p>
        <ReloadPayment>Try again</ReloadPayment>
      </section>
    );

  const {
    payment,
    booking,
    ledger,
    history,
    attempts,
    disputes,
    hasOtherSettlement,
    ledgerAvailable,
    queueState,
  } = result;
  const isMpesa = payment.payment_method === "mpesa";
  const isPalpluss = payment.collection_gateway === "palpluss";
  const syncStates = [
    "customer_confirmed",
    "payment_failed",
    "payment_pending",
    "resolved",
    "disputed",
  ];
  const bookingNeedsSync = queueState?.booking_out_of_sync === true;
  const ledgerMatches = ledger?.matches === true;
  const paidSibling = hasOtherSettlement === true;
  const verifiedSettlement =
    payment.confirmed_at !== null &&
    (payment.settlement_verified_by === "authoritative_query" ||
      payment.settlement_verified_by === "manual_reconciliation");
  const staleAttempt = queueState?.stale === true;
  const mayActOnPayment =
    queueState !== null &&
    ledgerAvailable &&
    isMpesa &&
    payment.currency === "KES" &&
    (booking?.currency ?? "KES") === payment.currency &&
    Boolean(booking?.partiesMatch);
  const options: PaymentDecision[] = [];
  if (
    mayActOnPayment &&
    hasOtherSettlement === false &&
    !ledger &&
    !payment.confirmed_at &&
    payment.provider_amount > 0 &&
    (payment.status === "failed" ||
      ((payment.status === "pending" || payment.status === "processing") &&
        (staleAttempt || payment.needs_reconciliation)))
  )
    options.push("record_settlement");
  if (
    mayActOnPayment &&
    hasOtherSettlement === false &&
    payment.status === "completed" &&
    ledgerMatches &&
    verifiedSettlement &&
    !payment.amount_mismatch &&
    !payment.mpesa_receipt_number?.trim()
  )
    options.push("attach_receipt");
  if (
    mayActOnPayment &&
    hasOtherSettlement === false &&
    payment.status === "completed" &&
    ledgerMatches &&
    verifiedSettlement &&
    !payment.amount_mismatch &&
    !payment.settlement_conflict &&
    booking &&
    syncStates.includes(booking.status) &&
    (bookingNeedsSync || payment.needs_reconciliation)
  )
    options.push("sync_booking");
  if (
    mayActOnPayment &&
    hasOtherSettlement === false &&
    payment.status === "failed" &&
    payment.needs_reconciliation &&
    !payment.reconciliation_reviewed_at &&
    !ledger &&
    payment.mpesa_checkout_request_id &&
    !payment.mpesa_receipt_number &&
    !payment.confirmed_at &&
    !payment.amount_mismatch &&
    !payment.settlement_conflict &&
    !payment.settlement_verified_by
  )
    options.push("dismiss_no_charge");
  if (
    isMpesa &&
    payment.currency === "KES" &&
    !payment.needs_reconciliation &&
    (payment.status === "failed" ||
      payment.status === "completed" ||
      payment.status === "pending" ||
      payment.status === "processing")
  ) {
    options.push("flag_for_review");
  }
  options.push("add_note");
  const useStatement =
    options.includes("record_settlement") ||
    options.includes("attach_receipt") ||
    options.includes("dismiss_no_charge");
  const checkedWith =
    payment.settlement_verified_by === "manual_reconciliation"
      ? "M-Pesa business statement"
      : payment.settlement_verified_by === "authoritative_query"
        ? isPalpluss ? "PalPluss transaction query" : "M-Pesa checkout query"
        : null;
  const bookingAttempts = paymentQueueHref({
    status: "all",
    reference: payment.booking_id,
    page: 1,
  });
  const uncertain =
    !booking ||
    !ledgerAvailable ||
    hasOtherSettlement === null ||
    queueState === null;

  return (
    <div className={styles.page}>
      <Link className={styles.back} href={queue}>
        <ArrowLeft size={17} aria-hidden="true" /> Payments
      </Link>
      <header className={styles.heading}>
        <div className={styles.tags}>
          <span className={styles.state} data-status={payment.status}>
            {statuses[payment.status]}
          </span>
          {payment.amount_mismatch && (
            <strong className={styles.exception}>Amount mismatch</strong>
          )}
          {paidSibling && (
            <strong className={styles.exception}>
              Another attempt settled
            </strong>
          )}
          {payment.settlement_conflict === "receipt_in_use" && (
            <strong className={styles.exception}>Receipt conflict</strong>
          )}
          {bookingNeedsSync && (
            <strong className={styles.exception}>
              Booking needs follow-up
            </strong>
          )}
        </div>
        <h1>{booking?.serviceName || "Booking payment"}</h1>
        <p>
          <strong>
            {payment.currency} {number.format(payment.amount)}
          </strong>{" "}
          · {methods[payment.payment_method]} ·{" "}
          <Timestamp value={payment.initiated_at} />
        </p>
      </header>

      <div className={styles.grid}>
        <section
          className={styles.section}
          aria-labelledby="payment-details-heading"
        >
          <header>
            <h2 id="payment-details-heading">Payment details</h2>
          </header>
          <dl className={styles.facts}>
            <div>
              <dt>Customer</dt>
              <dd>{payment.payer?.full_name || "Name unavailable"}</dd>
            </div>
            <div>
              <dt>Provider</dt>
              <dd>{payment.provider?.business_name || "Name unavailable"}</dd>
            </div>
            {isMpesa && result.phoneSuffix && (
              <div>
                <dt>M-Pesa number</dt>
                <dd>Ends in {result.phoneSuffix}</dd>
              </div>
            )}
            {isMpesa && (
              <div>
                <dt>Receipt</dt>
                <dd className={styles.ref}>
                  {payment.mpesa_receipt_number ?? "Unavailable"}
                </dd>
              </div>
            )}
            {isMpesa && (
              <div>
                <dt>{isPalpluss ? "PalPluss reference" : "Checkout reference"}</dt>
                <dd className={styles.ref}>
                  {(isPalpluss ? payment.palpluss_reference : payment.mpesa_checkout_request_id) ?? "Unavailable"}
                </dd>
              </div>
            )}
            {isPalpluss && payment.palpluss_transaction_id && (
              <div>
                <dt>PalPluss transaction</dt>
                <dd className={styles.ref}>{payment.palpluss_transaction_id}</dd>
              </div>
            )}
            {isPalpluss && payment.reconciliation_note && (
              <div>
                <dt>Review note</dt>
                <dd>{payment.reconciliation_note}</dd>
              </div>
            )}
            {payment.claimed_amount !== null && payment.amount_mismatch && (
              <div>
                <dt>Amount reported</dt>
                <dd>
                  {payment.currency} {number.format(payment.claimed_amount)}
                </dd>
              </div>
            )}
            {checkedWith && (
              <div>
                <dt>Verified using</dt>
                <dd>{checkedWith}</dd>
              </div>
            )}
            {payment.confirmed_at && (
              <div>
                <dt>Confirmed</dt>
                <dd>
                  <Timestamp value={payment.confirmed_at} />
                </dd>
              </div>
            )}
            {payment.failed_at && payment.status === "failed" && (
              <div>
                <dt>Failed</dt>
                <dd>
                  <Timestamp value={payment.failed_at} />
                </dd>
              </div>
            )}
            {payment.refunded_at && (
              <div>
                <dt>Refunded</dt>
                <dd>
                  <Timestamp value={payment.refunded_at} />
                </dd>
              </div>
            )}
            {payment.reconciliation_reviewed_at && (
              <div>
                <dt>Reviewed</dt>
                <dd>
                  <Timestamp value={payment.reconciliation_reviewed_at} />
                </dd>
              </div>
            )}
            <div>
              <dt>Payment ID</dt>
              <dd className={styles.ref}>{payment.id}</dd>
            </div>
          </dl>
          {isMpesa && (isPalpluss ? payment.palpluss_reference : payment.mpesa_checkout_request_id) && (
            <PaymentStatusCheck
              key={payment.updated_at}
              id={payment.id}
              version={payment.updated_at}
              gateway={isPalpluss ? "PalPluss" : "M-Pesa"}
            />
          )}
        </section>

        <section
          className={styles.section}
          aria-labelledby="payment-booking-heading"
        >
          <header>
            <h2 id="payment-booking-heading">Booking and provider credit</h2>
          </header>
          <dl className={styles.facts}>
            <div>
              <dt>Booking status</dt>
              <dd>
                {booking
                  ? getBookingStatusConfig(booking.status).label
                  : "Unavailable"}
              </dd>
            </div>
            <div>
              <dt>Booking payment status</dt>
              <dd>
                {bookingPaymentLabels.get(booking?.paymentStatus ?? "") ??
                  "Unavailable"}
              </dd>
            </div>
            <div>
              <dt>Provider credit</dt>
              <dd>
                {!ledgerAvailable
                  ? "Unavailable"
                  : ledger
                    ? `${payment.currency} ${number.format(ledger.amount)}`
                    : "No credit recorded"}
              </dd>
            </div>
            {ledger && (
              <div>
                <dt>Credit recorded</dt>
                <dd>
                  <Timestamp value={ledger.created_at} />
                </dd>
              </div>
            )}
            <div>
              <dt>{ledger ? "Platform fee" : "Expected platform fee"}</dt>
              <dd>
                {payment.currency} {number.format(payment.platform_fee)}
              </dd>
            </div>
            <div>
              <dt>Booking ID</dt>
              <dd className={styles.ref}>{payment.booking_id}</dd>
            </div>
          </dl>
          <Link className={styles.textLink} href={bookingAttempts}>
            View payments for this booking{" "}
            <ChevronRight size={16} aria-hidden="true" />
          </Link>
          {disputes === null ? (
            <p role="status">Dispute history is unavailable.</p>
          ) : (
            disputes.length > 0 && (
              <details className={styles.related}>
                <summary>Related disputes ({disputes.length})</summary>
                <ul role="list">
                  {disputes.map((dispute) => (
                    <li key={dispute.id}>
                      <Link
                        className={styles.textLink}
                        href={`/admin/disputes/${dispute.id}`}
                      >
                        {dispute.id.slice(0, 8).toUpperCase()} ·{" "}
                        {dispute.status === "investigating"
                          ? "Under review"
                          : (dispute.status ?? "Status unavailable")}
                        <ChevronRight size={16} aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </details>
            )
          )}
        </section>

        <section
          className={styles.section}
          aria-labelledby="payment-review-heading"
        >
          <header className={styles.line}>
            <h2 id="payment-review-heading">Review payment</h2>
            {useStatement && (
              <a
                className={styles.textLink}
                href="https://org.ke.m-pesa.com/"
                target="_blank"
                rel="noopener noreferrer"
              >
                M-Pesa business portal{" "}
                <ArrowUpRight size={16} aria-hidden="true" />
              </a>
            )}
          </header>
          {uncertain && (
            <p className={styles.feedback} role="status">
              Reload to check booking and credit details before recording a
              payment decision.
            </p>
          )}
          {paidSibling && (
            <p className={styles.feedback}>
              Review the other settled attempt and its receipt before taking
              action.
            </p>
          )}
          {payment.amount_mismatch && payment.status === "completed" && (
            <p className={styles.feedback}>
              Compare the reported amount, confirmed payment and existing
              credit. Save the findings for follow-up.
            </p>
          )}
          <PaymentReviewForm
            key={payment.updated_at}
            id={payment.id}
            version={payment.updated_at}
            options={options}
          />
        </section>

        <section
          className={styles.section}
          aria-labelledby="payment-history-heading"
        >
          <header className={styles.line}>
            <h2 id="payment-history-heading">Review history</h2>
            <Link className={styles.textLink} href={auditHref({ reference: id })} prefetch={false}>
              Audit log <ChevronRight size={16} aria-hidden="true" />
            </Link>
          </header>
          {history?.length === 30 && <p>Latest 30 updates</p>}
          {history === null ? (
            <p role="status">Review history is unavailable.</p>
          ) : history.length === 0 ? (
            <p>No admin reviews yet.</p>
          ) : (
            <ol className={styles.activity} role="list">
              {history.map((item) => (
                <li key={item.id}>
                  <div className={styles.line}>
                    <strong>
                      {reviews.get(item.action) ?? "Payment reviewed"}
                    </strong>
                    <Timestamp value={item.created_at} />
                  </div>
                  {item.operator?.full_name && <p>{item.operator.full_name}</p>}
                  {reviewNote(item.details) && (
                    <p className={styles.note}>{reviewNote(item.details)}</p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>

        <section
          className={styles.section}
          aria-labelledby="payment-attempts-heading"
        >
          <header className={styles.line}>
            <h2 id="payment-attempts-heading">Other payment attempts</h2>
            {attempts?.length === 10 && (
              <Link className={styles.textLink} href={bookingAttempts}>
                All attempts <ChevronRight size={16} aria-hidden="true" />
              </Link>
            )}
          </header>
          {attempts === null ? (
            <p role="status">Payment attempts are unavailable.</p>
          ) : attempts.length === 0 ? (
            <p>No other attempts on record.</p>
          ) : (
            <ul className={styles.activity} role="list">
              {attempts.map((attempt) => (
                <li key={attempt.id}>
                  <Link
                    className={styles.attempt}
                    href={paymentQueueHref(
                      readPaymentQueueView(filters),
                      attempt.id,
                    )}
                    prefetch={false}
                  >
                    <span>
                      <strong>
                        {statuses[attempt.status]} · {attempt.currency}{" "}
                        {number.format(attempt.amount)}
                      </strong>
                      <Timestamp value={attempt.created_at} />
                    </span>
                    <ChevronRight size={17} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
