import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import {
  ArrowLeft,
  CalendarDays,
  ChevronDown,
  CircleCheck,
  Clock3,
  FileText,
  Phone,
  Star,
  User,
} from "lucide-react";
import { BookingChat } from "@/components/booking/BookingChat";
import { DisputeStatusView } from "@/components/booking/DisputeStatus";
import { JobPhotos } from "@/components/booking/JobPhotos";
import { StatusTimeline } from "@/components/booking/StatusTimeline";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import {
  DISPUTABLE_BOOKING_STATUSES,
  getBookingStatusConfig,
} from "@/lib/constants/booking";
import { weeklyLaundryPath } from "@/lib/booking/weekly-laundry";
import { WeeklyLaundryVisitDetails } from "@/components/booking/WeeklyLaundryVisitDetails";
import { CommercialLaundryRequestDetails } from "@/components/booking/CommercialLaundryRequestDetails";
import { getCommercialLaundryRequestForBooking, isCommercialLaundryBooking } from "@/lib/services/commercial-laundry";
import { readWeeklyLaundryBooking } from "@/lib/services/weekly-laundry";
import { getBookingById } from "@/lib/services/bookings";
import { getReviewForBooking } from "@/lib/services/reviews";
import { createClient } from "@/lib/supabase/server";
import type { BookingStatus } from "@/types/bookings";
import { CustomerBookingActions } from "./CustomerBookingActions";
import { getDisputeForBooking } from "./dispute/actions";
import styles from "./booking-detail.module.css";

interface PageProps {
  params: Promise<{ id: string }>;
}

export const metadata: Metadata = {
  title: "Booking details | MitaSafi",
  robots: { index: false, follow: false },
};

const bookingDate = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});

const bookingTime = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function BookingTime({ iso }: { iso: string }) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;

  return (
    <time dateTime={iso}>
      {bookingDate.format(date)},{" "}
      <span className={styles.timeOfDay}>{bookingTime.format(date)} EAT</span>
    </time>
  );
}

const pendingStatuses: BookingStatus[] = [
  "submitted",
  "provider_viewed",
  "quote_pending",
];
const quoteStatuses: BookingStatus[] = [
  "quote_sent",
  "quote_accepted",
  "quote_rejected",
];

function getBookingOverview(status: BookingStatus) {
  if (pendingStatuses.includes(status)) {
    return {
      label:
        status === "quote_pending"
          ? "Awaiting a quote"
          : "Waiting for the provider",
      note: "The provider will reply here. You can send a message if you have anything to add.",
      icon: Clock3,
    };
  }

  switch (status) {
    case "quote_sent":
      return {
        label: "Your quote is ready",
        note: "Check the price and what’s included before you decide.",
        icon: FileText,
      };
    case "quote_accepted":
      return {
        label: "Quote accepted",
        note: "The provider still needs to confirm the booking.",
        icon: CircleCheck,
      };
    case "quote_rejected":
      return {
        label: "Quote declined",
        note: "The provider can send a revised quote.",
        icon: FileText,
      };
    case "confirmed":
      return {
        label: "Booking confirmed",
        note: "The provider still needs to schedule a time for your visit.",
        icon: CircleCheck,
      };
    case "scheduled":
      return {
        label: "Visit scheduled",
        note: "Check the agreed time and location below.",
        icon: CalendarDays,
      };
    default: {
      const config = getBookingStatusConfig(status);
      return { label: config.label, note: config.description, icon: FileText };
    }
  }
}

export default async function BookingDetailPage({ params }: PageProps) {
  const { id: bookingId } = await params;
  const bookingPath = `/dashboard/bookings/${bookingId}`;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect(`/login?redirectTo=${encodeURIComponent(bookingPath)}`);

  const { booking, error } = await getBookingById(bookingId, user.id);
  if (error || !booking) notFound();

  const isCustomer = booking.customer_id === user.id;
  const { status, provider, service, metadata: details } = booking;
  const history = booking.status_history ?? [];
  const media = booking.media ?? [];
  const canReportIssue =
    isCustomer && DISPUTABLE_BOOKING_STATUSES.includes(status);
  const isCommercialLaundry = isCustomer && isCommercialLaundryBooking(details);
  const [reviewResult, disputeResult, weeklyLaundry, commercialLaundry] = await Promise.all([
    isCustomer ? getReviewForBooking(bookingId) : null,
    status === "disputed" || DISPUTABLE_BOOKING_STATUSES.includes(status) ||
      history.some((event) => event.to_status === "disputed")
      ? getDisputeForBooking(bookingId)
      : null,
    isCustomer && details?.weekly_household_laundry === true
      ? readWeeklyLaundryBooking(user.id, bookingId)
      : null,
    isCommercialLaundry ? getCommercialLaundryRequestForBooking(bookingId, user.id) : null,
  ]);
  const issue = disputeResult?.dispute;
  const hasOpenIssue =
    issue?.status === "open" || issue?.status === "investigating";

  const overview = getBookingOverview(status);
  const OverviewIcon = overview.icon;
  const latestEvent = history.at(-1);
  const waitingForReply = pendingStatuses.includes(status);
  const canViewQuote = isCustomer && quoteStatuses.includes(status);
  const awaitingSchedule =
    status === "draft" ||
    status === "confirmed" ||
    waitingForReply ||
    quoteStatuses.includes(status);
  const hasScheduledVisit =
    status === "scheduled" ||
    (!awaitingSchedule &&
      history.some((entry) => entry.to_status === "scheduled"));
  const cancelled =
    status === "cancelled_customer" || status === "cancelled_provider";
  const timingLabel = hasScheduledVisit
    ? cancelled
      ? "Original visit time"
      : "Scheduled for"
    : "Preferred timing";
  const timing = hasScheduledVisit
    ? booking.scheduled_start
    : booking.booking_flow_type === "emergency" || details?.is_flexible
      ? null
      : booking.scheduled_start;
  const timingFallback = hasScheduledVisit
    ? "Time pending"
    : booking.booking_flow_type === "emergency"
      ? "Urgent request"
      : details?.is_flexible
        ? "Flexible"
        : "To be arranged";
  const price = booking.agreed_price ?? booking.quoted_price;
  const priceLabel =
    booking.agreed_price !== null ? "Agreed price" : "Quoted price";
  const currency = booking.currency || "KES";
  const requestedAt = booking.requested_at ?? booking.created_at;

  return (
    <div className={`${homeFont.variable} ${homeStyles.home}`}>
      <a href="#booking-detail" className={homeStyles.skipLink}>
        Skip to booking details
      </a>
      <HomeNavbar showBookings />

      <main id="booking-detail" tabIndex={-1} className={styles.wrap}>
        <header className={styles.heading}>
          <Link href="/dashboard/bookings" className={styles.back}>
            <ArrowLeft size={17} aria-hidden="true" />
            My bookings
          </Link>
          <h1>{service?.name || "Booking details"}</h1>
          <p className={styles.reference}>
            Booking {booking.id.slice(0, 8).toUpperCase()}
          </p>
        </header>

        <div className={styles.layout}>
          <div className={styles.primaryColumn}>
            <section
              className={styles.overview}
              aria-labelledby="current-booking-status"
            >
              <div className={styles.statusLine}>
                <OverviewIcon size={24} strokeWidth={1.65} aria-hidden="true" />
                <h2 id="current-booking-status">{overview.label}</h2>
              </div>
              <p>{overview.note}</p>
              {canViewQuote && (
                <Link
                  href={`${bookingPath}/quote`}
                  className={
                    status === "quote_sent"
                      ? styles.primaryButton
                      : styles.outlineButton
                  }
                >
                  {status === "quote_sent" ? "Review quote" : "View quote"}
                </Link>
              )}
              {isCustomer && waitingForReply && (
                <a href="#booking-messages" className={styles.outlineButton}>
                  Message provider
                </a>
              )}
              {isCustomer && !hasOpenIssue && (
                <CustomerBookingActions
                  bookingId={booking.id}
                  bookingStatus={status}
                  hasReview={Boolean(reviewResult?.review)}
                  hasPaymentReceipt={booking.payment_status === "paid"}
                  hasAgreedPrice={(booking.agreed_price ?? 0) > 0}
                />
              )}
              {isCustomer &&
                (canReportIssue || issue || status === "disputed") && (
                  <Link
                    href={`${bookingPath}/dispute`}
                    className={styles.issueLink}
                  >
                    {issue || status === "disputed"
                      ? "Track issue"
                      : "Report an issue"}
                  </Link>
                )}
            </section>
            {issue && (
              <DisputeStatusView
                dispute={issue}
                photos={disputeResult?.photos}
              />
            )}
          </div>

          <div className={styles.detailsColumn}>
            {isCommercialLaundry && (
              <section className={styles.section} aria-labelledby="commercial-laundry-details">
                <h2 id="commercial-laundry-details">First-batch laundry request</h2>
                {commercialLaundry ? (
                  <CommercialLaundryRequestDetails request={commercialLaundry} className={styles.details} />
                ) : (
                  <p>The requested laundry details are unavailable. Your booking status is shown above.</p>
                )}
              </section>
            )}
            {weeklyLaundry && (
              <section className={styles.section} aria-labelledby="weekly-laundry-details">
                <h2 id="weekly-laundry-details">Weekly laundry</h2>
                <WeeklyLaundryVisitDetails visit={weeklyLaundry} className={styles.details} />
                <Link href={weeklyLaundryPath} className={styles.issueLink}>Manage weekly laundry</Link>
              </section>
            )}
            <section className={styles.section} aria-labelledby="visit-details">
              <h2 id="visit-details">Visit details</h2>
              <dl className={styles.details}>
                <div>
                  <dt>{timingLabel}</dt>
                  <dd>
                    {timing ? <BookingTime iso={timing} /> : timingFallback}
                    {hasScheduledVisit && booking.scheduled_end && (
                      <span className={styles.endTime}>
                        Ends <BookingTime iso={booking.scheduled_end} />
                      </span>
                    )}
                  </dd>
                </div>
                {details?.location_summary && (
                  <div>
                    <dt>Location</dt>
                    <dd>{details.location_summary}</dd>
                  </div>
                )}
                {price != null && (
                  <div>
                    <dt>{priceLabel}</dt>
                    <dd>
                      {currency} {price.toLocaleString("en-KE")}
                    </dd>
                  </div>
                )}
                {booking.customer_notes && (
                  <div>
                    <dt>{isCustomer ? "Your notes" : "Customer notes"}</dt>
                    <dd className={styles.notes}>{booking.customer_notes}</dd>
                  </div>
                )}
              </dl>
              {service?.description && (
                <details className={styles.disclosure}>
                  <summary>
                    About the service{" "}
                    <ChevronDown size={17} aria-hidden="true" />
                  </summary>
                  <p className={styles.description}>{service.description}</p>
                </details>
              )}
            </section>

            {provider && (
              <section
                className={styles.section}
                aria-labelledby="booking-provider"
              >
                <h2 id="booking-provider">Provider</h2>
                <div className={styles.provider}>
                  <div className={styles.avatar} aria-hidden="true">
                    {provider.profile_photo_url ? (
                      <Image
                        src={provider.profile_photo_url}
                        alt=""
                        width={44}
                        height={44}
                      />
                    ) : (
                      <User size={22} strokeWidth={1.6} />
                    )}
                  </div>
                  <div className={styles.providerIdentity}>
                    {provider.profile_visible === false ? (
                      <strong>{provider.business_name}</strong>
                    ) : (
                      <Link href={`/services/provider/${provider.id}`}>
                        {provider.business_name}
                      </Link>
                    )}
                    {provider.average_rating != null && (
                      <span className={styles.rating}>
                        <Star size={14} aria-hidden="true" />
                        {provider.average_rating.toFixed(1)} out of 5
                      </span>
                    )}
                  </div>
                  {provider.phone && (
                    <a
                      href={`tel:${provider.phone}`}
                      className={styles.outlineButton}
                    >
                      <Phone size={15} aria-hidden="true" /> Call
                    </a>
                  )}
                </div>
              </section>
            )}
          </div>

          <section
            className={`${styles.section} ${styles.activity}`}
            aria-labelledby="booking-activity"
          >
            <h2 id="booking-activity">Activity</h2>
            <p className={styles.activityDate}>
              {latestEvent?.to_status === "submitted" ||
              (!latestEvent && status !== "draft")
                ? "Request sent"
                : status === "draft"
                  ? "Draft created"
                  : "Last update"}
              <BookingTime iso={latestEvent?.created_at ?? requestedAt} />
            </p>
            {history.length > 0 && (
              <details className={styles.disclosure}>
                <summary>
                  View full history <ChevronDown size={17} aria-hidden="true" />
                </summary>
                <StatusTimeline
                  history={history}
                  currentStatus={status}
                  renderTimestamp={(iso) => <BookingTime iso={iso} />}
                />
              </details>
            )}
          </section>

          <section
            id="booking-messages"
            className={styles.messages}
            aria-label="Booking messages"
          >
            <BookingChat
              bookingId={booking.id}
              currentUserId={user.id}
              bookingStatus={status}
              otherPartyName={booking.provider?.business_name || "Service provider"}
              hasRecipient={!!booking.provider_id}
            />
            {media.length > 0 && (
              <JobPhotos
                bookingId={booking.id}
                media={media}
                canUpload={false}
                bookingStatus={status}
              />
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
