import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import {
  ArrowDownToLine,
  ChevronDown,
  LogIn,
  Megaphone,
  Repeat2,
  Waypoints,
} from "lucide-react";
import {
  growthBuckets,
  growthCampaignTags,
  type GrowthBucket,
  type GrowthKind,
} from "@/lib/analytics/growth";
import {
  getAdminMarketplaceGrowth,
  type MarketplaceGrowth,
} from "@/lib/services/admin-marketplace-growth";
import {
  marketplaceSignalsPeriods,
  parseMarketplaceSignalsPeriod,
} from "@/lib/services/admin-marketplace-signals";
import { axisDate, formatCount, fullDateRange } from "../analytics-view";
import common from "../collection/collection.module.css";
import styles from "./growth.module.css";

export const metadata: Metadata = {
  title: "Acquisition and onboarding | MitaSafi Admin",
};
export const dynamic = "force-dynamic";

const basePath = "/admin/analytics/growth";
const campaignLabels = {
  ...growthCampaignTags,
  other_tagged: "Other tagged campaigns",
} satisfies Record<GrowthBucket<"campaign">, string>;
const onboardingLabels = {
  signup_view: "Form shown",
  signup_submit: "Submitted",
  signup_code_sent: "Verification code sent",
  signup_google_handoff: "Continued with Google",
  signup_account_ready: "Account ready",
  signup_validation_failed: "Validation failed",
  signup_unavailable: "Unavailable",
  signin_view: "Form shown",
  signin_submit: "Submitted",
  signin_code_sent: "Verification code sent",
  signin_google_handoff: "Continued with Google",
  signin_success: "Signed in",
  signin_validation_failed: "Validation failed",
  signin_unavailable: "Unavailable",
  provider_type_view: "Step shown",
  provider_type_submit: "Submitted",
  provider_type_saved: "Provider type saved",
  provider_type_validation_failed: "Validation failed",
  provider_type_unavailable: "Unavailable",
} satisfies Record<GrowthBucket<"onboarding">, string>;
const onboardingGroups = [
  { title: "Sign up", prefix: "signup_" },
  { title: "Sign in", prefix: "signin_" },
  { title: "Provider type", prefix: "provider_type_" },
] as const;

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

function CountList({
  items,
  bars = false,
}: {
  items: [string, number][];
  bars?: boolean;
}) {
  const maximum = Math.max(1, ...items.map(([, count]) => count));
  return (
    <dl className={bars ? common.breakdown : styles.countList}>
      {items.map(([label, count]) => (
        <div
          key={label}
          style={
            bars
              ? ({
                  "--event-share": `${(count / maximum) * 100}%`,
                } as CSSProperties)
              : undefined
          }
        >
          <dt>{label}</dt>
          <dd>{formatCount(count)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Trend({ report }: { report: MarketplaceGrowth }) {
  const streams = [
    { key: "entries", label: "Browser entries" },
    { key: "campaigns", label: "Campaign entries" },
    { key: "onboarding", label: "Onboarding events" },
  ] as const;
  return (
    <Panel
      id="growth-daily"
      title="Daily growth activity"
      description="Daily observations in East Africa Time. Each chart uses its own scale."
    >
      <div className={styles.sparkGrid} aria-hidden="true">
        {streams.map(({ key, label }) => {
          const max = Math.max(1, ...report.daily.map((row) => row[key]));
          return (
            <div className={styles.sparkCard} key={key}>
              <h3>{label}</h3>
              <div
                className={styles.spark}
                style={{ "--days": report.daily.length } as CSSProperties}
              >
                {report.daily.map((row) => (
                  <div
                    key={row.day}
                    title={`${axisDate(row.day)} · ${formatCount(row[key])}`}
                  >
                    <i style={{ height: `${(row[key] / max) * 100}%` }} />
                  </div>
                ))}
              </div>
              <p className={styles.axis}>
                <span>{axisDate(report.from)}</span>
                <span>{axisDate(report.to)}</span>
              </p>
            </div>
          );
        })}
      </div>
      <details className={common.notes}>
        <summary>
          View daily counts <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <table className={`${common.table} ${styles.dailyTable}`}>
          <thead>
            <tr>
              <th scope="col">Date (EAT)</th>
              {streams.map(({ label }) => (
                <th scope="col" key={label}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.daily.map((row) => (
              <tr key={row.day}>
                <th scope="row">
                  <time dateTime={row.day}>{axisDate(row.day)}</time>
                </th>
                {streams.map(({ key }) => (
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

function GrowthDashboard({ report }: { report: MarketplaceGrowth }) {
  const lookup = new Map(
    report.rows.map((row) => [`${row.kind}:${row.bucket}`, row.count]),
  );
  const get = <Kind extends GrowthKind>(
    kind: Kind,
    bucket: GrowthBucket<Kind>,
  ) => lookup.get(`${kind}:${bucket}`) ?? 0;
  const metrics = [
    { label: "Measured entries", value: report.totals.entries, icon: LogIn },
    {
      label: "Returning browser entries",
      value: get("entry", "returning_browser"),
      icon: Repeat2,
    },
    {
      label: "Campaign entries",
      value: report.totals.campaigns,
      icon: Megaphone,
    },
    {
      label: "Onboarding events",
      value: report.totals.onboarding,
      icon: Waypoints,
    },
  ];
  return (
    <>
      <dl className={common.metrics} aria-label="Growth activity totals">
        {metrics.map(({ label, value, icon: Icon }) => (
          <div key={label}>
            <dt>
              <Icon size={17} aria-hidden="true" />
              {label}
            </dt>
            <dd>
              <strong>{formatCount(value)}</strong>
            </dd>
          </div>
        ))}
      </dl>
      <div className={common.twoUp}>
        <Panel
          id="growth-entries"
          title="Browser entries"
          description="Qualifying arrivals grouped by prior activity in this browser."
        >
          <CountList
            items={[
              ["First observed", get("entry", "first_observed")],
              ["Returning browser", get("entry", "returning_browser")],
            ]}
            bars
          />
        </Panel>
        <Panel
          id="growth-campaigns"
          title="Campaign entries"
          description="Entries with a recognized campaign tag or grouped under Other tagged campaigns."
        >
          <CountList
            items={growthBuckets.campaign.map((bucket) => [
              campaignLabels[bucket],
              get("campaign", bucket),
            ])}
            bars
          />
        </Panel>
      </div>
      <Panel
        id="growth-onboarding"
        title="Onboarding steps"
        description="Independent events for the three flows. People can retry a step or skip it."
      >
        <div className={styles.onboardingGrid}>
          {onboardingGroups.map(({ title, prefix }) => (
            <section
              key={prefix}
              className={styles.onboardingCard}
              aria-labelledby={`growth-${prefix}title`}
            >
              <h3 id={`growth-${prefix}title`}>{title}</h3>
              <CountList
                items={growthBuckets.onboarding
                  .filter(
                    (bucket) =>
                      bucket.startsWith(prefix) &&
                      !bucket.endsWith("_failed") &&
                      !bucket.endsWith("_unavailable"),
                  )
                  .map((bucket) => [
                    onboardingLabels[bucket],
                    get("onboarding", bucket),
                  ])}
              />
              <div className={styles.failures}>
                <h4>Failed attempts</h4>
                <CountList
                  items={[
                    [
                      "Validation failed",
                      get("onboarding", `${prefix}validation_failed`),
                    ],
                    ["Unavailable", get("onboarding", `${prefix}unavailable`)],
                  ]}
                />
              </div>
            </section>
          ))}
        </div>
      </Panel>
      <Trend report={report} />
    </>
  );
}

export default async function GrowthPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string | string[] }>;
}) {
  const query = await searchParams;
  const period = parseMarketplaceSignalsPeriod(query.days);
  const report = await getAdminMarketplaceGrowth(period);
  return (
    <section className={common.page} aria-labelledby="growth-title">
      <nav className={styles.reportNav} aria-label="Analytics reports">
        <a className={common.link} href="/admin/analytics">
          Platform analytics
        </a>
        <a className={common.link} href="/admin/analytics/journeys">
          Site journeys
        </a>
        <a className={common.link} href="/admin/analytics/experience">
          Site experience
        </a>
      </nav>
      <header className={common.heading}>
        <h1 id="growth-title">Acquisition and onboarding</h1>
        <p>
          See how measured browsers arrive and what happens at sign-up, sign-in,
          and provider setup.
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
            <ArrowDownToLine size={17} aria-hidden="true" /> Download growth CSV
          </a>
        )}
      </div>
      {report && (
        <p className={common.empty}>
          {fullDateRange(report.from, report.to)} · East Africa Time
        </p>
      )}
      {report?.rows.length ? (
        <GrowthDashboard report={report} />
      ) : (
        <section className={common.panel} role="status">
          <h2>
            {report
              ? "No growth observations in this period"
              : "Acquisition and onboarding report unavailable"}
          </h2>
          <p>
            {report
              ? "Try a longer period. Measurements start when visitors allow acquisition and onboarding analytics."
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
            Entries require the acquisition and onboarding analytics preference.
            A returning browser has a marker from an earlier qualifying arrival
            in the last 30 days. One browser can create several entries,
            separated by at least 30 minutes.
          </li>
          <li>
            Browser entries measure arrivals. Clearing the browser’s preference
            data resets the marker, and people who share a browser share that
            marker.
          </li>
          <li>
            Other tagged campaigns groups unrecognized campaign tags. Campaign
            entries are counted separately and do not use the browser entry
            cooldown.
          </li>
          <li>
            A verification code sent or a Google handoff is an intermediate
            step. Account ready and signed in count observed completion of their
            measured flows.
          </li>
          <li>
            Onboarding events are separate totals. The report cannot identify an
            individual journey, an abandonment rate, campaign conversion, or
            user retention.
          </li>
        </ul>
      </details>
    </section>
  );
}
