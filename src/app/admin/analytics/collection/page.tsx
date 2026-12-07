import type { CSSProperties, ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowLeft,
  ChevronDown,
  Download,
  MousePointer2,
  Search,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import {
  isMarketplaceSignalPair,
  marketplaceSignalEvents,
} from "@/lib/analytics/signals";
import { parseEngagementFilters } from "@/lib/analytics/engagement";
import { getAdminMarketplaceEngagement } from "@/lib/services/admin-marketplace-engagement";
import {
  getAdminMarketplaceSignals,
  marketplaceOperationLabels,
  marketplaceSignalEventLabels,
  marketplaceSignalSurfaceLabels,
  marketplaceSignalsPeriods,
  parseMarketplaceSignalsPeriod,
  type MarketplaceOperation,
} from "@/lib/services/admin-marketplace-signals";
import { formatCount } from "../analytics-view";
import EngagementReport from "./EngagementReport";
import styles from "./collection.module.css";

export const metadata: Metadata = { title: "Data collection | MitaSafi Admin" };

export const dynamic = "force-dynamic";

const basePath = "/admin/analytics/collection";
const trends = {
  pageViews: "Page views",
  searches: "Searches",
  emptySearches: "No-result searches",
  intentActions: "Intent actions",
  operations: "Recorded outcomes",
} as const;
type Trend = keyof typeof trends;
type Report = NonNullable<
  Awaited<ReturnType<typeof getAdminMarketplaceSignals>>["data"]
>;

type ReportHref = (days: number, trend: Trend) => string;

const shortDate = new Intl.DateTimeFormat("en-KE", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
function displayDate(date: string) {
  return shortDate.format(new Date(`${date}T00:00:00Z`));
}

function MetricList({ entries }: { entries: [string, number][] }) {
  const max = Math.max(1, ...entries.map((entry) => entry[1]));
  return (
    <dl className={styles.breakdown}>
      {entries.map(([name, total]) => (
        <div
          key={name}
          style={
            { "--event-share": `${(total / max) * 100}%` } as CSSProperties
          }
        >
          <dt>{name}</dt>
          <dd>{formatCount(total)}</dd>
        </div>
      ))}
    </dl>
  );
}

function DailyTrend({
  report,
  trend,
  period,
  reportHref,
}: {
  report: Report;
  trend: Trend;
  period: number;
  reportHref: ReportHref;
}) {
  const maximum = Math.max(1, ...report.days.map((day) => day[trend]));
  const first = report.days[0];
  const last = report.days.at(-1);
  return (
    <section className={styles.panel} aria-labelledby="daily-trend">
      <header className={styles.panelHeader}>
        <div>
          <h2 id="daily-trend">Daily activity</h2>
          <p>{trends[trend]} · East Africa Time</p>
        </div>
      </header>
      <nav className={styles.tabs} aria-label="Daily activity metric">
        {Object.entries(trends).map(([key, text]) => (
          <a
            key={key}
            href={reportHref(period, key as Trend)}
            aria-current={trend === key ? "page" : undefined}
          >
            {text}
          </a>
        ))}
      </nav>
      <div
        className={styles.graph}
        aria-hidden="true"
        style={{ "--day-count": report.days.length } as CSSProperties}
      >
        {report.days.map((day) => (
          <div
            key={day.date}
            title={`${displayDate(day.date)} · ${formatCount(day[trend])}`}
          >
            <i style={{ height: `${(day[trend] / maximum) * 100}%` }} />
          </div>
        ))}
      </div>
      {first && last && (
        <p className={styles.axis} aria-hidden="true">
          <span>{displayDate(first.date)}</span>
          <span>{displayDate(last.date)}</span>
        </p>
      )}
      <details className={styles.notes}>
        <summary>
          View daily counts <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Date (EAT)</th>
              <th scope="col">{trends[trend]}</th>
            </tr>
          </thead>
          <tbody>
            {report.days.map((day) => (
              <tr key={day.date}>
                <th scope="row">
                  <time dateTime={day.date}>{displayDate(day.date)}</time>
                </th>
                <td>{formatCount(day[trend])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

function CollectionReport({
  report,
  trend,
  period,
  reportHref,
  engagement,
}: {
  report: Report;
  trend: Trend;
  period: number;
  reportHref: ReportHref;
  engagement: ReactNode;
}) {
  const { totals } = report;
  const emptyShare = totals.searches
    ? new Intl.NumberFormat("en-KE", {
        style: "percent",
        maximumFractionDigits: 1,
      }).format(totals.emptySearches / totals.searches)
    : null;
  const metrics = [
    {
      label: "Page views",
      count: totals.pageViews,
      hint: "Public marketplace pages",
      icon: MousePointer2,
    },
    {
      label: "Searches",
      count: totals.searches,
      hint: emptyShare
        ? `${emptyShare} found no results`
        : "Service and rental results",
      icon: Search,
    },
    {
      label: "Intent actions",
      count: totals.intentActions,
      hint: "Opens, comparisons and forms",
      icon: TrendingUp,
    },
    {
      label: "Recorded outcomes",
      count: totals.operations,
      hint: "From marketplace records",
      icon: ShieldCheck,
    },
  ];
  return (
    <>
      <dl className={styles.metrics} aria-label="Collection summary">
        {metrics.map(({ label, count, hint, icon: Icon }) => (
          <div key={label}>
            <dt>
              <Icon size={17} aria-hidden="true" /> {label}
            </dt>
            <dd>
              <strong>{formatCount(count)}</strong>
              <span>{hint}</span>
            </dd>
          </div>
        ))}
      </dl>
      {totals.pageViews + totals.searches + totals.intentActions === 0 && (
        <p className={styles.empty} role="status">
          No public activity has been recorded for this period. Recorded
          outcomes can still appear below.
        </p>
      )}
      {engagement}
      <DailyTrend
        report={report}
        trend={trend}
        period={period}
        reportHref={reportHref}
      />
      <div className={styles.twoUp}>
        <section className={styles.panel} aria-labelledby="interaction-mix">
          <header className={styles.panelHeader}>
            <div>
              <h2 id="interaction-mix">Interaction mix</h2>
              <p>Counts recorded on marketplace pages.</p>
            </div>
          </header>
          <MetricList
            entries={marketplaceSignalEvents.map((key) => [
              marketplaceSignalEventLabels[key],
              report.events[key],
            ])}
          />
        </section>
        <section className={styles.panel} aria-labelledby="recorded-outcomes">
          <header className={styles.panelHeader}>
            <div>
              <h2 id="recorded-outcomes">Recorded outcomes</h2>
              <p>Counts from source records by activity date.</p>
            </div>
          </header>
          <MetricList
            entries={(
              Object.keys(report.operations) as MarketplaceOperation[]
            ).map((key) => [
              marketplaceOperationLabels[key],
              report.operations[key],
            ])}
          />
        </section>
      </div>
      <section className={styles.panel} aria-labelledby="surface-coverage">
        <header className={styles.panelHeader}>
          <div>
            <h2 id="surface-coverage">Activity by page</h2>
            <p>Open a page group to see its recorded events.</p>
          </div>
        </header>
        <div className={styles.coverage}>
          {report.surfaces.map(({ surface, pageViews, events }) => (
            <details className={styles.notes} key={surface}>
              <summary>
                <span>{marketplaceSignalSurfaceLabels[surface]}</span>
                <span className={styles.summaryCount}>
                  {formatCount(pageViews)} views
                </span>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <MetricList
                entries={marketplaceSignalEvents
                  .filter((key) => isMarketplaceSignalPair(surface, key))
                  .map((key) => [
                    marketplaceSignalEventLabels[key],
                    events[key],
                  ])}
              />
            </details>
          ))}
        </div>
      </section>
      <details className={`${styles.panel} ${styles.notes}`}>
        <summary>
          <ShieldCheck size={18} aria-hidden="true" /> How collection works{" "}
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <ul className={styles.help}>
          <li>
            Interaction counts come from public page activity. Browser privacy
            settings and measurement preferences can reduce coverage.
          </li>
          <li>
            Records are counted on the day of the relevant event. Today’s totals
            are still in progress.
          </li>
          <li>
            One person can create several events, and one booking can create
            several outcomes. These totals measure activity volumes.
          </li>
          <li>
            Public counters store event totals by date, page group, action, hour
            and estimated device type. Older totals have day-level data only.
          </li>
          <li>
            Coverage includes the public page groups above. Installed web use
            shares the same reporting. Native app activity, unique visitors and
            conversion attribution are outside these totals.
          </li>
          <li>
            Device and hour counts include repeated events. Unknown devices
            still count towards hourly activity. No search terms, messages or
            account identifiers enter these counters.
          </li>
        </ul>
      </details>
    </>
  );
}

export default async function AnalyticsCollectionPage({
  searchParams,
}: {
  searchParams: Promise<{
    days?: string | string[];
    trend?: string | string[];
    metric?: string | string[];
    surface?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const period = parseMarketplaceSignalsPeriod(params.days);
  const trend =
    typeof params.trend === "string" && Object.hasOwn(trends, params.trend)
      ? (params.trend as Trend)
      : "pageViews";
  const { metric, surface } = parseEngagementFilters(
    params.metric,
    params.surface,
  );
  const reportHref: ReportHref = (days, trend) => {
    const query = new URLSearchParams({ days: String(days), trend });
    if (metric !== "all") query.set("metric", metric);
    if (surface !== "all") query.set("surface", surface);
    return `${basePath}?${query}`;
  };
  const [report, engagementData] = await Promise.all([
    getAdminMarketplaceSignals(period),
    getAdminMarketplaceEngagement(period, metric, surface),
  ]);
  const engagement = (
    <EngagementReport
      report={engagementData}
      period={period}
      trend={trend}
      metric={metric}
      surface={surface}
    />
  );
  return (
    <section className={styles.page} aria-labelledby="collection-title">
      <nav className={styles.controls} aria-label="Analytics reports">
        <Link href="/admin/analytics" className={styles.link} prefetch={false}>
          <ArrowLeft size={17} aria-hidden="true" /> Platform analytics
        </Link>
        <a href="/admin/analytics/journeys" className={styles.link}>
          View site journeys
        </a>
      </nav>
      <header className={styles.heading}>
        <h1 id="collection-title">Data collection</h1>
        <p>
          See demand across rentals and services alongside recorded marketplace
          outcomes.
        </p>
      </header>
      <div className={styles.controls}>
        <nav className={styles.tabs} aria-label="Reporting period">
          {marketplaceSignalsPeriods.map(({ value, label }) => (
            <a
              key={value}
              href={reportHref(value, trend)}
              aria-current={period === value ? "page" : undefined}
            >
              Last {label}
            </a>
          ))}
        </nav>
        {report.data && (
          <a
            className={styles.link}
            href={`${basePath}/export?days=${period}`}
            download
          >
            <Download size={17} aria-hidden="true" /> Download daily CSV
          </a>
        )}
      </div>
      {report.data ? (
        <CollectionReport
          report={report.data}
          trend={trend}
          period={period}
          reportHref={reportHref}
          engagement={engagement}
        />
      ) : (
        <>
          <div className={styles.panel} role="status">
            <h2>Collection report unavailable</h2>
            <p>Try loading this period again.</p>
            <a className={styles.link} href={reportHref(period, trend)}>
              Reload report
            </a>
          </div>
          {engagement}
        </>
      )}
    </section>
  );
}
