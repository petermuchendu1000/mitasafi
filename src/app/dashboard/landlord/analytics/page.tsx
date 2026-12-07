import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  Eye,
  FileText,
  MessageSquare,
  Wallet,
} from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { rentalTouchMetrics } from "@/lib/analytics/rental-touch";
import {
  applicationStates,
  getLandlordAnalytics,
  landlordAnalyticsPeriods,
  listingPageSize,
  maxListingPage,
  parseLandlordAnalyticsFilters,
  type LandlordAnalytics,
} from "./actions";
import styles from "./analytics.module.css";

export const metadata: Metadata = {
  title: "Analytics | MitaSafi Landlord",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

const base = "/dashboard/landlord";
const path = `${base}/analytics`;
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
  listing_view: "Listing views",
  save_intent: "Save actions",
  share_intent: "Share actions",
  inquiry_form_open: "Inquiry forms opened",
  application_form_open: "Application forms opened",
};
const statusLabels = {
  active: "Active",
  draft: "Draft",
  paused: "Paused",
  rented: "Rented",
  expired: "Expired",
  archived: "Archived",
  other: "Other status",
};
const appLabels = {
  new: "New",
  reviewing: "Reviewing",
  shortlisted: "Shortlisted",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

function asDate(date: string) {
  return new Date(`${date}T00:00:00Z`);
}

function responseTime(seconds: number) {
  const rounded = Math.floor(seconds / 60);
  if (rounded === 0) return "Under 1 min";
  if (rounded < 60) return `${number.format(rounded)} min`;
  const hours = Math.floor(rounded / 60);
  if (hours < 24)
    return `${number.format(hours)} hr${rounded % 60 ? ` ${rounded % 60} min` : ""}`;
  return `${number.format(Math.floor(hours / 24))} d${hours % 24 ? ` ${hours % 24} hr` : ""}`;
}

function Panel({
  id,
  title,
  description,
  link,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  link?: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <section className={styles.panel} aria-labelledby={id}>
      <div className={styles.panelHeading}>
        <h2 id={id}>{title}</h2>
        {link && (
          <a className={styles.link} href={link.href}>
            {link.label} <ArrowUpRight size={15} aria-hidden="true" />
          </a>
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

function ReachRows({ reach }: { reach: LandlordAnalytics["reach"] }) {
  return (
    <Rows
      items={rentalTouchMetrics.map((key) => [
        reachLabels[key],
        number.format(reach[key]),
      ])}
    />
  );
}

function DailyActivity({ report }: { report: LandlordAnalytics }) {
  const metrics = [
    { key: "inquiries", title: "Inquiries received", format: number.format },
    {
      key: "applications",
      title: "Applications submitted",
      format: number.format,
    },
    { key: "rent_received_kes", title: "Recorded rent", format: money.format },
  ] as const;
  return (
    <Panel
      id="landlord-analytics-daily"
      title="Daily activity"
      description="Inquiries and applications use submission dates. Rent uses the payment date recorded on the ledger."
    >
      <div className={styles.sparkGrid} aria-hidden="true">
        {metrics.map(({ key, title, format }) => {
          const maximum = Math.max(1, ...report.daily.map((row) => row[key]));
          return (
            <div key={key} className={styles.sparkCard}>
              <h3>{title}</h3>
              <div
                className={styles.spark}
                style={{ "--days": report.daily.length } as CSSProperties}
              >
                {report.daily.map((row) => (
                  <div
                    key={row.day}
                    title={`${dayFormat.format(asDate(row.day))} · ${format(row[key])}`}
                  >
                    <i style={{ height: `${(row[key] / maximum) * 100}%` }} />
                  </div>
                ))}
              </div>
              <p className={styles.axis}>
                <span>{dayFormat.format(asDate(report.from))}</span>
                <span>{dayFormat.format(asDate(report.to))}</span>
              </p>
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
              <th scope="col">Views</th>
              <th scope="col">Inquiries</th>
              <th scope="col">Applications</th>
              <th scope="col">Rent (KES)</th>
            </tr>
          </thead>
          <tbody>
            {report.daily.map((row) => (
              <tr key={row.day}>
                <th scope="row">
                  <time dateTime={row.day}>
                    {dayFormat.format(asDate(row.day))}
                  </time>
                </th>
                <td>{number.format(row.reach.listing_view)}</td>
                <td>{number.format(row.inquiries)}</td>
                <td>{number.format(row.applications)}</td>
                <td>{number.format(row.rent_received_kes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </Panel>
  );
}

function ListingPerformance({ report }: { report: LandlordAnalytics }) {
  const { listings, listing_total, page, period } = report;
  const pageCount = Math.min(
    maxListingPage,
    Math.max(1, Math.ceil(listing_total / listingPageSize)),
  );
  const listingHref = (next: number) =>
    `${path}?days=${period}&page=${next}#listing-performance`;
  return (
    <Panel
      id="listing-performance"
      title="Listing performance"
      description="Ranked by inquiries, applications, then listing views in the selected period. Listing status is current."
      link={{ href: `${base}/listings`, label: "Manage listings" }}
    >
      {listings.length ? (
        <div className={styles.list}>
          {listings.map((listing) => (
            <details key={listing.id} className={styles.details}>
              <summary>
                <span className={styles.listingName}>
                  <strong>{listing.title}</strong>
                  <small>{statusLabels[listing.status]}</small>
                </span>
                <span className={styles.listingCount}>
                  {number.format(listing.inquiries)}{" "}
                  {listing.inquiries === 1 ? "inquiry" : "inquiries"}
                </span>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <div className={styles.listingDetails}>
                <ReachRows reach={listing.reach} />
                <Rows
                  items={[
                    ["Inquiries received", number.format(listing.inquiries)],
                    [
                      "Applications submitted",
                      number.format(listing.applications),
                    ],
                    [
                      "Applications currently approved",
                      number.format(listing.approved),
                    ],
                  ]}
                />
              </div>
              <a
                className={styles.link}
                href={`${base}/listings/${listing.id}`}
              >
                View listing <ArrowUpRight size={15} aria-hidden="true" />
              </a>
            </details>
          ))}
        </div>
      ) : listing_total ? (
        <p className={styles.note}>
          No listings on this page.{" "}
          <a href={listingHref(pageCount)} className={styles.link}>
            View last listing page
          </a>
        </p>
      ) : (
        <p className={styles.note}>No listings in this portfolio yet.</p>
      )}
      {listing_total > 0 && page <= pageCount && (
        <nav className={styles.pagination} aria-label="Listing pages">
          {page > 1 && (
            <a className={styles.link} href={listingHref(page - 1)}>
              Previous
            </a>
          )}
          <span>
            Page {number.format(page)} of {number.format(pageCount)} ·{" "}
            {number.format(listing_total)}{" "}
            {listing_total === 1 ? "listing" : "listings"}
          </span>
          {page < pageCount && (
            <a className={styles.link} href={listingHref(page + 1)}>
              Next
            </a>
          )}
        </nav>
      )}
    </Panel>
  );
}

function LandlordDashboard({ report }: { report: LandlordAnalytics }) {
  const { portfolio, reach, totals } = report;
  const completion = (value: number) =>
    portfolio.units ? percent.format(value / portfolio.units) : "—";
  const figures = [
    {
      label: "Listing views",
      value: number.format(reach.listing_view),
      icon: Eye,
    },
    {
      label: "Inquiries received",
      value: number.format(totals.inquiries),
      icon: MessageSquare,
    },
    {
      label: "Applications submitted",
      value: number.format(totals.applications),
      icon: FileText,
    },
    {
      label: "Recorded rent",
      value: money.format(totals.rent_received_kes),
      icon: Wallet,
    },
  ];
  return (
    <>
      <p className={styles.note}>
        {dateFormat.format(asDate(report.from))} –{" "}
        {dateFormat.format(asDate(report.to))} · East Africa Time
      </p>
      <dl
        className={styles.metrics}
        aria-label="Portfolio performance overview"
      >
        {figures.map(({ label, value, icon: Icon }) => (
          <div key={label}>
            <dt>
              <Icon size={17} aria-hidden="true" />
              {label}
            </dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className={styles.twoUp}>
        <Panel
          id="listing-reach"
          title="Listing reach"
          description="Recorded actions from visitors who allow public analytics. Counts include repeat visits."
        >
          <ReachRows reach={reach} />
        </Panel>
        <Panel
          id="inquiries-applications"
          title="Inquiries and applications"
          description="Current application status for records submitted in the selected period."
          link={{ href: `${base}/applications`, label: "Review applications" }}
        >
          <Rows
            items={[
              ["Inquiries received", number.format(totals.inquiries)],
              ...applicationStates.map((status): [string, string] => [
                appLabels[status],
                number.format(totals[status]),
              ]),
            ]}
          />
          <Rows
            items={[
              [
                "Median decision time",
                totals.decision_p50_seconds !== null
                  ? responseTime(totals.decision_p50_seconds)
                  : "No timed decisions",
              ],
              [
                "90th percentile decision time",
                totals.decision_p90_seconds !== null
                  ? responseTime(totals.decision_p90_seconds)
                  : "No timed decisions",
              ],
            ]}
          />
          {totals.decision_samples > 0 && (
            <p className={styles.note}>
              {number.format(totals.decision_samples)}{" "}
              {totals.decision_samples === 1
                ? "approved or rejected application has"
                : "approved or rejected applications have"}{" "}
              a recorded decision time.
            </p>
          )}
        </Panel>
      </div>
      <div className={styles.twoUp}>
        <Panel
          id="portfolio-snapshot"
          title="Portfolio snapshot"
          description="Current portfolio, across all units and listings you own."
          link={{ href: `${base}/buildings`, label: "View properties" }}
        >
          <Rows
            items={[
              ["Buildings", number.format(portfolio.buildings)],
              [
                "Active listings",
                `${number.format(portfolio.active_listings)} of ${number.format(portfolio.listings)}`,
              ],
              [
                "Occupied units",
                `${number.format(portfolio.occupied)} of ${number.format(portfolio.units)}${portfolio.units ? ` · ${completion(portfolio.occupied)}` : ""}`,
              ],
              ["Vacant units", number.format(portfolio.vacant)],
              ["Other unit statuses", number.format(portfolio.other)],
              ["Live leases", number.format(portfolio.active_leases)],
              [
                "Leases expiring in 30 days",
                number.format(portfolio.expiring_30_days),
              ],
            ]}
          />
        </Panel>
        <Panel
          id="recorded-rent"
          title="Recorded rent"
          description="Confirmed rent for KES units by payment date in your ledger. Deposits, fees, and reversed payments are outside this total."
          link={{ href: `${base}/reports`, label: "View reports" }}
        >
          <Rows
            items={[
              ["Rent received", money.format(totals.rent_received_kes)],
              ["Confirmed payments", number.format(totals.rent_payments)],
            ]}
          />
        </Panel>
      </div>
      <DailyActivity report={report} />
      <ListingPerformance report={report} />
    </>
  );
}

export default async function LandlordAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string | string[]; page?: string | string[] }>;
}) {
  const query = await searchParams;
  const { period, page } = parseLandlordAnalyticsFilters(
    query.days,
    query.page,
  );
  const report = await getLandlordAnalytics(period, page);
  return (
    <article
      className={`${homeFont.variable} ${styles.page}`}
      aria-labelledby="landlord-analytics-title"
    >
      <header className={styles.heading}>
        <a className={styles.link} href={base}>
          <ArrowLeft size={17} aria-hidden="true" /> Dashboard
        </a>
        <h1 id="landlord-analytics-title">Analytics</h1>
        <p className={styles.note}>
          See which listings attract interest and how your rental portfolio is
          doing.
        </p>
      </header>
      <div className={styles.controls}>
        <nav className={styles.filters} aria-label="Reporting period">
          {landlordAnalyticsPeriods.map((days) => (
            <a
              key={days}
              href={`${path}?days=${days}`}
              aria-current={period === days ? "page" : undefined}
            >
              Last {days} days
            </a>
          ))}
        </nav>
        {report && (
          <a
            className={styles.link}
            href={`${path}/export?days=${period}&page=${page}`}
            download
          >
            <ArrowDownToLine size={16} aria-hidden="true" /> Download analytics
            CSV
          </a>
        )}
      </div>
      {report ? (
        <LandlordDashboard report={report} />
      ) : (
        <section className={styles.panel} role="status">
          <h2>Analytics unavailable</h2>
          <p className={styles.note}>
            Try again to load your portfolio analytics.
          </p>
          <a
            className={styles.link}
            href={`${path}?days=${period}&page=${page}`}
          >
            Reload analytics
          </a>
        </section>
      )}
      <details className={`${styles.panel} ${styles.details}`}>
        <summary>
          How to read this report <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <ul className={styles.help}>
          <li>
            Listing views, save and share actions, and form openings count
            measured public activity. Earlier traffic and visitors who disable
            analytics can be outside the coverage.
          </li>
          <li>
            Submitted inquiries and applications come from your rental records.
            The report counts them separately from public reach, so it cannot
            attribute an inquiry or application to a specific view or action.
          </li>
          <li>
            The occupancy figure divides occupied units by all units in your
            portfolio. Live leases include active leases and those awaiting a
            signature.
          </li>
          <li>
            Access covers listings and properties you own under this account.
            The CSV includes overall totals, daily activity, and the current
            page of listings.
          </li>
        </ul>
      </details>
    </article>
  );
}
