import { formatDistanceStrict } from "date-fns";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  ClipboardCheck,
} from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  getVerificationQueue,
  type VerificationQueueFilter,
} from "@/lib/services/admin-verification";
import {
  queueHref,
  readQueueView,
  verificationQueuePageSize,
  verificationQueuePath,
  type QueueParams,
} from "./queue-view";
import styles from "./verification-queue.module.css";

const views = [
  {
    filter: "pending",
    label: "Needs review",
    empty: "No submissions need review",
  },
  {
    filter: "rejected",
    label: "Corrections requested",
    empty: "No submissions are waiting for corrections",
  },
  {
    filter: "all",
    label: "All submissions",
    empty: "No verification submissions yet",
  },
] as const satisfies ReadonlyArray<{
  filter: VerificationQueueFilter;
  label: string;
  empty: string;
}>;

const reviewLabels: Record<string, string> = {
  pending: "Needs review",
  rejected: "Corrections requested",
  approved: "Approved",
};

const providerTypes: Record<string, string> = {
  individual: "Individual",
  company: "Registered business",
};

const nairobiDate = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

export default async function VerificationQueuePage({
  searchParams,
}: {
  searchParams: Promise<QueueParams>;
}) {
  const { filter, page } = readQueueView(await searchParams);
  const result = await getVerificationQueue(
    page,
    verificationQueuePageSize,
    filter,
  );
  const { total, totalPages } = result.pagination;
  const lastPage = Math.max(totalPages, 1);

  if (!result.error && page > lastPage) redirect(queueHref(filter, lastPage));

  const now = new Date();
  const view = views.find((item) => item.filter === filter) ?? views[0];

  return (
    <section
      className={styles.queue}
      aria-labelledby="verification-queue-title"
    >
      <header className={styles.heading}>
        <h1 id="verification-queue-title">Provider verification</h1>
        <p>Review submissions so providers can accept bookings.</p>
      </header>

      <nav className={styles.filters} aria-label="Verification status">
        {views.map((item) => (
          <Link
            key={item.filter}
            href={queueHref(item.filter)}
            aria-current={item.filter === filter ? "page" : undefined}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      {result.error ? (
        <div className={styles.empty}>
          <h2>Couldn’t load submissions</h2>
          <form action={verificationQueuePath} method="get">
            {filter !== "pending" && (
              <input type="hidden" name="filter" value={filter} />
            )}
            {page > 1 && <input type="hidden" name="page" value={page} />}
            <button className={styles.control} type="submit">
              Try again
            </button>
          </form>
        </div>
      ) : result.data.length === 0 ? (
        <div className={styles.empty}>
          <ClipboardCheck size={23} aria-hidden="true" />
          <h2>{view.empty}</h2>
        </div>
      ) : (
        <>
          <div className={styles.summary}>
            <p>
              {total} {total === 1 ? "submission" : "submissions"}
            </p>
            <p>{filter === "pending" ? "Oldest first" : "Newest first"}</p>
          </div>
          <ul
            className={styles.list}
            aria-label="Verification submissions"
            role="list"
          >
            {result.data.map((item) => {
              const submitted = new Date(item.submittedAt);
              const pending = item.reviewStatus === "pending";
              return (
                <li key={item.providerId}>
                  <Link
                    className={styles.row}
                    href={queueHref(filter, page, item.providerId)}
                    prefetch={false}
                  >
                    <span className={styles.identity}>
                      <span className={styles.name}>{item.providerName}</span>
                      <span className={styles.memo}>
                        {providerTypes[item.businessType ?? ""] || "Provider"}
                        {item.pendingCount !== null &&
                          ` · ${item.pendingCount} ${item.pendingCount === 1 ? "document" : "documents"}`}
                      </span>
                    </span>
                    <span className={styles.context}>
                      {filter === "all" && (
                        <span
                          className={styles.status}
                          data-status={item.reviewStatus}
                        >
                          {reviewLabels[item.reviewStatus] || "Unknown status"}
                        </span>
                      )}
                      <time
                        className={styles.date}
                        dateTime={item.submittedAt}
                        title={nairobiDate.format(submitted)}
                      >
                        {formatDistanceStrict(submitted, now, {
                          addSuffix: true,
                        })}
                      </time>
                    </span>
                    <span className={styles.action}>
                      {pending ? "Review" : "View submission"}
                      <ChevronRight size={16} aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {totalPages > 1 && (
            <nav className={styles.pagination} aria-label="Verification pages">
              {page > 1 ? (
                <Link
                  className={styles.control}
                  href={queueHref(filter, page - 1)}
                >
                  <ArrowLeft size={15} aria-hidden="true" /> Previous
                </Link>
              ) : (
                <span />
              )}
              <p>
                Page {page} of {totalPages}
              </p>
              {page < totalPages ? (
                <Link
                  className={styles.control}
                  href={queueHref(filter, page + 1)}
                >
                  Next <ArrowRight size={15} aria-hidden="true" />
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </>
      )}
    </section>
  );
}
