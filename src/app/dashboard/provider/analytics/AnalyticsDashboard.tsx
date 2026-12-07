import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { providerTouchMetrics } from "@/lib/analytics/provider-touch";
import { RatingChart } from "./AnalyticsCharts";
import type { ProviderAnalytics } from "./actions";
import styles from "./analytics.module.css";

const base = "/dashboard/provider";
const number = new Intl.NumberFormat("en-KE");
const money = new Intl.NumberFormat("en-KE", {
  style: "currency",
  currency: "KES",
});
const percent = new Intl.NumberFormat("en-KE", {
  style: "percent",
  maximumFractionDigits: 1,
});
const dayFormat = new Intl.DateTimeFormat("en-KE", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const dateFormat = new Intl.DateTimeFormat("en-KE", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const reachLabels = {
  profile_view: "Profile views",
  service_view: "Service views",
  request_form_open: "Request forms opened",
  call_intent: "Call link opens",
  whatsapp_intent: "WhatsApp link opens",
};
const socialLabels = {
  website: "Website",
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  twitter: "X",
  linkedin: "LinkedIn",
  youtube: "YouTube",
};
const ratingsLabels = {
  quality: "Quality",
  communication: "Communication",
  timeliness: "Timeliness",
  professionalism: "Professionalism",
  value: "Value",
};

function responseTime(seconds: number) {
  if (seconds < 60) return "Under 1 min";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${number.format(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24)
    return `${number.format(hours)} hr${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  return `${number.format(Math.floor(hours / 24))} d${hours % 24 ? ` ${hours % 24} hr` : ""}`;
}

function Panel({
  id,
  title,
  description,
  href,
  linkLabel,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  href?: string;
  linkLabel?: string;
  children: ReactNode;
}) {
  return (
    <section className={styles.panel} aria-labelledby={id}>
      <div className={styles.panelHeading}>
        <h2 id={id}>{title}</h2>
        {href && (
          <Link className={styles.link} href={href} prefetch={false}>
            {linkLabel} <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
        )}
      </div>
      {description && <p className={styles.note}>{description}</p>}
      {children}
    </section>
  );
}

function Rows({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className={styles.rows}>
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function DailyActivity({ data }: { data: ProviderAnalytics }) {
  const trends = [
    { key: "requests", label: "Requests received", format: number.format },
    { key: "completed_jobs", label: "Jobs completed", format: number.format },
    {
      key: "provider_credit_kes",
      label: "Wallet credits",
      format: money.format,
    },
  ] as const;
  const asDate = (date: string) => new Date(`${date}T00:00:00Z`);
  return (
    <Panel
      id="daily-activity"
      title="Daily activity"
      description="Requests use submission dates. Jobs, wallet credits, and payouts use the dates each occurred in East Africa Time."
    >
      <div className={styles.sparkGrid} aria-hidden="true">
        {trends.map(({ key, label, format }) => {
          const maximum = Math.max(1, ...data.daily.map((row) => row[key]));
          return (
            <div className={styles.sparkCard} key={key}>
              <h3>{label}</h3>
              <div
                className={styles.spark}
                style={{ "--days": data.daily.length } as CSSProperties}
              >
                {data.daily.map((row) => (
                  <div
                    key={row.day}
                    title={`${dayFormat.format(asDate(row.day))} · ${format(row[key])}`}
                  >
                    <i style={{ height: `${(row[key] / maximum) * 100}%` }} />
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <details className={styles.details}>
        <summary>
          View daily counts <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Date (EAT)</th>
              <th scope="col">Requests</th>
              <th scope="col">Completed</th>
              <th scope="col">Credited</th>
              <th scope="col">Paid out</th>
            </tr>
          </thead>
          <tbody>
            {data.daily.map((row) => (
              <tr key={row.day}>
                <th scope="row">
                  <time dateTime={row.day}>
                    {dayFormat.format(asDate(row.day))}
                  </time>
                </th>
                <td>{number.format(row.requests)}</td>
                <td>{number.format(row.completed_jobs)}</td>
                <td>{money.format(row.provider_credit_kes)}</td>
                <td>{money.format(row.paid_out_kes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </Panel>
  );
}

function Services({ data }: { data: ProviderAnalytics }) {
  return (
    <Panel
      id="service-performance"
      title="Service performance"
      description="Up to eight services ranked by requests. Open a service for response and completion details."
      href={`${base}/services`}
      linkLabel="View services"
    >
      {data.services.length ? (
        <div className={styles.serviceList}>
          {data.services.map(
            ({
              service_id,
              name,
              requests,
              responded,
              cohort_completed,
              completed_jobs,
            }) => (
              <details key={service_id} className={styles.details}>
                <summary>
                  <strong>{name}</strong>
                  <span>
                    {number.format(requests)}{" "}
                    {requests === 1 ? "request" : "requests"}
                  </span>
                  <ChevronDown size={16} aria-hidden="true" />
                </summary>
                <Rows
                  items={[
                    ["Recorded responses", number.format(responded)],
                    [
                      "Requests with recorded completion",
                      number.format(cohort_completed),
                    ],
                    [
                      "All jobs completed during period",
                      number.format(completed_jobs),
                    ],
                  ]}
                />
              </details>
            ),
          )}
        </div>
      ) : (
        <p className={styles.note}>
          No requests or completed jobs for any service in this period.
        </p>
      )}
    </Panel>
  );
}

export function AnalyticsDashboard({ data }: { data: ProviderAnalytics }) {
  const { totals, reach, reviews } = data;
  const formatCount = number.format;
  const formatMoney = money.format;
  return (
    <>
      <p className={styles.period}>
        {dateFormat.format(new Date(`${data.from}T00:00:00Z`))} –{" "}
        {dateFormat.format(new Date(`${data.to}T00:00:00Z`))} · East Africa Time
      </p>
      <dl className={styles.totals} aria-label="Performance overview">
        <div>
          <dt>Booking requests</dt>
          <dd>{formatCount(totals.requests)}</dd>
        </div>
        <div>
          <dt>Completed jobs</dt>
          <dd>{formatCount(totals.completed_jobs)}</dd>
        </div>
        <div>
          <dt>Settled earnings</dt>
          <dd>{formatMoney(totals.provider_credit_kes)}</dd>
        </div>
      </dl>
      <div className={styles.report}>
        <div className={styles.sections}>
          <Panel
            id="profile-reach"
            title="Profile and service reach"
            description="Recorded activity on your public pages. Call and WhatsApp link opens show contact intent."
          >
            <Rows
              items={providerTouchMetrics.map((key) => [
                reachLabels[key],
                formatCount(reach[key]),
              ])}
            />
            <p className={styles.note}>
              Counts include repeat actions from visitors who allow public
              analytics. Some visits are outside measured coverage.
            </p>
          </Panel>
          <Panel
            id="booking-requests"
            title="Booking requests"
            description="Latest status for requests received in this period. Newer requests may still be in progress."
            href={`${base}/jobs`}
            linkLabel="View jobs"
          >
            <Rows
              items={[
                ["Open", formatCount(totals.cohort_open)],
                ["Completed", formatCount(totals.cohort_current_completed)],
                ["Needs attention", formatCount(totals.cohort_attention)],
                ["Cancelled or closed", formatCount(totals.cohort_cancelled)],
              ]}
            />
            {totals.requests > 0 ? (
              <>
                <Rows
                  items={[
                    [
                      "Recorded response share",
                      `${formatCount(totals.responded)} of ${formatCount(totals.requests)} · ${percent.format(totals.responded / totals.requests)}`,
                    ],
                    [
                      "Median response time",
                      totals.response_p50_seconds === null
                        ? "No timed responses"
                        : responseTime(totals.response_p50_seconds),
                    ],
                    [
                      "90th percentile response time",
                      totals.response_p90_seconds === null
                        ? "No timed responses"
                        : responseTime(totals.response_p90_seconds),
                    ],
                  ]}
                />
                {totals.response_samples > 0 && (
                  <p className={styles.note}>
                    Response times use {formatCount(totals.response_samples)}{" "}
                    {totals.response_samples === 1 ? "request" : "requests"}{" "}
                    with a recorded response time.
                  </p>
                )}
              </>
            ) : (
              <p className={styles.note}>
                No booking requests received in this period.
              </p>
            )}
          </Panel>
        </div>
        <div className={styles.sections}>
          <Services data={data} />
          <Panel
            id="earnings-payouts"
            title="Earnings and payouts"
            description="Settled M-Pesa payments include amounts originally captured and later refunded. Wallet credits and payouts are distinct cash flows."
            href={`${base}/earnings`}
            linkLabel="View earnings"
          >
            <Rows
              items={[
                ["Settled payments", formatCount(totals.settled_payments)],
                ["Customer payments", formatMoney(totals.gross_kes)],
                ["Platform fees", formatMoney(totals.platform_fees_kes)],
                ["Credited to wallet", formatMoney(totals.provider_credit_kes)],
                ["Completed payouts", formatCount(totals.completed_payouts)],
                ["Paid out", formatMoney(totals.paid_out_kes)],
              ]}
            />
          </Panel>
        </div>
        <DailyActivity data={data} />
        <div className={styles.sections}>
          <Panel
            id="customer-ratings"
            title="Customer ratings"
            href={`${base}/reviews`}
            linkLabel="View reviews"
          >
            {reviews.count && reviews.average !== null ? (
              <>
                <p className={styles.note}>
                  {formatCount(reviews.count)}{" "}
                  {reviews.count === 1 ? "review" : "reviews"} in this period
                </p>
                <RatingChart
                  key={data.from}
                  distribution={[...reviews.distribution]
                    .sort((a, b) => b.rating - a.rating)
                    .map(({ rating, count }) => ({ value: rating, count }))}
                  count={reviews.count}
                  average={reviews.average}
                />
                {reviews.dimensions.length > 0 && (
                  <Rows
                    items={reviews.dimensions.map(
                      ({ dimension, count, average }) => [
                        ratingsLabels[dimension],
                        `${average.toFixed(1)} / 5 · ${formatCount(count)}`,
                      ],
                    )}
                  />
                )}
              </>
            ) : (
              <p className={styles.note}>No ratings in this period.</p>
            )}
          </Panel>
          <Panel
            id="social-link-clicks"
            title="Social link clicks"
            description="Clicks on the website and social links on your public profile."
          >
            {data.social.length ? (
              <Rows
                items={data.social.map(({ platform, count }) => [
                  socialLabels[platform],
                  formatCount(count),
                ])}
              />
            ) : (
              <p className={styles.note}>
                No link clicks recorded in this period.
              </p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
