import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Check, Clock3, FileText, ReceiptText } from "lucide-react";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import { getBookingStatusConfig } from "@/lib/constants/booking";
import { getBookingById } from "@/lib/services/bookings";
import { weeklyLaundryPath } from "@/lib/booking/weekly-laundry";
import { isCommercialLaundryBooking } from "@/lib/services/commercial-laundry-model";
import { createClient } from "@/lib/supabase/server";
import type { BookingStatus } from "@/types/bookings";
import styles from "./confirmation.module.css";

interface PageProps {
  params: Promise<{ id: string }>;
}

export const metadata: Metadata = {
  title: "Service request | MitaSafi",
  robots: { index: false, follow: false },
};

const requestDateFormatter = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});

const requestTimeFormatter = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function formatRequestDate(iso: string | null) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;

  const time = requestTimeFormatter.format(date).replace(/\s+/g, "\u00a0");
  return `${requestDateFormatter.format(date)}, ${time}\u00a0EAT`;
}

function getRequestState(status: BookingStatus, isCustomer: boolean) {
  switch (status) {
    case "draft":
      return {
        label: "Draft",
        icon: FileText,
        note: "This request is still a draft.",
      };
    case "submitted":
    case "provider_viewed":
    case "quote_pending":
      return {
        label: !isCustomer
          ? "Request received"
          : status === "quote_pending"
            ? "Request sent · Awaiting a quote"
            : "Request sent · Awaiting provider reply",
        icon: Check,
        note: isCustomer
          ? "The provider still needs to confirm a time. Check My bookings for updates."
          : "Open the job to review the request and reply to the customer.",
      };
    case "quote_sent":
      return {
        label: isCustomer ? "Quote ready" : "Quote sent",
        icon: FileText,
        note: isCustomer
          ? "You can review the price and what’s included before deciding."
          : "The customer can now review and respond to your quote.",
      };
    case "confirmed":
      return {
        label: "Booking confirmed · Awaiting a time",
        icon: Check,
        note: isCustomer
          ? "Check My bookings for the visit time once it’s scheduled."
          : "Open the job to schedule a time.",
      };
    case "scheduled":
      return {
        label: "Visit scheduled",
        icon: Check,
        note: isCustomer
          ? "Open your booking for the visit details."
          : "Open the job for the visit details.",
      };
    default:
      return {
        label: getBookingStatusConfig(status).label,
        icon: Clock3,
        note: isCustomer
          ? "Open your booking for the latest details."
          : "Open the job for the latest details.",
      };
  }
}

export default async function BookingConfirmationPage({ params }: PageProps) {
  const { id: bookingId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    const returnTo = "/bookings/" + bookingId + "/confirmation";
    redirect("/login?redirectTo=" + encodeURIComponent(returnTo));
  }

  const { booking, error } = await getBookingById(bookingId, user.id);
  if (error || !booking) notFound();

  const isCustomer = booking.customer_id === user.id;
  const commercialLaundry = isCommercialLaundryBooking(booking.metadata);
  const status = getRequestState(booking.status, isCustomer);
  const StatusIcon = status.icon;
  const serviceName = booking.service?.name ?? "Home service";
  const providerName = booking.provider?.business_name;
  const isDraft = booking.status === "draft";
  const submittedAt = isDraft ? null : formatRequestDate(booking.requested_at);
  const scheduledAt = formatRequestDate(booking.scheduled_start);
  const hasConfirmedTime = booking.status === "scheduled";
  const isRequestStage = [
    "draft",
    "submitted",
    "provider_viewed",
    "quote_pending",
    "quote_sent",
  ].includes(booking.status);
  const timing = hasConfirmedTime
    ? scheduledAt
    : isRequestStage && !commercialLaundry
      ? booking.booking_flow_type === "emergency"
        ? "Urgent request"
        : booking.metadata?.is_flexible
          ? "Flexible"
          : scheduledAt
      : null;
  const awaitingCommercialQuote = commercialLaundry && isCustomer &&
    (booking.status === "submitted" || booking.status === "provider_viewed" || booking.status === "quote_pending");
  const canReviewQuote = isCustomer && booking.status === "quote_sent";
  const bookingPath = isCustomer
    ? "/dashboard/bookings/" + booking.id
    : "/dashboard/provider/jobs/" + booking.id;

  return (
    <div className={`${homeFont.variable} ${homeStyles.home}`}>
      <a className={homeStyles.skipLink} href="#request-receipt">
        Skip to request details
      </a>
      <HomeNavbar activePage="services" showBookings />
      <main id="request-receipt" tabIndex={-1} className={styles.wrap}>
        <article className={styles.receipt} aria-labelledby="request-title">
          <header className={styles.intro}>
            <h1 id="request-title">
              <ReceiptText size={25} strokeWidth={1.6} aria-hidden="true" />
              {isDraft ? "Booking request" : "Request receipt"}
            </h1>
            <p className={styles.status}>
              <StatusIcon size={18} strokeWidth={1.8} aria-hidden="true" />
              {status.label}
            </p>
          </header>

          <dl className={styles.details} aria-label="Request details">
            <div>
              <dt>Service</dt>
              <dd>{serviceName}</dd>
            </div>
            {providerName && (
              <div>
                <dt>Provider</dt>
                <dd>{providerName}</dd>
              </div>
            )}
            <div>
              <dt>Reference</dt>
              <dd className={styles.reference}>
                {booking.id.slice(0, 8).toUpperCase()}
              </dd>
            </div>
            {timing && (
              <div>
                <dt>
                  {hasConfirmedTime ? "Scheduled for" : "Preferred timing"}
                </dt>
                <dd>{timing}</dd>
              </div>
            )}
            {submittedAt && (
              <div>
                <dt>Sent</dt>
                <dd>{submittedAt}</dd>
              </div>
            )}
          </dl>

          <p className={styles.note}>
            {awaitingCommercialQuote
              ? "Your first-batch request was sent. The provider will send a quote for you to review before you confirm."
              : status.note}
          </p>
          <div className={styles.actions}>
            <Link
              href={canReviewQuote ? bookingPath + "/quote" : bookingPath}
              className={styles.primary}
            >
              {canReviewQuote
                ? "Review quote"
                : isCustomer
                  ? "View booking"
                  : "View job"}
            </Link>
            <Link
              href={
                isCustomer ? "/dashboard/bookings" : "/dashboard/provider/jobs"
              }
              className={styles.textLink}
            >
              {isCustomer ? "All bookings" : "All jobs"}
            </Link>
            {isCustomer && booking.metadata?.weekly_household_laundry === true && (
              <Link href={weeklyLaundryPath} className={styles.textLink}>Manage weekly laundry</Link>
            )}
          </div>
        </article>
      </main>
    </div>
  );
}
