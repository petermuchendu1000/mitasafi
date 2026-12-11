import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowRight, ChevronRight, ReceiptText } from "lucide-react";
import {
  listAdminPayments,
  paymentReferenceLimit,
  type AdminPaymentQueueItem,
} from "@/lib/services/admin-payments";
import queueStyles from "../verifications/verification-queue.module.css";
import styles from "./payments-queue.module.css";
import {
  paymentQueueHref,
  paymentQueuePageSize,
  paymentQueuePath,
  paymentQueueStatuses,
  readPaymentQueueView,
  type PaymentQueueParams,
} from "./queue-view";

export const metadata: Metadata = {
  title: "Booking payments | MitaSafi Admin",
};

const paymentLabels = new Map([
  ["pending", "Pending"],
  ["processing", "Processing"],
  ["completed", "Completed"],
  ["failed", "Failed"],
  ["cancelled", "Cancelled"],
  ["refunded", "Refunded"],
]);
const dateFormat = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});
const numberFormat = new Intl.NumberFormat("en-KE");
const amountFormat = new Intl.NumberFormat("en-KE", {
  maximumFractionDigits: 2,
});

function PaymentRow({
  payment,
  href,
  showReviewDate,
}: {
  payment: AdminPaymentQueueItem;
  href: string;
  showReviewDate: boolean;
}) {
  const status =
    paymentLabels.get(payment.paymentStatus ?? "") ?? "Status unavailable";
  const amount =
    payment.amount !== null && payment.currency
      ? payment.currency + " " + amountFormat.format(payment.amount)
      : "Amount unavailable";
  const reference = payment.receipt
    ? "Receipt " + payment.receipt
    : payment.checkoutReference
      ? "Checkout " + payment.checkoutReference
      : "Payment " + payment.id.slice(0, 8);
  const flags = [
    payment.isStale && "Stale attempt",
    payment.amountMismatch && "Amount mismatch",
    payment.bookingOutOfSync && "Booking sync needed",
    payment.paymentStatus === "completed" &&
      payment.checkoutReference &&
      !payment.receipt &&
      "Receipt missing",
  ].filter((flag): flag is string => typeof flag === "string");
  const timestamp = showReviewDate ? payment.reviewedAt : payment.createdAt;
  const date = timestamp ? new Date(timestamp) : null;

  return (
    <Link className={queueStyles.row} href={href} prefetch={false}>
      <span className={queueStyles.identity}>
        <span className={queueStyles.name}>{amount}</span>
        {(payment.serviceName || payment.providerName) && (
          <span className={queueStyles.memo}>
            {[payment.serviceName, payment.providerName]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        <span className={queueStyles.memo}>{reference}</span>
      </span>
      <span className={queueStyles.context}>
        <span
          className={queueStyles.status}
          data-status={
            payment.paymentStatus === "completed"
              ? "approved"
              : payment.paymentStatus === "pending" ||
                  payment.paymentStatus === "processing"
                ? "pending"
                : undefined
          }
        >
          {status}
        </span>
        {flags.map((flag) => (
          <span key={flag} className={styles.flag}>
            {flag}
          </span>
        ))}
        {flags.length === 0 && payment.needsReview && (
          <span className={styles.flag}>Needs review</span>
        )}
        {payment.reviewedAt && !payment.needsReview && (
          <span className={styles.reviewed}>Reviewed</span>
        )}
        {date && timestamp && Number.isFinite(date.getTime()) && (
          <time className={queueStyles.date} dateTime={timestamp}>
            {dateFormat.format(date)}
          </time>
        )}
      </span>
      <span className={queueStyles.action}>
        {payment.needsReview ? "Review" : "View payment"}
        <ChevronRight size={16} aria-hidden="true" />
      </span>
    </Link>
  );
}

export default async function AdminPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<PaymentQueueParams>;
}) {
  const params = await searchParams;
  const view = readPaymentQueueView(params);
  const rawReference =
    typeof params.reference === "string" ? params.reference.trim() : "";
  const invalidReference =
    (rawReference !== "" || Array.isArray(params.reference)) && !view.reference;
  const result = invalidReference
    ? null
    : await listAdminPayments({ ...view, pageSize: paymentQueuePageSize });
  const total = result?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / paymentQueuePageSize));
  const firstPage = { ...view, page: 1 };
  const selectedView = paymentQueueStatuses.find(
    ({ status }) => status === view.status,
  );
  const referenceHelp = "admin-payment-reference-help";

  if (result && !result.error && view.page > lastPage) {
    redirect(paymentQueueHref({ ...view, page: lastPage }));
  }

  return (
    <section
      className={queueStyles.queue}
      aria-labelledby="admin-payments-title"
    >
      <header className={styles.header}>
        <div className={queueStyles.heading}>
          <h1 id="admin-payments-title">Booking payments</h1>
          <p>Review payment attempts and resolve settlement exceptions.</p>
        </div>
        <Link
          className={styles.refundLink}
          href="/admin/disputes?status=refund-review"
        >
          Booking refunds <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </header>

      <nav
        className={queueStyles.filters + " " + styles.statusFilters}
        aria-label="Payment queue"
      >
        {paymentQueueStatuses.map(({ status, label }) => (
          <Link
            key={status}
            href={paymentQueueHref({ ...firstPage, status })}
            aria-current={view.status === status ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>

      <form action={paymentQueuePath} method="get" className={styles.search}>
        {view.status !== "needs-review" && (
          <input type="hidden" name="status" value={view.status} />
        )}
        <div className={styles.searchField}>
          <label htmlFor="admin-payment-reference">Payment reference</label>
          <div className={styles.searchControls}>
            <input
              id="admin-payment-reference"
              name="reference"
              type="search"
              key={rawReference.slice(0, paymentReferenceLimit + 1)}
              defaultValue={rawReference.slice(0, paymentReferenceLimit + 1)}
              maxLength={paymentReferenceLimit}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={invalidReference || undefined}
              aria-describedby={
                invalidReference
                  ? referenceHelp + " admin-payment-reference-error"
                  : referenceHelp
              }
            />
            <button className={styles.searchButton} type="submit">
              Search
            </button>
          </div>
          <p id={referenceHelp} className={styles.hint}>
            Enter the full payment ID, booking ID, M-Pesa receipt or checkout
            reference.
          </p>
          {invalidReference && (
            <p
              id="admin-payment-reference-error"
              className={styles.error}
              role="alert"
            >
              Use letters, numbers, hyphens or underscores.
            </p>
          )}
        </div>
        {(view.reference || invalidReference) && (
          <Link
            className={styles.clear}
            href={paymentQueueHref({ ...firstPage, reference: undefined })}
          >
            Clear search
          </Link>
        )}
      </form>

      {result?.error ? (
        <div className={queueStyles.empty}>
          <h2>Couldn’t load payments</h2>
          <a className={queueStyles.control} href={paymentQueueHref(view)}>
            Try again
          </a>
        </div>
      ) : result && result.data.length === 0 ? (
        <div className={queueStyles.empty}>
          <ReceiptText size={23} aria-hidden="true" />
          <h2>
            {view.reference ? "No matching payments" : selectedView?.empty}
          </h2>
          {view.reference && view.status !== "all" && (
            <Link
              className={queueStyles.control}
              href={paymentQueueHref({ ...firstPage, status: "all" })}
            >
              Search all payments
            </Link>
          )}
        </div>
      ) : result ? (
        <>
          <div className={queueStyles.summary}>
            <p>
              {numberFormat.format(total)}{" "}
              {total === 1 ? "payment" : "payments"}
            </p>
            <p>
              {view.status === "reviewed"
                ? "Recently reviewed"
                : view.status === "all"
                  ? "Newest first"
                  : "Oldest first"}
            </p>
          </div>
          <ul
            className={queueStyles.list}
            aria-label="Booking payment attempts"
            role="list"
          >
            {result.data.map((payment) => (
              <li key={payment.id}>
                <PaymentRow
                  payment={payment}
                  href={paymentQueueHref(view, payment.id)}
                  showReviewDate={view.status === "reviewed"}
                />
              </li>
            ))}
          </ul>
          {lastPage > 1 && (
            <nav
              className={queueStyles.pagination}
              aria-label="Payment queue pages"
            >
              {view.page > 1 ? (
                <Link
                  className={queueStyles.control}
                  href={paymentQueueHref({ ...view, page: view.page - 1 })}
                >
                  <ArrowLeft size={15} aria-hidden="true" /> Previous
                </Link>
              ) : (
                <span />
              )}
              <p>
                Page {view.page} of {lastPage}
              </p>
              {view.page < lastPage ? (
                <Link
                  className={queueStyles.control}
                  href={paymentQueueHref({ ...view, page: view.page + 1 })}
                >
                  Next <ArrowRight size={15} aria-hidden="true" />
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </>
      ) : null}
    </section>
  );
}
