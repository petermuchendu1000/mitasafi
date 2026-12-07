import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CalendarDays, ChevronDown, Info } from "lucide-react";
import {
  adminAnalyticsPeriods,
  getAdminAnalytics,
  readAdminAnalyticsFilters,
  type AdminAnalytics,
  type AdminAnalyticsFilters,
} from "@/lib/services/admin-analytics";
import { AnalyticsTrend } from "./AnalyticsTrend";
import { BookingStatusChart, CategoryDemand } from "./AnalyticsBreakdowns";
import { CustomDates } from "./CustomDates";
import {
  analyticsHref,
  formatCount,
  formatKes,
  fullDateRange,
} from "./analytics-view";
import styles from "./analytics.module.css";

export const metadata: Metadata = {
  title: "Platform analytics | MitaSafi Admin",
};

type SearchParams = {
  period?: string | string[];
  from?: string | string[];
  to?: string | string[];
};
type Issues = ReturnType<typeof readAdminAnalyticsFilters>["issues"];

function ReportingPeriod({
  filters,
  issues,
  currentDate,
}: {
  filters: AdminAnalyticsFilters;
  issues: Issues;
  currentDate: string;
}) {
  const custom =
    filters.period === "custom" || Boolean(issues.from || issues.to);
  const valid = !Object.values(issues).some(Boolean);

  return (
    <div className={styles.toolbar}>
      <div className={styles.periodSummary}>
        {valid && (
          <p>
            <CalendarDays size={16} aria-hidden="true" />
            <span>
              {fullDateRange(filters.from, filters.to)}{" "}
              <span className={styles.zone}>
                EAT{filters.to === currentDate && " · Today so far"}
              </span>
            </span>
          </p>
        )}
        <nav aria-label="Reporting period" className={styles.periods}>
          {adminAnalyticsPeriods.map(({ value, label }) => (
            <Link
              key={value}
              href={analyticsHref({ ...filters, period: value })}
              prefetch={false}
              aria-current={
                valid && filters.period === value ? "page" : undefined
              }
            >
              {label}
            </Link>
          ))}
          <Link
            href={analyticsHref({
              period: "custom",
              from: filters.from || currentDate,
              to: filters.to || currentDate,
            })}
            prefetch={false}
            aria-current={custom ? "page" : undefined}
          >
            Custom dates
          </Link>
        </nav>
      </div>
      {custom && (
        <CustomDates
          key={analyticsHref(filters)}
          dates={filters}
          issues={issues}
          currentDate={currentDate}
        />
      )}
      {issues.period && (
        <p className={styles.error} role="alert">
          {issues.period}
        </p>
      )}
    </div>
  );
}

function Summary({ totals }: { totals: AdminAnalytics["totals"] }) {
  const metrics = [
    {
      label: "Gross booking value",
      value: formatKes(totals.grossKes),
      detail: `${formatCount(totals.settledPayments)} settled ${totals.settledPayments === 1 ? "payment" : "payments"}`,
    },
    {
      label: "Booking requests",
      value: formatCount(totals.requests),
      detail: "Submitted in this period",
    },
    {
      label: "Completed bookings",
      value: formatCount(totals.completed),
      detail: "Completed in this period",
    },
    {
      label: "Active listed providers",
      value: formatCount(totals.currentActiveProviders),
      detail: "Current marketplace snapshot",
    },
  ];
  return (
    <dl className={styles.metrics} aria-label="Marketplace summary">
      {metrics.map(({ label, value, detail }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <strong>{value}</strong>
            <span>{detail}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function MetricsNotes() {
  return (
    <details className={styles.notes}>
      <summary>
        <Info size={16} aria-hidden="true" /> How these metrics are counted{" "}
        <ChevronDown size={15} aria-hidden="true" />
      </summary>
      <dl>
        <div>
          <dt>Gross booking value</dt>
          <dd>
            Recorded M-Pesa booking captures in KES, matched to a provider
            wallet credit and grouped by confirmation date. The total is before
            refunds. Rent and payouts are outside this report.
          </dd>
        </div>
        <div>
          <dt>Booking activity</dt>
          <dd>
            Requests use the submission date. The completion count uses the
            recorded completion date and can include earlier requests.
          </dd>
        </div>
        <div>
          <dt>Booking status and categories</dt>
          <dd>
            Status reflects where requests from the selected dates stand now.
            Categories reflect the currently linked catalog. Unlinked requests
            are counted separately.
          </dd>
        </div>
        <div>
          <dt>Active listed providers</dt>
          <dd>
            Active provider accounts with at least one published, publicly
            listed service at the time of the report.
          </dd>
        </div>
      </dl>
    </details>
  );
}

function Dashboard({ data }: { data: AdminAnalytics }) {
  const frequency = data.granularity === "day" ? "Daily" : "7-day totals";
  return (
    <>
      <Summary totals={data.totals} />
      <div className={styles.charts}>
        <section className={styles.panel} aria-labelledby="analytics-gross">
          <header>
            <h2 id="analytics-gross">Gross booking value over time</h2>
            <p>{frequency} · M-Pesa payments before refunds</p>
          </header>
          <AnalyticsTrend data={data.series} mode="gross" />
        </section>
        <section className={styles.panel} aria-labelledby="analytics-status">
          <header>
            <h2 id="analytics-status">Booking status</h2>
            <p>Current status of requests from this period</p>
          </header>
          <BookingStatusChart
            mix={data.statusMix}
            total={data.totals.requests}
          />
        </section>
        <section className={styles.panel} aria-labelledby="analytics-activity">
          <header>
            <h2 id="analytics-activity">Booking activity over time</h2>
            <p>{frequency} · Requests and completions by recorded date</p>
          </header>
          <AnalyticsTrend data={data.series} mode="activity" />
        </section>
        <section
          className={styles.panel}
          aria-labelledby="analytics-categories"
        >
          <header>
            <h2 id="analytics-categories">Categories by requests</h2>
            <p>Top service categories by booking demand</p>
          </header>
          <CategoryDemand data={data} />
        </section>
      </div>
      <MetricsNotes />
    </>
  );
}

export default async function AdminAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const now = new Date();
  const { filters, issues } = readAdminAnalyticsFilters(
    await searchParams,
    now,
  );
  const valid = !Object.values(issues).some(Boolean);
  const report = valid ? await getAdminAnalytics(filters, now) : null;
  const currentDate = readAdminAnalyticsFilters({}, now).filters.to;

  return (
    <section className={styles.page} aria-labelledby="analytics-title">
      <header className={styles.pageHeader}>
        <h1 id="analytics-title">Platform analytics</h1>
        <p>
          Booking, payment and provider activity for the services marketplace.
        </p>
        <nav className="flex flex-wrap gap-x-5" aria-label="Analytics reports">
          <Link
            href="/admin/analytics/collection"
            className={`${styles.textLink} justify-self-start`}
            prefetch={false}
          >
            View data collection <ArrowRight size={17} aria-hidden="true" />
          </Link>
          <a className={styles.textLink} href="/admin/analytics/journeys">
            View site journeys <ArrowRight size={17} aria-hidden="true" />
          </a>
          <a className={styles.textLink} href="/admin/analytics/progression">
            Marketplace progression <ArrowRight size={17} aria-hidden="true" />
          </a>
          <a className={styles.textLink} href="/admin/analytics/demand">
            Search demand <ArrowRight size={17} aria-hidden="true" />
          </a>
          <a className={styles.textLink} href="/admin/analytics/experience">
            Site experience <ArrowRight size={17} aria-hidden="true" />
          </a>
          <a className={styles.textLink} href="/admin/analytics/growth">
            Acquisition and onboarding{" "}
            <ArrowRight size={17} aria-hidden="true" />
          </a>
        </nav>
      </header>
      <ReportingPeriod
        filters={filters}
        issues={issues}
        currentDate={currentDate}
      />
      {report?.data ? (
        <Dashboard data={report.data} />
      ) : (
        report && (
          <section className={styles.notice} role="status">
            <h2>Analytics unavailable</h2>
            <p>Reload to try again for the same dates.</p>
            <a className={styles.textLink} href={analyticsHref(filters)}>
              Reload analytics
            </a>
          </section>
        )
      )}
    </section>
  );
}
