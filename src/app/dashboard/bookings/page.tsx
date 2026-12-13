import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowLeft,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  MapPin,
  MessageCircle,
} from "lucide-react";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import { formatVisitDateTime } from "@/lib/booking-time";
import { weeklyLaundryPath } from "@/lib/booking/weekly-laundry";
import {
  BOOKING_STATUS_TABS,
  getBookingStatusConfig,
} from "@/lib/constants/booking";
import { getCustomerBookings } from "@/lib/services/bookings";
import { getUnreadCountsForBookings } from "@/lib/services/messages";
import { createClient } from "@/lib/supabase/server";
import type { BookingStatus, BookingWithDetails } from "@/types/bookings";
import styles from "./bookings.module.css";

const bookingsPath = "/dashboard/bookings";
const pageSize = 10;

const filters = {
  active: {
    label: "Active",
    statuses: [
      ...BOOKING_STATUS_TABS.active,
      ...BOOKING_STATUS_TABS.payment,
      "disputed",
    ],
    empty: "No active bookings",
  },
  completed: {
    label: "Completed",
    statuses: [...BOOKING_STATUS_TABS.completed, "resolved"],
    empty: "No completed bookings yet",
  },
  all: { label: "All", statuses: undefined, empty: "No bookings yet" },
  cancelled: {
    label: "Cancelled",
    statuses: BOOKING_STATUS_TABS.cancelled,
    empty: "No cancelled bookings",
  },
  disputed: {
    label: "Disputed",
    statuses: BOOKING_STATUS_TABS.disputed,
    empty: "No disputed bookings",
  },
};
type Filter = keyof typeof filters;

const statusLabels: Partial<Record<BookingStatus, string>> = {
  submitted: "Request sent",
  provider_viewed: "Waiting for a reply",
  quote_pending: "Waiting for a quote",
  quote_sent: "Quote ready",
  quote_rejected: "Quote declined",
  confirmed: "Awaiting visit time",
  scheduled: "Visit scheduled",
  completed: "Ready to confirm",
  customer_confirmed: "Work confirmed",
  payment_pending: "Payment pending",
  payment_failed: "Payment needs attention",
  disputed: "Issue reported",
  resolved: "Resolved",
};

const attentionStatuses: readonly BookingStatus[] = [
  "quote_sent",
  "completed",
  "payment_failed",
];

const preferredTimeStatuses: readonly BookingStatus[] = [
  "draft",
  "submitted",
  "provider_viewed",
  "quote_pending",
  "quote_sent",
  "quote_accepted",
  "quote_rejected",
  "confirmed",
];

function listHref(filter: Filter, page = 1) {
  const query = new URLSearchParams();
  if (filter !== "active") query.set("tab", filter);
  if (page > 1) query.set("page", String(page));
  return query.size ? `${bookingsPath}?${query}` : bookingsPath;
}

export const metadata: Metadata = {
  title: "My bookings | MitaSafi",
  robots: { index: false, follow: false },
};

function BookingRow({
  booking,
  unread,
}: {
  booking: BookingWithDetails;
  unread: number;
}) {
  const path = `${bookingsPath}/${booking.id}`;
  const service = booking.service?.name || "Home service";
  const provider = booking.provider?.business_name || "Provider pending";
  const paymentComplete =
    booking.status === "resolved" && booking.payment_status === "paid";
  const status = paymentComplete
    ? "Paid"
    : (statusLabels[booking.status] ??
      getBookingStatusConfig(booking.status).label);
  const preferred = preferredTimeStatuses.includes(booking.status);
  const showTime =
    !preferred ||
    (booking.booking_flow_type !== "emergency" &&
      !booking.metadata?.is_flexible);
  const timing = showTime ? formatVisitDateTime(booking.scheduled_start) : null;
  const location = booking.metadata?.location_summary;
  const headingId = `booking-${booking.id}-service`;
  const statusId = `booking-${booking.id}-status`;
  const detailsId = `booking-${booking.id}-details`;

  return (
    <li className={styles.booking}>
      <Link
        href={path}
        className={styles.bookingLink}
        aria-labelledby={`${headingId} ${statusId}`}
        aria-describedby={detailsId}
      >
        <div className={styles.bookingBody}>
          <p
            id={statusId}
            className={styles.status}
            data-attention={attentionStatuses.includes(booking.status)}
          >
            {status}
          </p>
          <h2 id={headingId}>{service}</h2>
          <div id={detailsId}>
            <p className={styles.provider}>{provider}</p>
            {(timing || location) && (
              <div className={styles.facts}>
                {timing && (
                  <p>
                    <CalendarDays size={16} aria-hidden="true" />
                    <span>
                      {preferred && (
                        <span className={styles.factLabel}>
                          Preferred time ·{" "}
                        </span>
                      )}
                      <time dateTime={booking.scheduled_start ?? undefined}>
                        {timing}
                      </time>
                    </span>
                  </p>
                )}
                {location && (
                  <p>
                    <MapPin size={16} aria-hidden="true" />
                    <span>{location}</span>
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
        <ChevronRight
          size={20}
          strokeWidth={1.65}
          className={styles.chevron}
          aria-hidden="true"
        />
      </Link>
      {unread > 0 && (
        <Link
          href={`${path}#booking-messages`}
          className={styles.unread}
          aria-label={`${unread} unread ${unread === 1 ? "message" : "messages"} for ${service}`}
        >
          <MessageCircle size={16} aria-hidden="true" />
          {unread} unread {unread === 1 ? "message" : "messages"}
        </Link>
      )}
    </li>
  );
}

export default async function CustomerBookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[]; page?: string | string[] }>;
}) {
  const params = await searchParams;
  const filter =
    typeof params.tab === "string" && Object.hasOwn(filters, params.tab)
      ? (params.tab as Filter)
      : "active";
  const parsedPage =
    typeof params.page === "string" && /^[1-9]\d*$/.test(params.page)
      ? Number(params.page)
      : 1;
  const page = Number.isSafeInteger(parsedPage * pageSize) ? parsedPage : 1;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    redirect(`/login?redirectTo=${encodeURIComponent(listHref(filter, page))}`);

  const { bookings, pagination, error, errorCode } = await getCustomerBookings({
    customerId: user.id,
    status: filters[filter].statuses,
    page,
    pageSize,
  });
  if (errorCode === "PGRST103" && page > 1) redirect(listHref(filter));
  const lastPage = Math.max(pagination.totalPages, 1);
  if (!error && page > lastPage) redirect(listHref(filter, lastPage));

  const unread = await getUnreadCountsForBookings(
    bookings.map((booking) => booking.id),
    user.id,
  );
  const tabs: Filter[] = ["active", "completed", "all"];
  if (filter === "cancelled" || filter === "disputed") tabs.push(filter);

  return (
    <div className={`${homeFont.variable} ${homeStyles.home}`}>
      <a href="#my-bookings" className={homeStyles.skipLink}>
        Skip to bookings
      </a>
      <HomeNavbar showBookings />
      <main id="my-bookings" tabIndex={-1} className={styles.wrap}>
        <header className={styles.heading}>
          <Link href="/dashboard" className={styles.textLink}>
            <ArrowLeft size={17} aria-hidden="true" /> Dashboard
          </Link>
          <div className={styles.titleRow}>
            <h1>My bookings</h1>
            <div className={styles.headerLinks}>
              <Link href="/dashboard/bookings/messages" className={styles.inbox}>
                <MessageCircle size={18} aria-hidden="true" /> Messages
              </Link>
              <Link href={weeklyLaundryPath} className={styles.inbox}>Weekly laundry</Link>
            </div>
          </div>
        </header>
        <nav aria-label="Booking status" className={styles.filters}>
          {tabs.map((tab) => (
            <Link
              key={tab}
              href={listHref(tab)}
              aria-current={tab === filter ? "page" : undefined}
            >
              {filters[tab].label}
            </Link>
          ))}
        </nav>

        {error ? (
          <section className={styles.empty}>
            <h2>We couldn’t load your bookings</h2>
            <p>Try again to see your latest bookings.</p>
            <a className={styles.textLink} href={listHref(filter, page)}>
              Reload bookings
            </a>
          </section>
        ) : bookings.length === 0 ? (
          <section className={styles.empty}>
            <CalendarDays size={25} aria-hidden="true" />
            <h2>{filters[filter].empty}</h2>
            {filter !== "all" && (
              <Link href={listHref("all")} className={styles.textLink}>
                View all bookings <ChevronRight size={16} aria-hidden="true" />
              </Link>
            )}
            {filter === "all" && (
              <Link
                href="/services/browse"
                className={`action-primary ${styles.browse}`}
              >
                Browse services <ChevronRight size={16} aria-hidden="true" />
              </Link>
            )}
          </section>
        ) : (
          <ul className={styles.list} aria-label="Bookings">
            {bookings.map((booking) => (
              <BookingRow
                key={booking.id}
                booking={booking}
                unread={unread.get(booking.id) ?? 0}
              />
            ))}
          </ul>
        )}

        {!error && pagination.totalPages > 1 && (
          <nav className={styles.pagination} aria-label="Booking pages">
            {page > 1 && (
              <Link
                href={listHref(filter, page - 1)}
                rel="prev"
                className={styles.previous}
              >
                <ChevronLeft size={16} aria-hidden="true" /> Previous
              </Link>
            )}
            <span>
              Page {page} of {pagination.totalPages}
            </span>
            {pagination.hasMore && (
              <Link
                href={listHref(filter, page + 1)}
                rel="next"
                className={styles.next}
              >
                Next <ChevronRight size={16} aria-hidden="true" />
              </Link>
            )}
          </nav>
        )}
      </main>
    </div>
  );
}
