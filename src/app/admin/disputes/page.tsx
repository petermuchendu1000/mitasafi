import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  ClipboardList,
  ShieldAlert,
} from "lucide-react";
import { DISPUTE_REASONS } from "@/lib/constants/disputes";
import {
  listAdminDisputes,
  type AdminDisputeQueueItem,
} from "@/lib/services/admin-disputes";
import type { DisputeType } from "@/types/bookings";
import queueStyles from "../verifications/verification-queue.module.css";
import styles from "./disputes-queue.module.css";
import {
  disputeQueueHref,
  disputeQueuePageSize,
  disputeQueuePath,
  disputeQueueStatuses,
  readDisputeQueueView,
  type DisputeQueueParams,
} from "./queue-view";

export const metadata: Metadata = { title: "Disputes | MitaSafi Admin" };

const statusLabels = new Map([
  ["open", "New"],
  ["investigating", "Under review"],
  ["resolved", "Resolved"],
  ["closed", "Closed"],
]);
const dateFormat = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeZone: "Africa/Nairobi",
});
const numberFormat = new Intl.NumberFormat("en-KE");

function DisputeRow({
  item,
  href,
}: {
  item: AdminDisputeQueueItem;
  href: string;
}) {
  const reason = Object.hasOwn(DISPUTE_REASONS, item.disputeType)
    ? DISPUTE_REASONS[item.disputeType as DisputeType]
    : "Booking issue";
  const status = statusLabels.get(item.status ?? "") ?? "Status unavailable";
  const urgency =
    item.disputeType === "safety"
      ? "Safety"
      : item.severity === "high"
        ? "High urgency"
        : null;
  const needsBookingFollowUp =
    item.bookingStatus === "disputed" &&
    (item.status === "resolved" || item.status === "closed");
  const refundCue =
    item.refundStatus === "pending"
      ? "Refund pending"
      : item.refundStatus === "approved"
        ? "Refund approved"
        : null;
  const date = item.createdAt ? new Date(item.createdAt) : null;
  const parties = [item.customerName, item.providerName].filter(Boolean);

  return (
    <Link className={queueStyles.row} href={href} prefetch={false}>
      <span className={queueStyles.identity}>
        <span className={queueStyles.name}>{reason}</span>
        <span className={queueStyles.memo}>
          {item.serviceName ?? "Service unavailable"}
          {parties.length > 0 && " · " + parties.join(" / ")}
        </span>
      </span>
      <span className={queueStyles.context}>
        {urgency && (
          <span className={styles.urgency}>
            <ShieldAlert size={14} aria-hidden="true" /> {urgency}
          </span>
        )}
        <span
          className={queueStyles.status}
          data-status={
            item.status === "open"
              ? "pending"
              : item.status === "resolved"
                ? "approved"
                : undefined
          }
        >
          {status}
        </span>
        {needsBookingFollowUp && (
          <span className={styles.followUp}>Booking follow-up</span>
        )}
        {refundCue && <span className={styles.followUp}>{refundCue}</span>}
        {date && item.createdAt && Number.isFinite(date.getTime()) && (
          <time className={queueStyles.date} dateTime={item.createdAt}>
            {dateFormat.format(date)}
          </time>
        )}
      </span>
      <span className={queueStyles.action}>
        {item.status === "open" || item.status === "investigating"
          ? "Review"
          : "View case"}
        <ChevronRight size={16} aria-hidden="true" />
      </span>
    </Link>
  );
}

export default async function AdminDisputesPage({
  searchParams,
}: {
  searchParams: Promise<DisputeQueueParams>;
}) {
  const params = await searchParams;
  const view = readDisputeQueueView(params);
  const rawReference =
    typeof params.reference === "string" ? params.reference.trim() : "";
  const invalidReference =
    (rawReference !== "" || Array.isArray(params.reference)) && !view.reference;
  const result = invalidReference
    ? null
    : await listAdminDisputes({ ...view, pageSize: disputeQueuePageSize });
  const total = result?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / disputeQueuePageSize));
  const currentHref = disputeQueueHref(view);
  const firstPage = { ...view, page: 1 };
  const status = disputeQueueStatuses.find(
    (item) => item.status === view.status,
  );
  const oldestFirst =
    view.status !== "all" &&
    view.status !== "resolved" &&
    view.status !== "closed";

  if (result && !result.error && view.page > lastPage) {
    redirect(disputeQueueHref({ ...view, page: lastPage }));
  }

  return (
    <section
      className={queueStyles.queue}
      aria-labelledby="admin-disputes-title"
    >
      <header className={queueStyles.heading}>
        <h1 id="admin-disputes-title">Disputes</h1>
        <p>Review booking issues and follow up on cases.</p>
      </header>

      <nav
        className={queueStyles.filters + " " + styles.statusFilters}
        aria-label="Dispute status"
      >
        {disputeQueueStatuses.map((item) => (
          <Link
            key={item.status}
            href={disputeQueueHref({ ...firstPage, status: item.status })}
            aria-current={view.status === item.status ? "page" : undefined}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      <form action={disputeQueuePath} className={styles.filters} method="get">
        {view.status !== "active" && (
          <input type="hidden" name="status" value={view.status} />
        )}
        <div className={styles.field}>
          <label htmlFor="admin-dispute-reference">Booking or case ID</label>
          <input
            id="admin-dispute-reference"
            name="reference"
            type="search"
            key={rawReference.slice(0, 64)}
            defaultValue={rawReference.slice(0, 64)}
            maxLength={36}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={invalidReference || undefined}
            aria-describedby={
              invalidReference ? "admin-dispute-reference-error" : undefined
            }
          />
        </div>
        <div className={styles.field}>
          <label htmlFor="admin-dispute-priority">Priority</label>
          <select
            id="admin-dispute-priority"
            name="priority"
            key={view.priority}
            defaultValue={view.priority}
          >
            <option value="all">All priorities</option>
            <option value="urgent">Urgent or safety</option>
          </select>
        </div>
        <button className={styles.button} type="submit">
          Apply filters
        </button>
        {invalidReference && (
          <p
            id="admin-dispute-reference-error"
            className={styles.error}
            role="alert"
          >
            Enter the full booking or case ID.
          </p>
        )}
        {(view.reference || invalidReference) && (
          <Link
            className={styles.clear}
            href={disputeQueueHref({ ...firstPage, reference: undefined })}
          >
            Clear ID search
          </Link>
        )}
      </form>

      {result?.error ? (
        <div className={queueStyles.empty}>
          <h2>Couldn’t load disputes</h2>
          <a className={queueStyles.control} href={currentHref}>
            Try again
          </a>
        </div>
      ) : result && result.data.length === 0 ? (
        <div className={queueStyles.empty}>
          <ClipboardList size={23} aria-hidden="true" />
          <h2>
            {view.reference || view.priority !== "all"
              ? "No matching disputes"
              : status?.empty}
          </h2>
          {view.reference && view.status !== "all" && (
            <Link
              className={queueStyles.control}
              href={disputeQueueHref({ ...firstPage, status: "all" })}
            >
              Search all statuses
            </Link>
          )}
        </div>
      ) : result ? (
        <>
          <div className={queueStyles.summary}>
            <p>
              {numberFormat.format(total)}{" "}
              {total === 1 ? "dispute" : "disputes"}
            </p>
            <p>{oldestFirst ? "Oldest first" : "Newest first"}</p>
          </div>
          <ul
            className={queueStyles.list}
            aria-label="Booking disputes"
            role="list"
          >
            {result.data.map((item) => (
              <li key={item.id}>
                <DisputeRow
                  item={item}
                  href={disputeQueueHref(view, item.id)}
                />
              </li>
            ))}
          </ul>
          {lastPage > 1 && (
            <nav className={queueStyles.pagination} aria-label="Dispute pages">
              {view.page > 1 ? (
                <Link
                  className={queueStyles.control}
                  href={disputeQueueHref({ ...view, page: view.page - 1 })}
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
                  href={disputeQueueHref({ ...view, page: view.page + 1 })}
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
