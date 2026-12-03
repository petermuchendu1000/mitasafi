import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock3,
  ClipboardList,
  ShieldCheck,
  UserRound,
  Wrench,
} from "lucide-react";
import { Suspense } from "react";
import { homeFont } from "@/components/landing/home-font";
import { formatVisitTime } from "@/lib/booking-time";
import {
  getCachedProviderDashboardTotals,
  getCachedUser,
  getProviderWithProfile,
} from "@/lib/cache/queries";
import {
  getProviderBookings,
  getProviderScheduledBookings,
} from "@/lib/services/bookings";
import type { BookingStatus } from "@/types/bookings";
import headerStyles from "./jobs/[id]/job-detail.module.css";
import { SocialTrafficCard } from "./SocialTrafficCard";
import styles from "./provider-home.module.css";

export const metadata: Metadata = {
  title: "Provider dashboard | MitaSafi",
  robots: { index: false, follow: false },
};

const basePath = "/dashboard/provider";
const jobsPath = `${basePath}/jobs`;
const jobLimit = 3;
const visitLimit = 3;
const sevenDays = 7 * 86_400_000;

const attentionActions: Partial<Record<BookingStatus, string>> = {
  submitted: "New request",
  provider_viewed: "Needs a reply",
  quote_pending: "Finish the quote",
  quote_accepted: "Confirm the job",
  quote_rejected: "Review the quote",
  confirmed: "Schedule a visit",
  requires_followup: "Schedule a follow-up",
  rework_required: "Schedule a return visit",
  customer_no_show: "Review missed visit",
};

const attentionStatuses = Object.keys(attentionActions);

const shortcuts = [
  { label: "My services", path: "/services", icon: Wrench },
  { label: "Availability", path: "/availability", icon: Clock3 },
  { label: "My profile", path: "/profile", icon: UserRound },
];

const localDay = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi",
  day: "numeric",
});
const localMonth = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi",
  month: "short",
});
const localDate = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi",
  weekday: "long",
  month: "long",
  day: "numeric",
});
const number = new Intl.NumberFormat("en-KE");
const earnings = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export default async function ProviderDashboardPage() {
  const { user } = await getCachedUser();
  if (!user) redirect("/login?redirectTo=%2Fdashboard%2Fprovider");

  const { data } = await getProviderWithProfile(user.id);
  if (!data || !data.hasProviderRole) redirect("/dashboard");

  const { profile, provider } = data;
  const firstName = profile.full_name?.trim().split(/\s+/)[0];
  const level = profile.verification_level || "none";
  const hasIdentity = level === "full" || provider.is_verified;
  const verificationSteps = [
    {
      label: "Phone verified",
      done: level !== "none" || !!(user.phone && user.phone_confirmed_at),
    },
    { label: "Account type selected", done: !!provider.business_type },
    { label: "Identity verified", done: hasIdentity },
  ];

  const now = new Date();
  const [attention, upcoming, totals] = await Promise.all([
    getProviderBookings({
      providerId: provider.id,
      status: attentionStatuses,
      pageSize: jobLimit,
    }),
    getProviderScheduledBookings(
      provider.id,
      now.toISOString(),
      new Date(now.getTime() + sevenDays).toISOString(),
      { status: "scheduled", limit: visitLimit },
    ),
    getCachedProviderDashboardTotals(provider.id),
  ]);

  const waiting = attention.pagination.total;
  const reviewCount = totals?.total_reviews ?? 0;
  const rating = totals?.average_rating;

  return (
    <article
      className={`${homeFont.variable} ${headerStyles.page} ${styles.page}`}
      aria-labelledby="dashboard-title"
    >
      <header className={`${headerStyles.heading} ${styles.greeting}`}>
        <time dateTime={now.toISOString()}>{localDate.format(now)}</time>
        <h1 id="dashboard-title">
          {firstName ? `Welcome back, ${firstName}` : "Provider dashboard"}
        </h1>
      </header>

      {!hasIdentity && (
        <section
          className={styles.verification}
          aria-labelledby="verification-title"
        >
          <div className={styles.verificationBody}>
            <ShieldCheck size={20} aria-hidden="true" />
            <div>
              <h2 id="verification-title">Finish verifying your account</h2>
              <ul className={styles.steps} aria-label="Verification checklist">
                {verificationSteps.map(({ label, done }) => {
                  const Icon = done ? CheckCircle2 : Circle;
                  return (
                    <li key={label}>
                      <Icon size={15} aria-hidden="true" />
                      {label}
                      <span className="sr-only">
                        {done ? ", complete" : ", pending"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
          <Link
            href="/dashboard/verify-provider"
            className={`${styles.primary} action-primary`}
          >
            Continue verification <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </section>
      )}

      <div className={styles.work}>
        <section className={styles.panel} aria-labelledby="attention-title">
          <div className={styles.panelHeader}>
            <div>
              <h2 id="attention-title">Needs attention</h2>
              {!attention.error && waiting > 0 && (
                <p>
                  {waiting === 1
                    ? "1 job to review"
                    : `${number.format(waiting)} jobs to review`}
                </p>
              )}
            </div>
            <Link className={styles.link} href={`${jobsPath}?tab=all`}>
              All jobs <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
          {attention.error ? (
            <p className={styles.message}>
              Couldn’t load jobs to review. Refresh to try again.
            </p>
          ) : attention.bookings.length > 0 ? (
            <ul className={styles.rows}>
              {attention.bookings.map((booking) => (
                <li key={booking.id}>
                  <Link
                    href={`${jobsPath}/${booking.id}`}
                    className={styles.row}
                    prefetch={false}
                  >
                    <ClipboardList
                      size={19}
                      className={styles.rowIcon}
                      aria-hidden="true"
                    />
                    <span className={styles.rowCopy}>
                      <span className={styles.rowTitle}>
                        {booking.service?.name || "Home service"}
                      </span>
                      {booking.customer?.full_name && (
                        <span className={styles.detail}>
                          {booking.customer.full_name}
                        </span>
                      )}
                      <span className={styles.actionLabel}>
                        {attentionActions[booking.status]}
                      </span>
                    </span>
                    <ChevronRight
                      size={17}
                      className={styles.chevron}
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className={styles.empty}>
              <CheckCircle2 size={20} aria-hidden="true" />
              <p>
                <strong>You’re all caught up</strong>
                <span>
                  New requests and jobs that need a reply will show here.
                </span>
              </p>
            </div>
          )}
        </section>

        <section className={styles.panel} aria-labelledby="visits-title">
          <div className={styles.panelHeader}>
            <div>
              <h2 id="visits-title">Upcoming visits</h2>
              <p>Next 7 days</p>
            </div>
            <Link className={styles.link} href={`${basePath}/calendar`}>
              Calendar <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
          {upcoming.error ? (
            <p className={styles.message}>
              Couldn’t load your visits. Refresh to try again.
            </p>
          ) : upcoming.bookings.length > 0 ? (
            <ul className={styles.rows}>
              {upcoming.bookings.map((visit) => {
                const instant = new Date(visit.scheduled_start);
                return (
                  <li key={visit.id}>
                    <Link
                      href={`${jobsPath}/${visit.id}`}
                      className={`${styles.row} ${styles.visit}`}
                      prefetch={false}
                    >
                      <span className={styles.day} aria-hidden="true">
                        <strong>{localDay.format(instant)}</strong>{" "}
                        {localMonth.format(instant)}
                      </span>
                      <span className={styles.rowCopy}>
                        <span className={styles.rowTitle}>
                          {visit.service?.name || "Home service"}
                        </span>
                        <time
                          className={styles.detail}
                          dateTime={visit.scheduled_start}
                        >
                          <span className="sr-only">
                            {localDate.format(instant)},{" "}
                          </span>
                          {formatVisitTime(instant)} EAT
                        </time>
                        {visit.metadata?.location_summary && (
                          <span className={styles.detail}>
                            {visit.metadata.location_summary}
                          </span>
                        )}
                      </span>
                      <ChevronRight
                        size={17}
                        className={styles.chevron}
                        aria-hidden="true"
                      />
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className={styles.empty}>
              <CalendarDays size={20} aria-hidden="true" />
              <p>
                <strong>No visits scheduled</strong>
                <span>Confirmed visit times will appear here.</span>
              </p>
            </div>
          )}
        </section>
      </div>

      <nav
        className={styles.shortcuts}
        aria-label="Manage your provider account"
      >
        {shortcuts.map(({ label, path, icon: Icon }) => (
          <Link key={path} href={`${basePath}${path}`}>
            <Icon size={18} aria-hidden="true" /> {label}
            <ChevronRight
              size={16}
              className={styles.chevron}
              aria-hidden="true"
            />
          </Link>
        ))}
      </nav>

      <section className={styles.business} aria-labelledby="business-title">
        <h2 id="business-title">Your business</h2>
        {totals ? (
          <dl className={styles.metrics}>
            <div>
              <dt>Lifetime earnings</dt>
              <dd className={styles.metricValue}>
                KES {earnings.format(totals.total_earnings)}
              </dd>
              <dd>
                <Link className={styles.link} href={`${basePath}/earnings`}>
                  Earnings <ArrowRight size={15} aria-hidden="true" />
                </Link>
              </dd>
            </div>
            <div>
              <dt>Completed jobs</dt>
              <dd className={styles.metricValue}>
                {number.format(totals.total_jobs_completed ?? 0)}
              </dd>
              <dd>
                <Link
                  className={styles.link}
                  href={`${jobsPath}?tab=completed`}
                >
                  Finished jobs <ArrowRight size={15} aria-hidden="true" />
                </Link>
              </dd>
            </div>
            <div>
              <dt>Average rating</dt>
              <dd className={styles.metricValue}>
                {reviewCount > 0 && rating != null
                  ? `${rating.toFixed(1)} / 5`
                  : "No ratings yet"}
              </dd>
              <dd>
                <Link className={styles.link} href={`${basePath}/reviews`}>
                  {number.format(reviewCount)}{" "}
                  {reviewCount === 1 ? "review" : "reviews"}{" "}
                  <ArrowRight size={15} aria-hidden="true" />
                </Link>
              </dd>
            </div>
          </dl>
        ) : (
          <p className={styles.message}>
            Couldn’t load your business totals. Refresh to try again.
          </p>
        )}
      </section>

      <Suspense fallback={null}>
        <SocialTrafficCard providerId={provider.id} />
      </Suspense>
    </article>
  );
}
