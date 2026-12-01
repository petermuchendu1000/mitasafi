import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowLeft,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  MapPin,
} from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { formatVisitDateTime } from "@/lib/booking-time";
import { getCachedProviderId, getCachedUser } from "@/lib/cache/queries";
import {
  getBookingStatusConfig,
  PROVIDER_JOB_STATUS_TABS,
  SCHEDULABLE_JOB_STATUSES,
} from "@/lib/constants/booking";
import {
  getProviderBookingCounts,
  getProviderBookings,
} from "@/lib/services/bookings";
import type { BookingStatus, BookingWithDetails } from "@/types/bookings";
import jobStyles from "./[id]/job-detail.module.css";
import styles from "./jobs.module.css";

const jobsPath = "/dashboard/provider/jobs";
const pageSize = 10;
const tabs = [
  {
    key: "pending",
    label: "Requests",
    countKey: "pending",
    empty: "No new requests",
  },
  {
    key: "quoting",
    label: "Quotes",
    countKey: "quoting",
    empty: "No quotes to follow up",
  },
  {
    key: "active",
    label: "Active",
    countKey: "active",
    empty: "No active jobs",
  },
  {
    key: "completed",
    label: "Done",
    countKey: "completed",
    empty: "No finished jobs yet",
  },
  { key: "all", label: "All", countKey: "total", empty: "No jobs yet" },
] as const;
type JobsFilter = (typeof tabs)[number]["key"];

const statusLabels: Partial<Record<BookingStatus, string>> = {
  submitted: "New request",
  provider_viewed: "Needs a reply",
  quote_pending: "Quote in progress",
  quote_sent: "Waiting for customer",
  quote_accepted: "Quote accepted",
  quote_rejected: "Quote declined",
  confirmed: "Awaiting visit time",
  scheduled: "Visit scheduled",
  in_progress: "Work in progress",
  requires_followup: "Follow-up needed",
  rework_required: "Rework needed",
  completed: "Waiting for customer confirmation",
  customer_confirmed: "Work confirmed",
  payment_failed: "Payment unsuccessful",
  disputed: "Issue reported",
};
const attentionStatuses: readonly BookingStatus[] = [
  "submitted",
  "provider_viewed",
  "quote_pending",
  "quote_accepted",
  "quote_rejected",
  "confirmed",
  "requires_followup",
  "rework_required",
];
const preferredTimeStatuses: readonly BookingStatus[] = [
  ...PROVIDER_JOB_STATUS_TABS.pending,
  ...PROVIDER_JOB_STATUS_TABS.quoting,
  "confirmed",
];

const number = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 });
const requestDate = new Intl.DateTimeFormat("en-KE", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Nairobi",
});

function jobsHref(tab: JobsFilter, page = 1) {
  const search = new URLSearchParams();
  if (tab !== "pending") search.set("tab", tab);
  if (page > 1) search.set("page", String(page));
  return search.size ? `${jobsPath}?${search}` : jobsPath;
}

function nextAction(status: BookingStatus) {
  if (status === "quote_pending")
    return { suffix: "/quote", label: "Continue quote" };
  if (status === "quote_rejected")
    return { suffix: "/quote", label: "Revise quote" };
  if (SCHEDULABLE_JOB_STATUSES.includes(status)) {
    return {
      suffix: "/schedule",
      label:
        status === "confirmed" ? "Schedule visit" : "Schedule another visit",
    };
  }
  return null;
}

function JobRow({ booking }: { booking: BookingWithDetails }) {
  const path = `${jobsPath}/${booking.id}`;
  const {
    status,
    scheduled_start: scheduledStart,
    metadata: details,
  } = booking;
  const service = booking.service?.name || "Home service";
  const customer = booking.customer?.full_name || "Customer";
  const amount = booking.agreed_price ?? booking.quoted_price;
  const hasPrice = typeof amount === "number" && Number.isFinite(amount);
  const label =
    status === "resolved" && booking.payment_status === "paid"
      ? "Paid"
      : (statusLabels[status] ?? getBookingStatusConfig(status).label);
  const preferred = preferredTimeStatuses.includes(status);
  const urgent = preferred && booking.booking_flow_type === "emergency";
  const flexible = preferred && details?.is_flexible;
  const visit = urgent || flexible ? null : formatVisitDateTime(scheduledStart);
  const requestedAt = booking.requested_at ?? booking.created_at;
  const requested = new Date(requestedAt);
  const action = nextAction(status);
  const previousVisit =
    action?.suffix === "/schedule" && status !== "confirmed";
  const titleId = `job-${booking.id}-name`;
  const statusId = `job-${booking.id}-status`;
  const factsId = `job-${booking.id}-facts`;
  const priceId = `job-${booking.id}-price`;

  return (
    <li className={styles.job}>
      <Link
        href={path}
        prefetch={false}
        className={styles.jobLink}
        aria-labelledby={`${titleId} ${statusId}`}
        aria-describedby={hasPrice ? `${factsId} ${priceId}` : factsId}
      >
        <div className={styles.jobBody}>
          <div className={styles.summary}>
            <p
              id={statusId}
              className={styles.status}
              data-attention={attentionStatuses.includes(status)}
            >
              {label}
            </p>
            {hasPrice && (
              <p id={priceId} className={styles.price}>
                <span className="sr-only">
                  {booking.agreed_price == null
                    ? "Quoted price "
                    : "Agreed price "}
                </span>
                {booking.currency || "KES"} {number.format(amount)}
              </p>
            )}
          </div>
          <h2 id={titleId}>{service}</h2>
          <div id={factsId}>
            <p className={styles.customer}>{customer}</p>
            <div className={styles.facts}>
              <p>
                <CalendarDays size={16} strokeWidth={1.65} aria-hidden="true" />
                {urgent ? (
                  <span>Urgent request</span>
                ) : flexible ? (
                  <span>Flexible timing</span>
                ) : visit ? (
                  <span>
                    {preferred
                      ? "Preferred time · "
                      : previousVisit
                        ? "Previous visit · "
                        : ""}
                    <time dateTime={scheduledStart ?? undefined}>{visit}</time>
                  </span>
                ) : requestedAt && Number.isFinite(requested.getTime()) ? (
                  <span>
                    Requested{" "}
                    <time dateTime={requestedAt}>
                      {requestDate.format(requested)}
                    </time>
                  </span>
                ) : (
                  <span>Time to be arranged</span>
                )}
              </p>
              {details?.location_summary && (
                <p>
                  <MapPin size={16} strokeWidth={1.65} aria-hidden="true" />
                  <span>{details.location_summary}</span>
                </p>
              )}
            </div>
          </div>
        </div>
        <ChevronRight
          className={styles.chevron}
          size={20}
          strokeWidth={1.65}
          aria-hidden="true"
        />
      </Link>
      {action && (
        <Link
          href={path + action.suffix}
          className={styles.action}
          aria-label={`${action.label} for ${service}`}
        >
          {action.label} <ChevronRight size={15} aria-hidden="true" />
        </Link>
      )}
    </li>
  );
}

export const metadata: Metadata = {
  title: "Jobs | Provider dashboard | MitaSafi",
  robots: { index: false, follow: false },
};

export default async function ProviderJobsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[]; page?: string | string[] }>;
}) {
  const query = await searchParams;
  const tab = tabs.find((item) => item.key === query.tab) ?? tabs[0];
  const parsed =
    typeof query.page === "string" && /^[1-9]\d*$/.test(query.page)
      ? Number(query.page)
      : 1;
  const page = Number.isSafeInteger(parsed * pageSize) ? parsed : 1;

  const { user, error: authError } = await getCachedUser();
  if (authError || !user)
    redirect(
      `/login?redirectTo=${encodeURIComponent(jobsHref(tab.key, page))}`,
    );

  const { providerId, error: providerError } = await getCachedProviderId();
  if (providerError || !providerId) redirect("/dashboard");

  const [result, counts] = await Promise.all([
    getProviderBookings({
      providerId,
      status: tab.key === "all" ? undefined : PROVIDER_JOB_STATUS_TABS[tab.key],
      page,
      pageSize,
    }),
    getProviderBookingCounts(providerId),
  ]);
  const { bookings, pagination, error, errorCode } = result;
  if (errorCode === "PGRST103" && page > 1) redirect(jobsHref(tab.key));
  const lastPage = Math.max(1, pagination.totalPages);
  if (!error && page > lastPage) redirect(jobsHref(tab.key, lastPage));

  return (
    <article
      className={`${homeFont.variable} ${jobStyles.page} ${styles.page}`}
      aria-labelledby="provider-jobs"
    >
      <header className={jobStyles.heading}>
        <Link href="/dashboard/provider" className={jobStyles.back}>
          <ArrowLeft size={17} aria-hidden="true" /> Dashboard
        </Link>
        <h1 id="provider-jobs">Jobs</h1>
      </header>

      <nav aria-label="Job status" className={styles.filters}>
        {tabs.map((item) => {
          const selected = item.key === tab.key;
          const count =
            selected && !error ? pagination.total : counts[item.countKey];
          return (
            <Link
              key={item.key}
              href={jobsHref(item.key)}
              aria-current={selected ? "page" : undefined}
            >
              <span>{item.label}</span>
              {count > 0 && (
                <span className={styles.count}>
                  {count.toLocaleString("en-KE")}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {error ? (
        <section className={styles.empty}>
          <h2>We couldn’t load your jobs</h2>
          <p>Try again to see the latest updates.</p>
          <a href={jobsHref(tab.key, page)} className={styles.action}>
            Reload jobs
          </a>
        </section>
      ) : bookings.length ? (
        <ul className={styles.list} aria-label="Jobs">
          {bookings.map((booking) => (
            <JobRow key={booking.id} booking={booking} />
          ))}
        </ul>
      ) : (
        <section className={styles.empty}>
          <ClipboardList size={24} strokeWidth={1.65} aria-hidden="true" />
          <h2>{tab.empty}</h2>
          {tab.key !== "all" && counts.total > 0 && (
            <Link href={jobsHref("all")} className={styles.action}>
              View all jobs
            </Link>
          )}
        </section>
      )}

      {!error && lastPage > 1 && (
        <nav aria-label="Job pages" className={styles.pagination}>
          {page > 1 && (
            <Link
              href={jobsHref(tab.key, page - 1)}
              className={styles.previous}
              rel="prev"
            >
              <ChevronLeft size={16} aria-hidden="true" /> Previous
            </Link>
          )}
          <span>
            Page {page} of {lastPage}
          </span>
          {pagination.hasMore && (
            <Link
              href={jobsHref(tab.key, page + 1)}
              className={styles.next}
              rel="next"
            >
              Next <ChevronRight size={16} aria-hidden="true" />
            </Link>
          )}
        </nav>
      )}
    </article>
  );
}
