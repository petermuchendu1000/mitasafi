import type { Metadata } from "next";
import type { CSSProperties } from "react";
import {
  ArrowDownToLine,
  ChevronDown,
  CircleCheck,
  CircleOff,
  Search,
  ServerOff,
} from "lucide-react";
import {
  demandAxes,
  demandBucketLabel,
  demandMarkets,
} from "@/lib/analytics/demand";
import {
  getAdminMarketplaceDemand,
  parseDemandFilters,
  type DemandCounts,
  type MarketplaceDemand,
} from "@/lib/services/admin-marketplace-demand";
import {
  marketplaceSignalsPeriods,
  parseMarketplaceSignalsPeriod,
} from "@/lib/services/admin-marketplace-signals";
import { axisDate, formatCount, fullDateRange } from "../analytics-view";
import common from "../collection/collection.module.css";
import styles from "./demand.module.css";

export const metadata: Metadata = { title: "Search demand | MitaSafi Admin" };
export const dynamic = "force-dynamic";

const basePath = "/admin/analytics/demand";
const axisLabels = {
  area: "Area",
  category: "Category",
  budget: "Budget",
  area_category: "Area and category",
};
const marketLabels = { services: "Services", rentals: "Rentals" };
const countFormat = new Intl.NumberFormat("en-KE", {
  style: "percent",
  maximumFractionDigits: 1,
});

function sum(row: DemandCounts) {
  return row.matches + row.no_matches + row.unavailable;
}

function share(row: DemandCounts) {
  const measured = row.matches + row.no_matches;
  return measured > 0 ? countFormat.format(row.no_matches / measured) : "—";
}

function Overview({ data }: { data: DemandCounts }) {
  const metrics = [
    {
      label: "Measured searches",
      value: sum(data),
      hint: "First result pages",
      icon: Search,
    },
    {
      label: "With matches",
      value: data.matches,
      hint: "One or more results",
      icon: CircleCheck,
    },
    {
      label: "Without matches",
      value: data.no_matches,
      hint:
        data.matches + data.no_matches > 0
          ? `${share(data)} of successful loads`
          : "No successful loads",
      icon: CircleOff,
    },
    {
      label: "Unavailable",
      value: data.unavailable,
      hint: "Results could not load",
      icon: ServerOff,
    },
  ];
  return (
    <dl className={common.metrics} aria-label="Search demand totals">
      {metrics.map(({ label, value, hint, icon: Icon }) => (
        <div key={label}>
          <dt>
            <Icon size={17} aria-hidden="true" />
            {label}
          </dt>
          <dd>
            <strong>{formatCount(value)}</strong>
            <span>{hint}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function DailyTrend({ report }: { report: MarketplaceDemand }) {
  const maximum = Math.max(1, ...report.daily.map(sum));
  return (
    <section className={common.panel} aria-labelledby="demand-daily">
      <header className={common.panelHeader}>
        <div>
          <h2 id="demand-daily">Daily search outcomes</h2>
          <p>Measured searches by day in East Africa Time.</p>
        </div>
      </header>
      <div className={styles.legend} aria-hidden="true">
        <span>With matches</span>
        <span>Without matches</span>
        <span>Unavailable</span>
      </div>
      <div
        className={`${common.graph} ${styles.graph}`}
        style={{ "--day-count": report.daily.length } as CSSProperties}
        aria-hidden="true"
      >
        {report.daily.map((row) => (
          <div
            key={row.day}
            title={`${axisDate(row.day)} · ${formatCount(row.matches)} with matches · ${formatCount(row.no_matches)} without matches · ${formatCount(row.unavailable)} unavailable`}
          >
            <i style={{ height: `${(row.matches / maximum) * 100}%` }} />
            <i style={{ height: `${(row.no_matches / maximum) * 100}%` }} />
            <i style={{ height: `${(row.unavailable / maximum) * 100}%` }} />
          </div>
        ))}
      </div>
      <p className={common.axis} aria-hidden="true">
        <span>{axisDate(report.from)}</span>
        <span>{axisDate(report.to)}</span>
      </p>
      <details className={common.notes}>
        <summary>
          View daily counts <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <table className={`${common.table} ${styles.dailyTable}`}>
          <thead>
            <tr>
              <th scope="col">Date (EAT)</th>
              <th scope="col">With matches</th>
              <th scope="col">Without matches</th>
              <th scope="col">Load failed</th>
            </tr>
          </thead>
          <tbody>
            {report.daily.map((row) => (
              <tr key={row.day}>
                <th scope="row">
                  <time dateTime={row.day}>{axisDate(row.day)}</time>
                </th>
                <td>{formatCount(row.matches)}</td>
                <td>{formatCount(row.no_matches)}</td>
                <td>{formatCount(row.unavailable)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

function Breakdown({
  report,
  sort,
}: {
  report: MarketplaceDemand;
  sort: "volume" | "gaps";
}) {
  const entries = report.rows
    .map((row) => ({
      ...row,
      label: demandBucketLabel(report.market, report.axis, row.bucket),
    }))
    .sort(
      (a, b) =>
        (sort === "gaps" ? b.no_matches - a.no_matches : 0) ||
        sum(b) - sum(a) ||
        a.label.localeCompare(b.label, "en-KE"),
    );
  const visible = entries.slice(0, 12);
  return (
    <section className={common.panel} aria-labelledby="demand-breakdown">
      <header className={common.panelHeader}>
        <div>
          <h2 id="demand-breakdown">
            Demand by {axisLabels[report.axis].toLowerCase()}
          </h2>
          <p>
            Showing {formatCount(visible.length)} of{" "}
            {formatCount(entries.length)} measured groups. Download the CSV for
            every group.
          </p>
        </div>
      </header>
      <table className={`${common.table} ${styles.breakdownTable}`}>
        <thead>
          <tr>
            <th scope="col">{axisLabels[report.axis]}</th>
            <th scope="col">With matches</th>
            <th scope="col">Without matches</th>
            <th scope="col">Load failed</th>
            <th scope="col">Without matches share</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((row) => (
            <tr key={row.bucket}>
              <th scope="row">{row.label}</th>
              <td>{formatCount(row.matches)}</td>
              <td>{formatCount(row.no_matches)}</td>
              <td>{formatCount(row.unavailable)}</td>
              <td>{share(row)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>Without matches share uses successful result loads only.</p>
    </section>
  );
}

export default async function DemandPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const period = parseMarketplaceSignalsPeriod(query.days);
  const { market, axis } = parseDemandFilters(query.market, query.axis);
  const sort = query.sort === "gaps" ? "gaps" : "volume";
  const filter = `market=${market}&axis=${axis}&sort=${sort}`;
  const href = (days: number) => `${basePath}?days=${days}&${filter}`;
  const report = await getAdminMarketplaceDemand(period, market, axis);
  return (
    <section
      className={`${common.page} ${styles.reportPage}`}
      aria-labelledby="demand-title"
    >
      <nav className={styles.reportNav} aria-label="Analytics reports">
        <a className={common.link} href="/admin/analytics">
          Platform analytics
        </a>
        <a className={common.link} href="/admin/analytics/journeys">
          Site journeys
        </a>
        <a className={common.link} href="/admin/analytics/progression">
          Marketplace progression
        </a>
        <a className={common.link} href="/admin/analytics/experience">
          Site experience
        </a>
      </nav>
      <header className={common.heading}>
        <h1 id="demand-title">Search demand</h1>
        <p>
          See where renters and service customers find options and where demand
          goes unmet.
        </p>
      </header>
      <div className={common.controls}>
        <nav className={common.tabs} aria-label="Reporting period">
          {marketplaceSignalsPeriods.map(({ value, label }) => (
            <a
              key={value}
              href={href(value)}
              aria-current={period === value ? "page" : undefined}
            >
              Last {label}
            </a>
          ))}
        </nav>
        {report && (
          <a
            className={common.link}
            href={`${basePath}/export?days=${period}&${filter}`}
            download
          >
            <ArrowDownToLine size={17} aria-hidden="true" /> Download demand CSV
          </a>
        )}
      </div>
      <form className={styles.filters} action={basePath} method="get">
        <input type="hidden" name="days" value={period} />
        <label>
          Market
          <select name="market" defaultValue={market}>
            {demandMarkets.map((item) => (
              <option value={item} key={item}>
                {marketLabels[item]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Breakdown
          <select name="axis" defaultValue={axis}>
            {demandAxes.map((item) => (
              <option value={item} key={item}>
                {axisLabels[item]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Sort groups
          <select name="sort" defaultValue={sort}>
            <option value="volume">Most measured searches</option>
            <option value="gaps">Most searches without matches</option>
          </select>
        </label>
        <button type="submit">Apply</button>
      </form>
      {report && (
        <p className={common.empty}>
          {fullDateRange(report.from, report.to)} · {marketLabels[market]} ·
          East Africa Time
        </p>
      )}
      {report && sum(report.totals) > 0 ? (
        <>
          <Overview data={report.totals} />
          <DailyTrend report={report} />
          <Breakdown report={report} sort={sort} />
        </>
      ) : (
        <section className={common.panel} role="status">
          <h2>
            {report
              ? "No measured demand in this period"
              : "Search demand report unavailable"}
          </h2>
          <p>
            {report
              ? "Try a longer period or a different market."
              : "Reload to try again with these filters."}
          </p>
          {!report && (
            <a className={common.link} href={href(period)}>
              Reload report
            </a>
          )}
        </section>
      )}
      <details className={`${common.panel} ${common.notes}`}>
        <summary>
          How to read this report <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <ul className={common.help}>
          <li>
            Only first result pages from browsers with journey analytics enabled
            contribute. Multiple searches can come from one visitor.
          </li>
          <li>
            Unavailable means the results failed to load. The share without
            matches uses successful loads only.
          </li>
          <li>
            Each search contributes once to the selected breakdown. Alternative
            breakdowns are different views of the same searches.
          </li>
          <li>
            Area, category, and budget are broad search selections. This report
            counts interest. Booking and application outcomes are measured
            separately.
          </li>
        </ul>
      </details>
    </section>
  );
}
