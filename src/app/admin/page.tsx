import type { Metadata } from "next";
import Link from "next/link";
import { formatDistanceStrict } from "date-fns";
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChartNoAxesCombined,
  ChevronRight,
  CircleAlert,
  ClipboardCheck,
  CreditCard,
  FileCheck2,
  Flag,
  FolderTree,
  Inbox,
  Megaphone,
  MessagesSquare,
  ScrollText,
  Search,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { getAdminOverview } from "@/lib/services/admin-overview";
import {
  adminUsersPath,
  maxAdminUserQueryLength,
} from "@/lib/services/admin-user-directory-model";
import { queueHref } from "./verifications/queue-view";
import styles from "./admin-dashboard.module.css";

export const metadata: Metadata = { title: "Dashboard | MitaSafi Admin" };

type Overview = Extract<
  Awaited<ReturnType<typeof getAdminOverview>>,
  { kind: "authorized" }
>;

type QueueMetric = { count: number | null; href: string; isMinimum?: boolean };

const number = new Intl.NumberFormat("en-KE");
const dashboardDate = new Intl.DateTimeFormat("en-KE", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "Africa/Nairobi",
});
const shortCaseDate = new Intl.DateTimeFormat("en-KE", {
  day: "numeric",
  month: "short",
  timeZone: "Africa/Nairobi",
});
const caseDate = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

function DashboardHeader({ now }: { now: Date }) {
  return (
    <header className={styles.hero}>
      <div className={styles.intro}>
        <p className={styles.date}>
          <CalendarDays size={15} aria-hidden="true" />
          <time dateTime={now.toISOString()}>{dashboardDate.format(now)}</time>
        </p>
        <h1>Admin dashboard</h1>
        <p>Review open cases and manage the MitaSafi marketplace.</p>
      </div>
      <form
        className={styles.findUser}
        action={adminUsersPath}
        method="get"
        role="search"
        aria-labelledby="dashboard-user-search-label"
      >
        <label id="dashboard-user-search-label" htmlFor="dashboard-user-search">
          Find a user
        </label>
        <div className={styles.searchControls}>
          <input
            id="dashboard-user-search"
            name="q"
            type="search"
            maxLength={maxAdminUserQueryLength}
            placeholder="Name, email, phone, ID"
          />
          <button type="submit" aria-label="Search users">
            <Search size={18} aria-hidden="true" />
          </button>
        </div>
        <Link
          href={adminUsersPath}
          prefetch={false}
          className={styles.directory}
        >
          Open user directory <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </form>
    </header>
  );
}

function QueueCard({
  metric,
  label,
  detail,
  icon: Icon,
  tone,
}: {
  metric: QueueMetric;
  label: string;
  detail: string;
  icon: LucideIcon;
  tone: "green" | "amber" | "violet" | "blue";
}) {
  return (
    <li>
      <Link href={metric.href} className={styles.metric} prefetch={false}>
        <span className={styles.metricTop}>
          <span className={styles.metricIcon} data-tone={tone}>
            <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
          </span>
          <ArrowUpRight
            className={styles.metricArrow}
            size={17}
            aria-hidden="true"
          />
        </span>
        <span className={styles.metricLabel}>{label}</span>
        {metric.count === null ? (
          <>
            <span className={styles.metricValue} aria-hidden="true">
              —
            </span>
            <span className={styles.metricDetail}>Count unavailable</span>
          </>
        ) : (
          <>
            <strong className={styles.metricValue}>
              {number.format(metric.count)}
              {metric.isMinimum ? "+" : ""}
            </strong>
            <span className={styles.metricDetail}>{detail}</span>
          </>
        )}
      </Link>
    </li>
  );
}

function QueueOverview({ overview }: { overview: Overview }) {
  const { verification, disputes, reviews, privacy } = overview;
  const incomplete = [verification, disputes, reviews, privacy].some(
    (metric) => metric.count === null,
  );

  return (
    <section
      className={styles.queueOverview}
      aria-labelledby="admin-open-queues"
    >
      <header className={styles.sectionHeader}>
        <h2 id="admin-open-queues">Open queues</h2>
        <Link
          className={styles.textLink}
          href="/admin/analytics"
          prefetch={false}
        >
          <ChartNoAxesCombined size={17} aria-hidden="true" /> View analytics
          <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </header>
      <ul className={styles.metrics} role="list">
        <QueueCard
          metric={verification}
          label="Provider verification"
          detail="Awaiting review"
          icon={ClipboardCheck}
          tone="green"
        />
        <QueueCard
          metric={disputes}
          label="Booking disputes"
          detail="Open or investigating"
          icon={MessagesSquare}
          tone="amber"
        />
        <QueueCard
          metric={reviews}
          label="Review reports"
          detail="Awaiting moderation"
          icon={Flag}
          tone="violet"
        />
        <QueueCard
          metric={privacy}
          label="Privacy requests"
          detail="Deletion requests pending"
          icon={ShieldCheck}
          tone="blue"
        />
      </ul>
      {incomplete && (
        <div className={styles.dataNotice}>
          <p>
            <CircleAlert size={16} aria-hidden="true" /> Some queue counts are
            unavailable.
          </p>
          <form action="/admin" method="get">
            <button type="submit" className={styles.textLink}>
              Reload counts
            </button>
          </form>
        </div>
      )}
    </section>
  );
}

function VerificationQueue({
  verification,
  now,
}: {
  verification: Overview["verification"];
  now: Date;
}) {
  const { cases, href } = verification;
  return (
    <section
      className={styles.panel}
      aria-labelledby="admin-verification-preview"
    >
      <header className={styles.panelHeader}>
        <div>
          <h2 id="admin-verification-preview">Next to review</h2>
          <p>Provider verification · oldest first</p>
        </div>
        <Link className={styles.outlineLink} href={href} prefetch={false}>
          Open verification queue <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </header>
      {cases === null ? (
        <div className={styles.queueMessage}>
          <CircleAlert size={22} aria-hidden="true" />
          <p>Couldn’t load submissions</p>
        </div>
      ) : cases.length === 0 ? (
        <div className={styles.queueMessage}>
          <ClipboardCheck size={23} aria-hidden="true" />
          <p>No submissions need review</p>
        </div>
      ) : (
        <>
          <div className={styles.columnHeader} aria-hidden="true">
            <span>Submission</span>
            <span>Received</span>
          </div>
          <ul
            className={styles.caseList}
            role="list"
            aria-label="Pending verification cases"
          >
            {cases.map(
              ({
                providerId,
                providerName,
                businessType,
                pendingCount,
                submittedAt,
                href: caseHref,
              }) => {
                const submitted = new Date(submittedAt);
                return (
                  <li key={providerId}>
                    <Link
                      className={styles.caseLink}
                      href={caseHref}
                      prefetch={false}
                    >
                      <span className={styles.caseIcon}>
                        <FileCheck2
                          size={18}
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                      </span>
                      <span className={styles.caseInfo}>
                        <strong>{providerName}</strong>
                        <span>
                          {businessType === "company"
                            ? "Registered business"
                            : businessType === "individual"
                              ? "Individual"
                              : "Provider"}
                          {pendingCount !== null &&
                            " · " +
                              number.format(pendingCount) +
                              (pendingCount === 1 ? " document" : " documents")}
                        </span>
                      </span>
                      {Number.isNaN(submitted.getTime()) ? (
                        <span className={styles.caseTime}>
                          Date unavailable
                        </span>
                      ) : (
                        <time
                          className={styles.caseTime}
                          dateTime={submittedAt}
                          title={caseDate.format(submitted) + " EAT"}
                        >
                          {submitted > now
                            ? shortCaseDate.format(submitted)
                            : formatDistanceStrict(submitted, now, {
                                addSuffix: true,
                              })}
                        </time>
                      )}
                      <ChevronRight
                        className={styles.caseArrow}
                        size={16}
                        aria-hidden="true"
                      />
                    </Link>
                  </li>
                );
              },
            )}
          </ul>
        </>
      )}
      <footer className={styles.panelFooter}>
        <Link
          className={styles.textLink}
          href={queueHref("rejected")}
          prefetch={false}
        >
          Corrections requested <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </footer>
    </section>
  );
}

function QuickAccess({ payouts }: { payouts: QueueMetric }) {
  const shortcuts = [
    {
      href: "/admin/contact-review",
      title: "Contact review",
      description: "Respond to incoming requests",
      icon: Inbox,
    },
    {
      href: payouts.href,
      title: "Provider payouts",
      description:
        payouts.count === null
          ? "Open payout review"
          : number.format(payouts.count) + " flagged for review",
      icon: Wallet,
    },
    {
      href: "/admin/audit",
      title: "Audit log",
      description: "Trace operational activity",
      icon: ScrollText,
    },
    {
      href: "/admin/social-posts",
      title: "Social posts",
      description: "Review and schedule content",
      icon: Share2,
    },
  ];

  return (
    <nav className={styles.panel} aria-labelledby="admin-quick-access">
      <header className={styles.panelHeader}>
        <h2 id="admin-quick-access">Quick access</h2>
      </header>
      <ul className={styles.shortcutList} role="list">
        {shortcuts.map(({ href, title, description, icon: Icon }) => (
          <li key={href}>
            <Link className={styles.shortcutLink} href={href} prefetch={false}>
              <span className={styles.caseIcon}>
                <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
              </span>
              <span className={styles.caseInfo}>
                <strong>{title}</strong>
                <span>{description}</span>
              </span>
              <ChevronRight
                className={styles.shortcutArrow}
                size={16}
                aria-hidden="true"
              />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const workspaceLinks = [
  {
    title: "Marketplace",
    links: [
      { title: "Provider management", href: "/admin/providers", icon: Store },
      { title: "Service catalog", href: "/admin/services", icon: FolderTree },
    ],
  },
  {
    title: "Finance",
    links: [
      {
        title: "Payment reconciliation",
        href: "/admin/payments",
        icon: CreditCard,
      },
      {
        title: "Deposit refunds",
        href: "/admin/deposit-refund-evidence",
        icon: Wallet,
      },
    ],
  },
  {
    title: "Platform",
    links: [
      { title: "Announcements", href: "/admin/announcements", icon: Megaphone },
      {
        title: "Feature flags",
        href: "/admin/features",
        icon: SlidersHorizontal,
      },
    ],
  },
];

function Workspaces() {
  return (
    <nav className={styles.workspaces} aria-labelledby="admin-workspaces">
      <h2 id="admin-workspaces">Management tools</h2>
      <div className={styles.workspaceGroups}>
        {workspaceLinks.map(({ title, links }) => (
          <section
            className={styles.workspaceGroup}
            key={title}
            aria-label={title}
          >
            <h3>{title}</h3>
            <ul role="list">
              {links.map(({ title: label, href, icon: Icon }) => (
                <li key={href}>
                  <Link
                    className={styles.workspaceLink}
                    href={href}
                    prefetch={false}
                  >
                    <Icon size={17} aria-hidden="true" />
                    {label}
                    <ChevronRight
                      className={styles.workspaceArrow}
                      size={15}
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </nav>
  );
}

export default async function AdminDashboardPage() {
  const overview = await getAdminOverview();
  if (overview.kind === "denied") return null;
  const now = new Date();

  return (
    <div className={styles.dashboard}>
      <DashboardHeader now={now} />
      <QueueOverview overview={overview} />
      <div className={styles.work}>
        <VerificationQueue verification={overview.verification} now={now} />
        <QuickAccess payouts={overview.payouts} />
      </div>
      <Workspaces />
    </div>
  );
}
