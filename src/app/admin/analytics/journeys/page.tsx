import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  ChevronDown,
  Clock3,
  Eye,
  Footprints,
  Globe2,
} from "lucide-react";
import { journeySurfaces, type JourneySurface } from "@/lib/analytics/journey";
import {
  getAdminMarketplaceJourney,
  type MarketplaceJourney,
} from "@/lib/services/admin-marketplace-journey";
import {
  marketplaceSignalsPeriods,
  parseMarketplaceSignalsPeriod,
} from "@/lib/services/admin-marketplace-signals";
import { axisDate, formatCount, fullDateRange } from "../analytics-view";
import common from "../collection/collection.module.css";
import styles from "./journeys.module.css";

export const metadata: Metadata = { title: "Site journeys | MitaSafi Admin" };
export const dynamic = "force-dynamic";

const basePath = "/admin/analytics/journeys";
const surfaces: Record<JourneySurface, string> = {
  home: "Home",
  services: "Services home",
  service_browse: "Service listings",
  provider_detail: "Provider profiles",
  service_request: "Booking form",
  rentals: "Rental listings",
  rental_detail: "Rental details",
  local_search: "Local search pages",
  landlords: "For landlords",
  tenant_guide: "Tenant guide",
  sign_in: "Sign in",
  sign_up: "Sign up",
};
const entryLabels = {
  direct: "Direct or unknown",
  search: "Organic search",
  social: "Organic social",
  email: "Email",
  paid_search: "Paid search",
  paid_social: "Paid social",
  referral: "Other referral",
};
const outboundLabels = {
  call: "Phone links",
  email: "Email links",
  maps: "Maps links",
  social: "Social links",
  other: "Other external links",
};
const percent = new Intl.NumberFormat("en-KE", {
  style: "percent",
  maximumFractionDigits: 1,
});

function duration(seconds: number) {
  const total = Math.round(seconds);
  if (total < 60) return `${formatCount(total)} s`;
  const minutes = Math.trunc(total / 60);
  if (minutes < 60) return `${minutes} m ${total % 60} s`;
  return `${formatCount(Math.trunc(minutes / 60))} h ${minutes % 60} m`;
}

function ReportPanel({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className={common.panel} aria-labelledby={id}>
      <header className={common.panelHeader}>
        <div>
          <h2 id={id}>{title}</h2>
          <p>{description}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

function Breakdown({
  items,
  empty,
  denominator,
}: {
  items: { label: string; count: number }[];
  empty: string;
  denominator?: number;
}) {
  if (!items.some(({ count }) => count > 0)) return <p>{empty}</p>;
  const maximum = denominator || Math.max(...items.map(({ count }) => count));
  return (
    <dl className={common.breakdown}>
      {items.map(({ label, count }) => (
        <div
          key={label}
          style={
            {
              "--event-share": `${Math.min(1, count / maximum) * 100}%`,
            } as CSSProperties
          }
        >
          <dt>{label}</dt>
          <dd>
            {formatCount(count)}
            {denominator && count <= denominator ? (
              <span className={styles.share}>
                {percent.format(count / denominator)}
              </span>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function DailyTrend({ report }: { report: MarketplaceJourney }) {
  const max = Math.max(1, ...report.daily.map(({ views }) => views));
  return (
    <ReportPanel
      id="journeys-daily"
      title="Daily activity"
      description="Recorded page views by day in East Africa Time. Today’s count is still in progress."
    >
      <div
        className={common.graph}
        aria-hidden="true"
        style={{ "--day-count": report.daily.length } as CSSProperties}
      >
        {report.daily.map(({ day, views }) => (
          <div
            key={day}
            title={`${axisDate(day)} · ${formatCount(views)} views`}
          >
            <i style={{ height: `${(views / max) * 100}%` }} />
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
        <table className={common.table}>
          <thead>
            <tr>
              <th scope="col">Date (EAT)</th>
              <th scope="col">Views</th>
              <th scope="col">Active time</th>
            </tr>
          </thead>
          <tbody>
            {report.daily.map(({ day, views, active_seconds }) => (
              <tr key={day}>
                <th scope="row">
                  <time dateTime={day}>{axisDate(day)}</time>
                </th>
                <td>{formatCount(views)}</td>
                <td>{duration(active_seconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </ReportPanel>
  );
}

function Movement({ rows }: { rows: MarketplaceJourney["rows"] }) {
  const transitions = rows
    .filter(({ kind }) => kind === "transition")
    .sort(
      (a, b) =>
        b.samples - a.samples ||
        a.bucket.localeCompare(b.bucket) ||
        a.surface.localeCompare(b.surface),
    );

  function table(entries: typeof transitions) {
    return (
      <table className={`${common.table} ${styles.routeTable}`}>
        <thead>
          <tr>
            <th scope="col">Previous page group</th>
            <th scope="col">Next page group</th>
            <th scope="col">Moves</th>
          </tr>
        </thead>
        <tbody>
          {entries.map(({ surface, bucket, samples }) => (
            <tr key={`${bucket}:${surface}`}>
              <th scope="row">{surfaces[bucket as JourneySurface]}</th>
              <td>{surfaces[surface]}</td>
              <td>{formatCount(samples)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  return (
    <ReportPanel
      id="journeys-movement"
      title="On-site movement"
      description="Most frequent moves between measured page groups. A move can start and end in the same group."
    >
      {transitions.length ? (
        table(transitions.slice(0, 6))
      ) : (
        <p>No page moves recorded.</p>
      )}
      {transitions.length > 6 && (
        <details className={common.notes}>
          <summary>
            View {formatCount(transitions.length - 6)} more routes{" "}
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          {table(transitions.slice(6))}
        </details>
      )}
    </ReportPanel>
  );
}

function JourneyDashboard({ report }: { report: MarketplaceJourney }) {
  const combine = (
    kind: MarketplaceJourney["rows"][number]["kind"],
    bucket?: string,
  ) =>
    report.rows.reduce(
      (total, row) =>
        row.kind === kind && (!bucket || row.bucket === bucket)
          ? total + row.units
          : total,
      0,
    );

  const entryTotal = combine("entry");
  const scrollCounts = [25, 50, 75, 90].map((threshold) => ({
    label: `${threshold}% of page`,
    count: combine("scroll", String(threshold)),
  }));
  const metrics = [
    { label: "Recorded views", value: formatCount(report.views), icon: Eye },
    {
      label: "Active time",
      value: duration(report.activeSeconds),
      icon: Clock3,
    },
    {
      label: "Active time per view",
      value: report.views ? duration(report.activeSeconds / report.views) : "—",
      icon: Globe2,
    },
    {
      label: "On-site moves",
      value: formatCount(combine("transition")),
      icon: Footprints,
    },
  ];

  return (
    <>
      <dl className={common.metrics} aria-label="Journey measurement totals">
        {metrics.map(({ label, value, icon: Icon }) => (
          <div key={label}>
            <dt>
              <Icon size={17} aria-hidden="true" />
              {label}
            </dt>
            <dd>
              <strong>{value}</strong>
            </dd>
          </div>
        ))}
      </dl>
      <p className={common.empty}>
        Active time per view divides total active seconds by recorded views.
        Views and time arrive separately and may have different coverage.
      </p>
      <DailyTrend report={report} />
      <div className={common.twoUp}>
        <Movement rows={report.rows} />
        <ReportPanel
          id="journeys-entry"
          title="Entry channels"
          description={`${formatCount(entryTotal)} measured entries grouped by campaign or referrer category.`}
        >
          <Breakdown
            items={Object.entries(entryLabels).map(([bucket, label]) => ({
              label,
              count: combine("entry", bucket),
            }))}
            denominator={entryTotal}
            empty="No entries recorded."
          />
        </ReportPanel>
        <ReportPanel
          id="journeys-scroll"
          title="Scroll depth"
          description={`Milestone counts across ${formatCount(report.views)} recorded page views. A view can reach several milestones.`}
        >
          <Breakdown
            items={scrollCounts}
            denominator={report.views}
            empty="No scroll milestones recorded."
          />
          {scrollCounts.some(({ count }) => count > report.views) && (
            <p>
              Some milestones exceed the available view count. Those rows show
              counts only.
            </p>
          )}
        </ReportPanel>
        <ReportPanel
          id="journeys-outbound"
          title="Outbound actions"
          description="Links people use to leave MitaSafi or open a phone, email or maps app."
        >
          <Breakdown
            items={Object.entries(outboundLabels).map(([bucket, label]) => ({
              label,
              count: combine("outbound", bucket),
            }))}
            empty="No outbound actions recorded."
          />
        </ReportPanel>
      </div>
      <div className={common.twoUp}>
        <ReportPanel
          id="journeys-platform"
          title="Browser and installed web app"
          description="Installed web app activity uses standalone mode detection."
        >
          <table className={common.table}>
            <thead>
              <tr>
                <th scope="col">Platform</th>
                <th scope="col">Views</th>
                <th scope="col">Active time</th>
              </tr>
            </thead>
            <tbody>
              {[
                ["browser", "Browser"],
                ["installed_web", "Installed web app"],
              ].map(([bucket, label]) => (
                <tr key={bucket}>
                  <th scope="row">{label}</th>
                  <td>{formatCount(combine("page", bucket))}</td>
                  <td>{duration(combine("active", bucket))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ReportPanel>
        <ReportPanel
          id="journeys-surfaces"
          title="Activity by page group"
          description="Page views and foreground active time."
        >
          <details className={common.notes}>
            <summary>
              View all page groups <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <table className={common.table}>
              <thead>
                <tr>
                  <th scope="col">Page group</th>
                  <th scope="col">Views</th>
                  <th scope="col">Active time</th>
                </tr>
              </thead>
              <tbody>
                {journeySurfaces.map((surface) => {
                  const rows = report.rows.filter(
                    (row) => row.surface === surface,
                  );
                  const views = rows.reduce(
                    (sum, row) => (row.kind === "page" ? sum + row.units : sum),
                    0,
                  );
                  const active = rows.reduce(
                    (sum, row) =>
                      row.kind === "active" ? sum + row.units : sum,
                    0,
                  );
                  return (
                    <tr key={surface}>
                      <th scope="row">{surfaces[surface]}</th>
                      <td>{formatCount(views)}</td>
                      <td>{duration(active)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </details>
        </ReportPanel>
      </div>
    </>
  );
}

export default async function JourneysPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string | string[] }>;
}) {
  const query = await searchParams;
  const period = parseMarketplaceSignalsPeriod(query.days);
  const report = await getAdminMarketplaceJourney(period);
  return (
    <section className={common.page} aria-labelledby="journeys-title">
      <nav className={styles.reportNav} aria-label="Analytics reports">
        <a className={common.link} href="/admin/analytics">
          Platform analytics
        </a>
        <a className={common.link} href="/admin/analytics/collection">
          Data collection
        </a>
        <a className={common.link} href="/admin/analytics/progression">
          Marketplace progression
        </a>
        <span aria-current="page">Site journeys</span>
      </nav>
      <header className={common.heading}>
        <h1 id="journeys-title">Site journeys</h1>
        <p>Measured public visits with journey analytics enabled.</p>
      </header>
      <div className={common.controls}>
        <nav className={common.tabs} aria-label="Reporting period">
          {marketplaceSignalsPeriods.map(({ value, label }) => (
            <a
              key={value}
              href={`${basePath}?days=${value}`}
              aria-current={period === value ? "page" : undefined}
            >
              Last {label}
            </a>
          ))}
        </nav>
        {report && (
          <a
            className={common.link}
            href={`${basePath}/export?days=${period}`}
            download
          >
            <ArrowDownToLine size={17} aria-hidden="true" /> Download journey
            CSV
          </a>
        )}
      </div>
      {report && (
        <p className={common.empty}>
          {fullDateRange(report.from, report.to)} · EAT
        </p>
      )}
      {report?.rows.length ? (
        <JourneyDashboard report={report} />
      ) : (
        <section className={common.panel} role="status">
          <h2>
            {report
              ? "No journey activity in this period"
              : "Journey report unavailable"}
          </h2>
          <p>
            {report
              ? "Activity appears after visitors turn on journey analytics and use a measured page."
              : "Reload to try again for the same dates."}
          </p>
          {!report && (
            <a className={common.link} href={`${basePath}?days=${period}`}>
              Reload report <ArrowRight size={16} aria-hidden="true" />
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
            Counts reflect consenting activity, including repeat views and
            moves. They cannot tell you how many different people visited.
          </li>
          <li>
            Active time pauses in the background and stops counting after 30
            seconds without interaction.
          </li>
          <li>
            Entry and outbound counts use broad categories. On-site moves cover
            consecutive measured page groups only.
          </li>
          <li>
            Earlier public activity is available in Data collection. The new
            measures start with this release.
          </li>
        </ul>
      </details>
    </section>
  );
}
