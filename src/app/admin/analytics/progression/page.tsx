import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import {
  ArrowDownToLine,
  BriefcaseBusiness,
  ChevronDown,
  House,
} from "lucide-react";
import {
  getAdminMarketplaceProgression,
  rentalStateKeys,
  serviceMilestoneKeys,
  serviceStateKeys,
  type MarketplaceProgression,
} from "@/lib/services/admin-marketplace-progression";
import {
  marketplaceSignalsPeriods,
  parseMarketplaceSignalsPeriod,
} from "@/lib/services/admin-marketplace-signals";
import { axisDate, formatCount, fullDateRange } from "../analytics-view";
import common from "../collection/collection.module.css";
import styles from "./progression.module.css";

export const metadata: Metadata = {
  title: "Marketplace progression | MitaSafi Admin",
};
export const dynamic = "force-dynamic";

const basePath = "/admin/analytics/progression";
const milestones = {
  opened: "Opened by provider",
  responded: "Provider response recorded",
  quoted: "Quote recorded",
  quote_accepted: "Quote accepted",
  started: "Work started",
  completed: "Work completed",
  settled: "M-Pesa payment settled",
};
const bookingStates = {
  current_open: "Open",
  current_completed: "Completed",
  current_cancelled: "Cancelled, abandoned or declined",
  current_attention: "Needs attention",
};
const applicationStates = {
  new: "New",
  reviewing: "Reviewing",
  shortlisted: "Shortlisted",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};
const percent = new Intl.NumberFormat("en-KE", {
  style: "percent",
  maximumFractionDigits: 1,
});

function duration(seconds: number | null) {
  if (seconds === null) return "—";
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} m ${seconds % 60} s`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ${minutes % 60} m`;
  return `${formatCount(Math.floor(hours / 24))} d ${hours % 24} h`;
}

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

function CohortCard({
  id,
  title,
  icon: Icon,
  count,
  countLabel,
  result,
  resultLabel,
  timingLabel,
  samples,
  p50,
  p90,
}: {
  id: string;
  title: string;
  icon: typeof House;
  count: number;
  countLabel: string;
  result: number;
  resultLabel: string;
  timingLabel: string;
  samples: number;
  p50: number | null;
  p90: number | null;
}) {
  const share = count > 0 ? result / count : 0;
  return (
    <section
      className={`${common.panel} ${styles.cohort}`}
      aria-labelledby={id}
    >
      <header className={styles.cohortHeading}>
        <Icon size={20} aria-hidden="true" />
        <h2 id={id}>{title}</h2>
      </header>
      <div className={styles.cohortTotal}>
        <strong>{formatCount(count)}</strong>
        <span>{countLabel}</span>
      </div>
      <div className={styles.cohortResult}>
        <div>
          <span>{resultLabel}</span>
          <strong>
            {formatCount(result)}
            {count > 0 && (
              <span className={styles.share}>{percent.format(share)}</span>
            )}
          </strong>
        </div>
        <div
          className={styles.track}
          style={{ "--result-share": `${share * 100}%` } as CSSProperties}
          aria-hidden="true"
        />
      </div>
      <section className={styles.timing} aria-label={timingLabel}>
        <h3>{timingLabel}</h3>
        {samples > 0 ? (
          <>
            <dl>
              <div>
                <dt>Median</dt>
                <dd>{duration(p50)}</dd>
              </div>
              <div>
                <dt>90th percentile</dt>
                <dd>{duration(p90)}</dd>
              </div>
            </dl>
            <p>
              {formatCount(samples)}{" "}
              {samples === 1 ? "record with" : "records with"} timing
            </p>
          </>
        ) : (
          <p>No timing recorded for this cohort.</p>
        )}
      </section>
    </section>
  );
}

function Counts({
  items,
  total,
}: {
  items: { label: string; count: number }[];
  total: number;
}) {
  if (total === 0) return <p>No records in this cohort.</p>;
  return (
    <dl className={common.breakdown}>
      {items.map(({ label, count }) => (
        <div
          key={label}
          style={
            { "--event-share": `${(count / total) * 100}%` } as CSSProperties
          }
        >
          <dt>{label}</dt>
          <dd>
            {formatCount(count)}{" "}
            <span className={styles.share}>
              {percent.format(count / total)}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function DailyCohorts({ report }: { report: MarketplaceProgression }) {
  const series = [
    {
      start: "requested",
      end: "completed",
      title: "Service requests",
      initial: "Requested",
      outcome: "Completed",
    },
    {
      start: "applied",
      end: "approved",
      title: "Rental applications",
      initial: "Applied",
      outcome: "Approved",
    },
  ] as const;
  const axis = (
    <p className={styles.axis}>
      <span>{axisDate(report.from)}</span>
      <span>{axisDate(report.to)}</span>
    </p>
  );
  return (
    <Panel
      id="progression-daily"
      title="Daily cohorts"
      description="Records grouped by their start date in East Africa Time. Outcomes reflect the latest available records."
    >
      <div className={styles.trends} aria-hidden="true">
        {series.map(({ start, end, title, initial, outcome }) => {
          const max = Math.max(1, ...report.daily.map((row) => row[start]));
          return (
            <div key={start} className={styles.trend}>
              <h3>{title}</h3>
              <p className={styles.legend}>
                <span>{initial}</span>
                <span>{outcome}</span>
              </p>
              <div
                className={styles.graph}
                style={{ "--day-count": report.daily.length } as CSSProperties}
              >
                {report.daily.map((row) => (
                  <div
                    key={row.day}
                    title={`${axisDate(row.day)} · ${formatCount(row[start])} ${initial.toLowerCase()} · ${formatCount(row[end])} ${outcome.toLowerCase()}`}
                  >
                    <i style={{ height: `${(row[start] / max) * 100}%` }} />
                    <b style={{ height: `${(row[end] / max) * 100}%` }} />
                  </div>
                ))}
              </div>
              {axis}
            </div>
          );
        })}
      </div>
      <details className={common.notes}>
        <summary>
          View daily counts <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <table className={`${common.table} ${styles.dailyTable}`}>
          <colgroup>
            <col />
          </colgroup>
          <colgroup>
            <col />
            <col />
          </colgroup>
          <colgroup>
            <col />
            <col />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" rowSpan={2}>
                Date (EAT)
              </th>
              <th scope="colgroup" colSpan={2}>
                Bookings
              </th>
              <th scope="colgroup" colSpan={2}>
                Applications
              </th>
            </tr>
            <tr>
              <th scope="col">Submitted</th>
              <th scope="col">Completed</th>
              <th scope="col">Submitted</th>
              <th scope="col">Approved</th>
            </tr>
          </thead>
          <tbody>
            {report.daily.map(
              ({ day, requested, completed, applied, approved }) => (
                <tr key={day}>
                  <th scope="row">
                    <time dateTime={day}>{axisDate(day)}</time>
                  </th>
                  <td>{formatCount(requested)}</td>
                  <td>{formatCount(completed)}</td>
                  <td>{formatCount(applied)}</td>
                  <td>{formatCount(approved)}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </details>
    </Panel>
  );
}

function ProgressionDashboard({ report }: { report: MarketplaceProgression }) {
  const { services, rentals } = report;
  return (
    <>
      <div className={common.twoUp}>
        <CohortCard
          id="progression-services"
          title="Service bookings"
          icon={BriefcaseBusiness}
          count={services.requested}
          countLabel="Requests submitted"
          result={services.completed}
          resultLabel="Work completed"
          timingLabel="Time to first provider response"
          samples={services.response_samples}
          p50={services.response_p50_seconds}
          p90={services.response_p90_seconds}
        />
        <CohortCard
          id="progression-rentals"
          title="Rental applications"
          icon={House}
          count={rentals.applied}
          countLabel="Applications submitted"
          result={rentals.approved}
          resultLabel="Currently approved"
          timingLabel="Time to decision"
          samples={rentals.decision_samples}
          p50={rentals.decision_p50_seconds}
          p90={rentals.decision_p90_seconds}
        />
      </div>
      <DailyCohorts report={report} />
      <Panel
        id="progression-evidence"
        title="Service evidence"
        description="Share of submitted requests with each recorded milestone. A request can reach several milestones and may skip quotes or other steps."
      >
        <Counts
          total={services.requested}
          items={serviceMilestoneKeys.map((key) => ({
            label: milestones[key],
            count: services[key],
          }))}
        />
      </Panel>
      <div className={common.twoUp}>
        <Panel
          id="progression-booking-state"
          title="Current booking status"
          description="Latest status grouped by disposition. Each request appears once."
        >
          <Counts
            total={services.requested}
            items={serviceStateKeys.map((key) => ({
              label: bookingStates[key],
              count: services[key],
            }))}
          />
        </Panel>
        <Panel
          id="progression-rental-state"
          title="Current application status"
          description="Latest recorded status for each application."
        >
          <Counts
            total={rentals.applied}
            items={rentalStateKeys.map((key) => ({
              label: applicationStates[key],
              count: rentals[key],
            }))}
          />
        </Panel>
      </div>
    </>
  );
}

export default async function ProgressionPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string | string[] }>;
}) {
  const query = await searchParams;
  const period = parseMarketplaceSignalsPeriod(query.days);
  const report = await getAdminMarketplaceProgression(period);
  return (
    <section className={common.page} aria-labelledby="progression-title">
      <nav className={styles.reportNav} aria-label="Analytics reports">
        <a className={common.link} href="/admin/analytics">
          Platform analytics
        </a>
        <a className={common.link} href="/admin/analytics/collection">
          Data collection
        </a>
        <a className={common.link} href="/admin/analytics/journeys">
          Site journeys
        </a>
      </nav>
      <header className={common.heading}>
        <h1 id="progression-title">Marketplace progression</h1>
        <p>
          See how service bookings and rental applications progress after
          submission.
        </p>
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
            <ArrowDownToLine size={17} aria-hidden="true" /> Download
            progression CSV
          </a>
        )}
      </div>
      {report && (
        <p className={common.empty}>
          {fullDateRange(report.from, report.to)} · EAT. Recently submitted
          records may need more time to reach an outcome.
        </p>
      )}
      {report &&
      (report.services.requested > 0 || report.rentals.applied > 0) ? (
        <ProgressionDashboard report={report} />
      ) : (
        <section className={common.panel} role="status">
          <h2>
            {report
              ? "No records started in this period"
              : "Progression report unavailable"}
          </h2>
          <p>
            {report
              ? "Select a longer period to see more booking and application records."
              : "Reload to try again for the same dates."}
          </p>
          {!report && (
            <a className={common.link} href={`${basePath}?days=${period}`}>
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
            A cohort is a set of records submitted during the selected dates.
            Completed bookings and approved applications count against their
            original submission dates.
          </li>
          <li>
            A saved quote counts as a quote record. Provider response counts
            require evidence that a reply was sent or seen. Response times use
            the first recorded provider reply time when available.
          </li>
          <li>
            Decision times use recorded decisions on applications that are
            currently approved or rejected.
          </li>
          <li>
            At least half of the timed responses or decisions occurred by the
            median. At least 90% occurred by the 90th percentile.
          </li>
          <li>
            The M-Pesa milestone counts recorded settlements, including payments
            refunded later.
          </li>
          <li>
            Application approvals describe the application record. Lease
            activity is recorded separately.
          </li>
        </ul>
      </details>
    </section>
  );
}
