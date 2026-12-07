import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import {
  ArrowDownToLine,
  ChevronDown,
  MousePointer2,
  PanelsTopLeft,
  Timer,
} from "lucide-react";
import { engagementDeviceLabels } from "@/lib/analytics/engagement";
import {
  experienceErrors,
  experienceRatings,
  experienceVitals,
  type ExperienceVital,
} from "@/lib/analytics/experience";
import { journeySurfaces, type JourneySurface } from "@/lib/analytics/journey";
import {
  experienceStreams,
  getAdminMarketplaceExperience,
  parseExperienceDevice,
  summarizeVital,
  type MarketplaceExperience,
} from "@/lib/services/admin-marketplace-experience";
import {
  marketplaceSignalSurfaceLabels,
  marketplaceSignalsPeriods,
  parseMarketplaceSignalsPeriod,
} from "@/lib/services/admin-marketplace-signals";
import { axisDate, formatCount, fullDateRange } from "../analytics-view";
import common from "../collection/collection.module.css";
import styles from "./experience.module.css";

export const metadata: Metadata = { title: "Site experience | MitaSafi Admin" };
export const dynamic = "force-dynamic";

const basePath = "/admin/analytics/experience";
const devices = { all: "All devices", ...engagementDeviceLabels };
const surfaceLabels: Record<JourneySurface, string> = {
  ...marketplaceSignalSurfaceLabels,
  local_search: "Local search pages",
  landlords: "For landlords",
  tenant_guide: "Tenant guide",
  sign_in: "Sign in",
  sign_up: "Sign up",
};
const vitals = {
  lcp: { title: "Page loading", short: "LCP", icon: Timer },
  inp: { title: "Interaction speed", short: "INP", icon: MousePointer2 },
  cls: { title: "Layout stability", short: "CLS", icon: PanelsTopLeft },
};
const ratingLabels = {
  good: "Good",
  needs_improvement: "Needs improvement",
  poor: "Poor",
};
const errorLabels = {
  script_error: "Uncaught script errors",
  promise_rejection: "Unhandled promise rejections",
};
const streamLabels = {
  baseline: "Public activity",
  journey: "Journeys",
  demand: "Search demand",
  experience: "Site experience",
};

type ExperienceRows = MarketplaceExperience["rows"];

function Panel({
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

function VitalCard({
  metric,
  rows,
}: {
  metric: ExperienceVital;
  rows: ExperienceRows;
}) {
  const { title, short, icon: Icon } = vitals[metric];
  const { counts, samples, p75 } = summarizeVital(rows, metric);
  return (
    <article
      className={styles.vitalCard}
      aria-labelledby={`experience-${metric}`}
    >
      <h3 id={`experience-${metric}`}>
        <Icon size={17} aria-hidden="true" /> {title} <span>{short}</span>
      </h3>
      {p75 ? (
        <>
          <strong className={styles.rating}>{ratingLabels[p75]}</strong>
          <p>
            {formatCount(samples)} {samples === 1 ? "sample" : "samples"} · 75th
            percentile rating
          </p>
          <div className={styles.ratingBar} aria-hidden="true">
            {experienceRatings.map((key) => (
              <span
                key={key}
                data-rating={key}
                style={{ width: `${(counts[key] / samples) * 100}%` }}
              />
            ))}
          </div>
          <dl className={styles.ratingList}>
            {experienceRatings.map((key) => (
              <div key={key}>
                <dt>{ratingLabels[key]}</dt>
                <dd>{formatCount(counts[key])}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p>No samples recorded.</p>
      )}
    </article>
  );
}

function ErrorCounts({ rows }: { rows: ExperienceRows }) {
  return (
    <dl className={styles.errorCounts}>
      {experienceErrors.map((key) => (
        <div key={key}>
          <dt>{errorLabels[key]}</dt>
          <dd>
            {formatCount(
              rows.reduce(
                (sum, row) => (row.metric === key ? sum + row.count : sum),
                0,
              ),
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function SurfaceDetails({ rows }: { rows: ExperienceRows }) {
  return (
    <Panel
      id="experience-surfaces"
      title="Performance by page group"
      description="Open a page group for ratings, sample counts, and browser error observations for the selected device."
    >
      <div className={styles.surfaceDetails}>
        {journeySurfaces.map((surface) => {
          const items = rows.filter((row) => row.surface === surface);
          const observations = items.reduce((sum, row) => sum + row.count, 0);
          return (
            observations > 0 && (
              <details className={common.notes} key={surface}>
                <summary>
                  <strong>{surfaceLabels[surface]}</strong>
                  <span>
                    {formatCount(observations)}{" "}
                    {observations === 1 ? "observation" : "observations"}
                  </span>
                  <ChevronDown size={16} aria-hidden="true" />
                </summary>
                <table className={`${common.table} ${styles.detailTable}`}>
                  <thead>
                    <tr>
                      <th scope="col">Vital</th>
                      <th scope="col">Samples</th>
                      <th scope="col">75th percentile rating</th>
                    </tr>
                  </thead>
                  <tbody>
                    {experienceVitals.map((metric) => {
                      const { samples, p75 } = summarizeVital(items, metric);
                      return (
                        <tr key={metric}>
                          <th scope="row">{vitals[metric].short}</th>
                          <td>{formatCount(samples)}</td>
                          <td>{p75 ? ratingLabels[p75] : "No samples"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <ErrorCounts rows={items} />
              </details>
            )
          );
        })}
      </div>
    </Panel>
  );
}

function Coverage({ report }: { report: MarketplaceExperience }) {
  return (
    <Panel
      id="experience-daily"
      title="Accepted measurements by day"
      description="Stored observations across all devices in East Africa Time. Each source has its own scope. These totals show recorded volume."
    >
      <div className={styles.coverageGrid}>
        {experienceStreams.map((key) => {
          const peak = Math.max(1, ...report.daily.map((day) => day[key]));
          const first = report.daily.find((day) => day[key] > 0);
          const last = report.daily.findLast((day) => day[key] > 0);
          return (
            <article
              key={key}
              className={styles.stream}
              aria-labelledby={`experience-stream-${key}`}
            >
              <h3 id={`experience-stream-${key}`}>{streamLabels[key]}</h3>
              <strong>{formatCount(report.coverage[key])}</strong>
              <p>
                {first && last
                  ? fullDateRange(first.day, last.day)
                  : "No observations in period"}
              </p>
              <div
                className={styles.spark}
                style={{ "--days": report.daily.length } as CSSProperties}
                aria-hidden="true"
              >
                {report.daily.map((day) => (
                  <div
                    key={day.day}
                    title={`${axisDate(day.day)} · ${formatCount(day[key])}`}
                  >
                    <i style={{ height: `${(day[key] / peak) * 100}%` }} />
                  </div>
                ))}
              </div>
            </article>
          );
        })}
      </div>
      <details className={common.notes}>
        <summary>
          View daily counts <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <table className={`${common.table} ${styles.coverageTable}`}>
          <thead>
            <tr>
              <th scope="col">Date (EAT)</th>
              <th scope="col">Public activity</th>
              <th scope="col">Journeys</th>
              <th scope="col">Search demand</th>
              <th scope="col">Experience</th>
            </tr>
          </thead>
          <tbody>
            {report.daily.map((row) => (
              <tr key={row.day}>
                <th scope="row">
                  <time dateTime={row.day}>{axisDate(row.day)}</time>
                </th>
                {experienceStreams.map((key) => (
                  <td key={key}>{formatCount(row[key])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </Panel>
  );
}

export default async function ExperiencePage({
  searchParams,
}: {
  searchParams: Promise<{
    days?: string | string[];
    device?: string | string[];
  }>;
}) {
  const query = await searchParams;
  const period = parseMarketplaceSignalsPeriod(query.days);
  const device = parseExperienceDevice(query.device);
  const href = (days: number) => `${basePath}?days=${days}&device=${device}`;
  const report = await getAdminMarketplaceExperience(period, device);
  return (
    <section className={common.page} aria-labelledby="experience-title">
      <nav className={styles.reportNav} aria-label="Analytics reports">
        <a className={common.link} href="/admin/analytics">
          Platform analytics
        </a>
        <a className={common.link} href="/admin/analytics/collection">
          Data collection
        </a>
        <a className={common.link} href="/admin/analytics/demand">
          Search demand
        </a>
      </nav>
      <header className={common.heading}>
        <h1 id="experience-title">Site experience</h1>
        <p>
          Track how public pages load, respond, and hold their layout across
          devices.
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
            href={`${basePath}/export?days=${period}&device=${device}`}
            download
          >
            <ArrowDownToLine size={17} aria-hidden="true" /> Download experience
            CSV
          </a>
        )}
      </div>
      <form className={styles.filters} action={basePath} method="get">
        <input type="hidden" name="days" value={period} />
        <label>
          Device
          <select name="device" defaultValue={device}>
            {Object.entries(devices).map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit">Apply</button>
      </form>
      {report ? (
        <>
          <p className={common.empty}>
            {fullDateRange(report.from, report.to)} · {devices[device]} · East
            Africa Time
          </p>
          {report.rows.length > 0 ? (
            <>
              <Panel
                id="experience-vitals"
                title="Web Vitals"
                description="Recorded performance ratings for the selected device. More samples make the distribution more representative."
              >
                <div className={styles.vitalGrid}>
                  {experienceVitals.map((metric) => (
                    <VitalCard
                      key={metric}
                      metric={metric}
                      rows={report.rows}
                    />
                  ))}
                </div>
              </Panel>
              <Panel
                id="experience-errors"
                title="Browser errors"
                description="Collected counts for the selected device. A browser reports each error type at most once per public page group per document."
              >
                <ErrorCounts rows={report.rows} />
              </Panel>
              <SurfaceDetails rows={report.rows} />
            </>
          ) : (
            <section className={common.panel} role="status">
              <h2>No experience observations in this selection</h2>
              <p>Try a different device or a longer period.</p>
            </section>
          )}
          <Coverage report={report} />
        </>
      ) : (
        <section className={common.panel} role="status">
          <h2>Site experience report unavailable</h2>
          <p>Reload to try again with these filters.</p>
          <a className={common.link} href={href(period)}>
            Reload report
          </a>
        </section>
      )}
      <details className={`${common.panel} ${common.notes}`}>
        <summary>
          How to read this report <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <ul className={common.help}>
          <li>
            The 75th percentile shows the rating at the point where at least
            three quarters of samples are as good or better. The report stores
            ratings in three bands.
          </li>
          <li>
            Vitals come from eligible public web pages with journey analytics
            enabled. Browser support and interactions affect which vitals are
            recorded.
          </li>
          <li>
            Browser error totals count the two measured signals. Each source has
            different eligibility rules and coverage.
          </li>
          <li>
            The coverage section includes stored observations across all
            devices. The device filter applies to Web Vitals and browser errors.
          </li>
        </ul>
      </details>
    </section>
  );
}
