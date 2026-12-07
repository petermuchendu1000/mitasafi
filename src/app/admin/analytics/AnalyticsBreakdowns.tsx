import type { AdminAnalytics } from "@/lib/services/admin-analytics";
import { formatCount } from "./analytics-view";
import styles from "./analytics.module.css";

const outcomes = [
  { key: "completed", label: "Completed" },
  { key: "inProgress", label: "In progress" },
  { key: "cancelled", label: "Cancelled or declined" },
  { key: "needsAttention", label: "Issues and other statuses" },
] as const;

const pct = new Intl.NumberFormat("en-KE", {
  style: "percent",
  maximumFractionDigits: 1,
});

export function BookingStatusChart({
  mix,
  total,
}: {
  mix: AdminAnalytics["statusMix"];
  total: number;
}) {
  if (total === 0)
    return (
      <p className={styles.emptyChart}>
        No requests to break down in this period.
      </p>
    );

  const status = outcomes.map((item, index) => ({
    ...item,
    count: mix[item.key],
    share: mix[item.key] / total,
    offset:
      outcomes.slice(0, index).reduce((sum, row) => sum + mix[row.key], 0) /
      total,
  }));

  return (
    <div className={styles.statusChart}>
      <div className={styles.ring}>
        <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
          {status
            .filter(({ count }) => count > 0)
            .map(({ key, share, offset }) => (
              <circle
                key={key}
                data-outcome={key}
                cx="60"
                cy="60"
                r="49"
                pathLength="100"
                strokeDasharray={`${100 * share} ${100 * (1 - share)}`}
                strokeDashoffset={-100 * offset}
              />
            ))}
        </svg>
        <div className={styles.ringLabel}>
          <strong>{formatCount(total)}</strong>
          <span>{total === 1 ? "request" : "requests"}</span>
        </div>
      </div>
      <ul
        className={styles.outcomes}
        role="list"
        aria-label="Booking status counts and shares"
      >
        {status.map(({ key, label, count, share }) => (
          <li key={key}>
            <span>
              <i data-outcome={key} aria-hidden="true" />
              {label}
            </span>
            <strong>{formatCount(count)}</strong>
            <span>{pct.format(share)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CategoryDemand({ data }: { data: AdminAnalytics }) {
  if (!data.totals.requests)
    return (
      <p className={styles.emptyChart}>No categories to rank in this period.</p>
    );
  const maximum = Math.max(
    1,
    ...data.categories.map(({ requests }) => requests),
  );
  return (
    <div className={styles.categoryChart}>
      {data.categories.length > 0 && (
        <ol
          className={styles.categoryList}
          role="list"
          aria-label="Top categories by requests"
        >
          {data.categories.map(({ id, name, requests }) => (
            <li key={id}>
              <span>{name}</span>
              <strong>{formatCount(requests)}</strong>
              <svg
                className={styles.categoryMeasure}
                viewBox="0 0 100 6"
                preserveAspectRatio="none"
                aria-hidden="true"
                focusable="false"
              >
                <rect
                  className={styles.categoryTrack}
                  x="0"
                  y="0"
                  width="100"
                  height="6"
                />
                <rect
                  className={styles.categoryBar}
                  x="0"
                  y="0"
                  width={(100 * requests) / maximum}
                  height="6"
                />
              </svg>
            </li>
          ))}
        </ol>
      )}
      {(data.otherCategoryRequests > 0 || data.unknownCategoryRequests > 0) && (
        <dl className={styles.categoryRemainder}>
          {data.otherCategoryRequests > 0 && (
            <div>
              <dt>Other categories</dt>
              <dd>{formatCount(data.otherCategoryRequests)}</dd>
            </div>
          )}
          {data.unknownCategoryRequests > 0 && (
            <div>
              <dt>Uncategorized</dt>
              <dd>{formatCount(data.unknownCategoryRequests)}</dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}
