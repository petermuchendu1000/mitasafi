import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { MonthlyChart, RatingChart } from "./AnalyticsCharts";
import type { getProviderAnalytics } from "./actions";
import styles from "./analytics.module.css";

type AnalyticsData = NonNullable<
  Awaited<ReturnType<typeof getProviderAnalytics>>
>;
const count = new Intl.NumberFormat("en-KE");
const money = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const formatMoney = (amount: number) => `KES ${money.format(amount)}`;
const formatScore = (score: number) => score.toFixed(1);
const base = "/dashboard/provider";

function measure(
  value: number | null,
  format: (value: number) => string = count.format,
) {
  return value == null ? "Unavailable" : format(value);
}

function responseTime(minutes: number) {
  const rounded = Math.round(minutes);
  if (rounded === 0) return "Under 1 min";
  if (rounded < 60) return `${count.format(rounded)} min`;
  const hours = Math.floor(rounded / 60);
  const remainder = rounded % 60;
  return `${count.format(hours)} hr${remainder ? ` ${remainder} min` : ""}`;
}

export function AnalyticsDashboard({ data }: { data: AnalyticsData }) {
  const { months, requests, reviews, topServices } = data;
  const start = months[0].label;
  const end = months[months.length - 1].label;
  const percentage =
    requests && requests.total
      ? `${Math.round((requests.recordedResponses / requests.total) * 100)}%`
      : null;
  const unavailable = [
    data.completedJobs,
    data.settledEarnings,
    requests,
    reviews,
  ].some((value) => value === null);

  return (
    <>
      <p className={styles.period}>
        {start} to {end} · Kenya time · Includes the current month to date
      </p>
      <dl className={styles.totals}>
        <div>
          <dt>Settled earnings</dt>
          <dd>{measure(data.settledEarnings, formatMoney)}</dd>
        </div>
        <div>
          <dt>Completed jobs</dt>
          <dd>{measure(data.completedJobs)}</dd>
        </div>
        <div>
          <dt>Booking requests</dt>
          <dd>{measure(requests?.total ?? null)}</dd>
        </div>
      </dl>
      {unavailable && (
        <form
          className={styles.retry}
          action={`${base}/analytics`}
          method="get"
        >
          <p className={styles.note}>Some metrics couldn’t load.</p>
          {months.length === 3 && (
            <input type="hidden" name="months" value="3" />
          )}
          <button className={styles.link} type="submit">
            Reload analytics
          </button>
        </form>
      )}

      <div className={styles.sections}>
        <section className={styles.panel} aria-labelledby="earnings-trend">
          <div className={styles.panelHeading}>
            <h2 id="earnings-trend">Earnings by month</h2>
            <Link className={styles.link} href={`${base}/earnings`}>
              View earnings <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
          </div>
          <p className={styles.note}>
            Payments settled to your wallet after fees.
          </p>
          <MonthlyChart months={months} metric="earnings" />
        </section>

        <section className={styles.panel} aria-labelledby="jobs-trend">
          <div className={styles.panelHeading}>
            <h2 id="jobs-trend">Jobs by month</h2>
            <Link className={styles.link} href={`${base}/jobs?tab=completed`}>
              View jobs <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
          </div>
          <p className={styles.note}>
            Counted in the month the work was completed.
          </p>
          <MonthlyChart months={months} metric="jobs" />
        </section>
      </div>

      <div className={styles.sections}>
        <section className={styles.panel} aria-labelledby="top-services">
          <div className={styles.panelHeading}>
            <h2 id="top-services">Top services</h2>
          </div>
          {topServices === null ? (
            <p className={styles.note}>Top services are unavailable.</p>
          ) : topServices.length ? (
            <ul className={styles.ranked}>
              {topServices.map(({ id, name, count: jobs }) => (
                <li key={id}>
                  <span>{name}</span>
                  <strong>
                    {count.format(jobs)} {jobs === 1 ? "job" : "jobs"}
                  </strong>
                  <div className={styles.track} aria-hidden="true">
                    <span
                      style={{
                        width: `${(jobs / topServices[0].count) * 100}%`,
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.note}>
              Your most completed services will appear here.
            </p>
          )}
        </section>
        <section className={styles.panel} aria-labelledby="request-activity">
          <div className={styles.panelHeading}>
            <h2 id="request-activity">Request activity</h2>
          </div>
          {requests === null ? (
            <p className={styles.note}>Request activity is unavailable.</p>
          ) : !requests.total ? (
            <p className={styles.note}>No requests in this period.</p>
          ) : (
            <dl className={styles.rows}>
              <div>
                <dt>Recorded responses</dt>
                <dd>
                  {count.format(requests.recordedResponses)} of{" "}
                  {count.format(requests.total)}
                  {percentage && ` · ${percentage}`}
                </dd>
              </div>
              {requests.medianMinutes != null && (
                <div>
                  <dt>Median time to recorded response</dt>
                  <dd>{responseTime(requests.medianMinutes)}</dd>
                </div>
              )}
            </dl>
          )}
        </section>
      </div>

      <section className={styles.panel} aria-labelledby="customer-reviews">
        <div className={styles.panelHeading}>
          <h2 id="customer-reviews">Customer ratings</h2>
          <Link className={styles.link} href={`${base}/reviews`}>
            View reviews <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
        </div>
        {reviews === null ? (
          <p className={styles.note}>Customer ratings are unavailable.</p>
        ) : !reviews.count ? (
          <p className={styles.note}>No ratings in this period.</p>
        ) : (
          <>
            <p className={styles.note}>
              {count.format(reviews.count)}{" "}
              {reviews.count === 1 ? "review" : "reviews"} in this period
            </p>
            <div className={styles.ratingDetails}>
              <RatingChart
                key={months[0].key}
                distribution={reviews.distribution}
                count={reviews.count}
                average={reviews.average}
              />
              {reviews.dimensions.length > 0 && (
                <dl className={styles.rows} aria-label="Ratings by category">
                  {reviews.dimensions.map(({ label, value }) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{formatScore(value)} / 5</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          </>
        )}
      </section>
    </>
  );
}
