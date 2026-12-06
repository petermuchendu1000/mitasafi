import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Star } from "lucide-react";
import {
  getReviewModerationQueue,
  type ReviewModerationItem,
} from "@/lib/services/review-moderation";
import { ReviewDecision, ReviewModerationFeedback } from "./ReviewDecision";
import styles from "./review-moderation.module.css";

export const metadata: Metadata = { title: "Review moderation | MitaSafi" };

const path = "/admin/reviews";
const views = [
  { filter: "pending", label: "Needs review", empty: "No reports need review" },
  { filter: "reviewed", label: "Reviewed", empty: "No reviewed reports yet" },
] as const;
type Filter = (typeof views)[number]["filter"];

const dateFormatter = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

const outcomeLabels = {
  kept: "Kept public",
  hidden: "Hidden",
  warned: "Warned",
  restored: "Restored",
};

function ReviewTime({ value }: { value: string }) {
  return <time dateTime={value}>{dateFormatter.format(new Date(value))}</time>;
}

function queueHref(filter: Filter, page = 1) {
  const query = new URLSearchParams();
  if (filter === "reviewed") query.set("filter", filter);
  if (page > 1) query.set("page", String(page));
  const search = query.toString();
  return search ? `${path}?${search}` : path;
}

function reportPage(value: string | string[] | undefined) {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return 1;
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 && page <= 10_000_000
    ? page
    : 1;
}

function ModerationCard({ item }: { item: ReviewModerationItem }) {
  const headingId = `report-${item.id}`;
  const title = item.title?.trim();
  const review = item.text?.trim();
  const reply = item.providerReply?.trim();
  const photoPrefix = `/api/services/review-photos/${encodeURIComponent(item.reviewId)}/`;
  const reportQuery = `?report=${encodeURIComponent(item.id)}`;
  const photos = item.photos.map((url) =>
    url.startsWith(photoPrefix) &&
    url.endsWith(reportQuery) &&
    /^(0|[1-9]\d*)$/.test(url.slice(photoPrefix.length, -reportQuery.length))
      ? url
      : null,
  );

  return (
    <article className={styles.card} aria-labelledby={headingId}>
      <header className={styles.cardHeading}>
        <div>
          <h2 id={headingId}>{item.providerName}</h2>
          <p className={styles.date}>
            Reported <ReviewTime value={item.reportedAt} />
          </p>
        </div>
        <p className={styles.rating}>
          <Star size={16} aria-hidden="true" />
          <span aria-hidden="true">{item.rating} / 5</span>
          <span className="sr-only">{item.rating} out of 5 stars</span>
        </p>
      </header>

      <div className={styles.evidence}>
        <div className={styles.report}>
          <h3>Report reason</h3>
          <p>{item.reason}</p>
          {item.additionalReports.length > 0 && (
            <details className={styles.details}>
              <summary>
                Additional reports ({item.additionalReports.length})
              </summary>
              <ul className={styles.followups} role="list">
                {item.additionalReports.map((report, index) => (
                  <li key={`${report.reportedAt}-${index}`}>
                    <p>{report.reason}</p>
                    <p className={styles.date}>
                      <ReviewTime value={report.reportedAt} />
                    </p>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <div className={styles.review}>
          <h3>Review</h3>
          {title && <p className={styles.reviewTitle}>{title}</p>}
          {review ? (
            <blockquote>{review}</blockquote>
          ) : (
            !title && <p className={styles.date}>No written review</p>
          )}
          {photos.length > 0 && (
            <details className={styles.details}>
              <summary>Review photos ({photos.length})</summary>
              <ul className={styles.photos} role="list">
                {photos.map((photo, index) => (
                  <li key={`${photo ?? "unavailable"}-${index}`}>
                    {photo ? (
                      <a href={photo} target="_blank" rel="noreferrer">
                        <Image
                          src={photo}
                          alt={`Review photo ${index + 1}`}
                          width={120}
                          height={90}
                          referrerPolicy="no-referrer"
                          unoptimized
                        />
                      </a>
                    ) : (
                      <p className={styles.photoUnavailable}>
                        Photo unavailable
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {reply && (
            <div className={styles.reply}>
              <h4>Provider reply</h4>
              <blockquote>{reply}</blockquote>
            </div>
          )}
        </div>
      </div>

      {item.status !== "pending" && (
        <div className={styles.outcome}>
          <div className={styles.outcomeHeading}>
            <p className={styles.outcomeLabel} data-status={item.status}>
              {outcomeLabels[item.status]}
            </p>
            {item.restoredAt ? (
              <p className={styles.date}>
                <ReviewTime value={item.restoredAt} />
              </p>
            ) : (
              item.decidedAt && (
                <p className={styles.date}>
                  Reviewed <ReviewTime value={item.decidedAt} />
                </p>
              )
            )}
          </div>
          {item.warningTarget && (
            <p className={styles.date}>
              Sent to the{" "}
              {item.warningTarget === "provider" ? "provider" : "reviewer"}.
            </p>
          )}
          {(item.decisionReason || item.restoreReason) && (
            <dl className={styles.decisionReason}>
              {item.decisionReason && (
                <div>
                  <dt>
                    {item.status === "restored"
                      ? "Reason for hiding"
                      : item.status === "warned"
                        ? "Warning message"
                        : "Decision reason"}
                  </dt>
                  <dd>{item.decisionReason}</dd>
                  {item.status === "restored" && item.decidedAt && (
                    <dd className={styles.date}>
                      Hidden <ReviewTime value={item.decidedAt} />
                    </dd>
                  )}
                </div>
              )}
              {item.restoreReason && (
                <div>
                  <dt>Reason for restoring</dt>
                  <dd>{item.restoreReason}</dd>
                </div>
              )}
            </dl>
          )}
        </div>
      )}
      {(item.status === "pending" || item.status === "hidden") && (
        <ReviewDecision
          key={`${item.status}-${item.updatedAt ?? ""}`}
          reportId={item.id}
          providerHeadingId={headingId}
          status={item.status}
          canWarnProvider={Boolean(reply)}
          updatedAt={item.updatedAt}
        />
      )}
    </article>
  );
}

export default async function ReviewModerationPage({
  searchParams,
}: {
  searchParams: Promise<{
    filter?: string | string[];
    page?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const view = params.filter === "reviewed" ? views[1] : views[0];
  const page = reportPage(params.page);
  const result = await getReviewModerationQueue(page, view.filter);
  const lastPage = Math.max(1, result.totalPages);

  if (!result.error && page > lastPage)
    redirect(queueHref(view.filter, lastPage));

  return (
    <section className={styles.queue} aria-labelledby="review-moderation-title">
      <h1 id="review-moderation-title">Review moderation</h1>

      <ReviewModerationFeedback>
        <nav className={styles.filters} aria-label="Report status">
          {views.map(({ filter, label }) => (
            <Link
              key={filter}
              href={queueHref(filter)}
              aria-current={filter === view.filter ? "page" : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>

        {result.error ? (
          <div className={styles.empty}>
            <h2>Couldn’t load reports</h2>
            <a className={styles.control} href={queueHref(view.filter, page)}>
              Try again
            </a>
          </div>
        ) : result.items.length === 0 ? (
          <div className={styles.empty}>
            <h2>{view.empty}</h2>
          </div>
        ) : (
          <>
            <p className={styles.count}>
              {result.total} {result.total === 1 ? "report" : "reports"}
            </p>
            <ul className={styles.list} aria-label="Review reports" role="list">
              {result.items.map((item) => (
                <li key={item.id}>
                  <ModerationCard item={item} />
                </li>
              ))}
            </ul>
            {result.totalPages > 1 && (
              <nav className={styles.pagination} aria-label="Report pages">
                {result.page > 1 && (
                  <Link
                    className={styles.control}
                    href={queueHref(view.filter, result.page - 1)}
                  >
                    Previous
                  </Link>
                )}
                <p>
                  Page {result.page} of {result.totalPages}
                </p>
                {result.page < result.totalPages && (
                  <Link
                    className={styles.control}
                    href={queueHref(view.filter, result.page + 1)}
                  >
                    Next
                  </Link>
                )}
              </nav>
            )}
          </>
        )}
      </ReviewModerationFeedback>
    </section>
  );
}
