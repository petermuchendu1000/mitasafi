import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { BookingChat } from "@/components/booking/BookingChat";
import { CommercialLaundryRequestDetails } from "@/components/booking/CommercialLaundryRequestDetails";
import { DisputeStatusView } from "@/components/booking/DisputeStatus";
import { JobPhotos } from "@/components/booking/JobPhotos";
import { StatusTimeline } from "@/components/booking/StatusTimeline";
import { WeeklyLaundryVisitDetails } from "@/components/booking/WeeklyLaundryVisitDetails";
import { homeFont } from "@/components/landing/home-font";
import { getCachedUser, getProviderWithProfile } from "@/lib/cache/queries";
import {
  DISPUTABLE_BOOKING_STATUSES,
  getBookingStatusConfig,
} from "@/lib/constants/booking";
import { getBookingWithQuotes } from "@/lib/services/bookings";
import {
  getCommercialLaundryRequestForBooking,
  isCommercialLaundryBooking,
} from "@/lib/services/commercial-laundry";
import { readWeeklyLaundryBooking } from "@/lib/services/weekly-laundry";
import { createAdminClient } from "@/lib/supabase/admin";
import type { BookingQuote, BookingStatus } from "@/types/bookings";
import { getDisputeForBooking } from "@/app/dashboard/bookings/[id]/dispute/actions";
import { JobActionButtons, type JobAcceptanceGate } from "./JobActionButtons";
import styles from "./job-detail.module.css";

interface PageProps {
  params: Promise<{ id: string }>;
}

export const metadata: Metadata = {
  title: "Job details | MitaSafi",
  robots: { index: false, follow: false },
};

const date = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});
const time = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
const number = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 });

function formatDateTime(iso: string | null) {
  if (!iso) return null;
  const value = new Date(iso);
  if (Number.isNaN(value.getTime())) return null;
  return `${date.format(value)}, ${time.format(value).replace(/\s+/g, "\u00a0")}\u00a0EAT`;
}

const overview: Partial<
  Record<BookingStatus, { title: string; note: string }>
> = {
  submitted: {
    title: "New request",
    note: "Check the requested timing and scope before you respond.",
  },
  provider_viewed: {
    title: "Request ready for your reply",
    note: "Check the requested timing and scope before you respond.",
  },
  quote_pending: {
    title: "Quote in progress",
    note: "Finish the quote so the customer can review it.",
  },
  quote_sent: {
    title: "Waiting for the customer",
    note: "The customer can accept, decline, or message you about the quote.",
  },
  quote_accepted: {
    title: "Customer accepted your quote",
    note: "Once you confirm, you can set a time for the visit.",
  },
  quote_rejected: {
    title: "Customer declined the quote",
    note: "Check their feedback before sending a revision.",
  },
  confirmed: {
    title: "Booking confirmed",
    note: "Choose a visit time and share it with the customer.",
  },
  scheduled: {
    title: "Visit scheduled",
    note: "Check the visit details. Start the job when you arrive.",
  },
  in_progress: {
    title: "Job in progress",
    note: "Mark the job complete when the work is done.",
  },
  completed: {
    title: "Work marked complete",
    note: "The customer still needs to confirm completion.",
  },
  cancelled_customer: {
    title: "Cancelled by customer",
    note: "The customer cancelled this booking.",
  },
  cancelled_provider: {
    title: "Booking cancelled",
    note: "You cancelled this booking.",
  },
};

const quoteStatus: Record<BookingQuote["status"], string> = {
  sent: "Sent",
  viewed: "Seen by customer",
  accepted: "Accepted",
  rejected: "Declined",
  expired: "Expired",
  superseded: "Replaced",
};

export default async function ProviderJobDetailPage({ params }: PageProps) {
  const { id: bookingId } = await params;
  const { user, error: authError } = await getCachedUser();
  if (authError || !user) {
    redirect(
      `/login?redirectTo=${encodeURIComponent(`/dashboard/provider/jobs/${bookingId}`)}`,
    );
  }

  const { data: providerData } = await getProviderWithProfile(user.id);
  if (!providerData?.hasProviderRole) redirect("/dashboard");
  const { provider } = providerData;

  const { booking, error } = await getBookingWithQuotes(bookingId, user.id);
  if (error || !booking || booking.provider_id !== provider.id) notFound();

  const accountStatus = provider.account_status;
  const active = provider.is_active && accountStatus === "active";
  const legacyVerification =
    accountStatus === "pending" ||
    accountStatus === "pending_verification" ||
    accountStatus === "rejected";
  let acceptanceGate: JobAcceptanceGate | null = null;
  if (!active && !legacyVerification) {
    acceptanceGate = "unavailable";
  } else if (
    provider.verification_review_status === "pending" ||
    accountStatus === "pending_verification"
  ) {
    acceptanceGate = "under-review";
  } else if (
    provider.verification_review_status === "rejected" ||
    accountStatus === "rejected"
  ) {
    acceptanceGate = "rejected";
  } else if (!provider.is_verified || !active) {
    acceptanceGate = "required";
  }

  if (booking.status === "submitted") {
    const admin = createAdminClient();
    void Promise.all([
      admin.rpc("set_config", {
        setting: "app.current_user_id",
        value: user.id,
      }),
      admin.rpc("set_config", {
        setting: "app.current_user_role",
        value: "provider",
      }),
    ])
      .then(() =>
        admin
          .from("bookings")
          .update({
            status: "provider_viewed",
            provider_viewed_at: new Date().toISOString(),
          })
          .eq("id", bookingId)
          .eq("status", "submitted"),
      )
      .then(({ error: updateError }) => {
        if (updateError)
          console.error(
            "[ProviderJobDetail] provider_viewed tracking failed:",
            updateError,
          );
      })
      .catch((trackingError: unknown) => {
        console.error(
          "[ProviderJobDetail] provider_viewed tracking error:",
          trackingError,
        );
      });
  }

  const { status, service, customer, metadata: details } = booking;
  const commercialLaundry = isCommercialLaundryBooking(details);
  const weeklyLaundry = details?.weekly_household_laundry === true;
  const requiresAcceptedQuote = commercialLaundry || weeklyLaundry;
  const [disputeResult, weeklyVisit, commercialRequest] = await Promise.all([
    status === "disputed" ||
    DISPUTABLE_BOOKING_STATUSES.includes(status) ||
    booking.status_history?.some((event) => event.to_status === "disputed")
      ? getDisputeForBooking(bookingId)
      : null,
    weeklyLaundry ? readWeeklyLaundryBooking(user.id, booking.id) : null,
    commercialLaundry
      ? getCommercialLaundryRequestForBooking(booking.id, user.id)
      : null,
  ]);
  const dispute = disputeResult?.dispute;
  const activeDispute =
    dispute?.status === "open" || dispute?.status === "investigating";
  const statusConfig = getBookingStatusConfig(status);
  const current = overview[status] ?? {
    title: statusConfig.label,
    note: statusConfig.description,
  };
  const awaitingFirstQuote =
    requiresAcceptedQuote &&
    (status === "submitted" || status === "provider_viewed");
  const quoteNote = commercialLaundry
    ? "Send a quote for the first batch. The customer needs to accept it before you can confirm."
    : "Send a quote for this visit so the customer can review it before you confirm.";
  const customerNotes =
    booking.customer_notes === commercialRequest?.description
      ? null
      : booking.customer_notes;
  const history = booking.status_history ?? [];
  const media = booking.media ?? [];
  const activeQuote = booking.quotes?.find((quote) => !quote.superseded_at);
  const lastActivity =
    history.at(-1)?.created_at ?? booking.requested_at ?? booking.created_at;
  const scheduled =
    status === "scheduled" ||
    (![
      "draft",
      "submitted",
      "provider_viewed",
      "quote_pending",
      "quote_sent",
      "quote_rejected",
      "quote_accepted",
      "confirmed",
    ].includes(status) &&
      history.some((entry) => entry.to_status === "scheduled"));
  const cancelled =
    status === "cancelled_customer" || status === "cancelled_provider";
  const timing = scheduled
    ? (formatDateTime(booking.scheduled_start) ?? "Time unavailable")
    : booking.booking_flow_type === "emergency"
      ? "Urgent request"
      : details?.is_flexible
        ? "Flexible"
        : (formatDateTime(booking.scheduled_start) ?? "To be arranged");
  const visitEnd = scheduled ? formatDateTime(booking.scheduled_end) : null;
  const agreedPrice =
    booking.agreed_price ??
    (status === "quote_accepted" ? activeQuote?.quoted_price : null);
  const price =
    agreedPrice ?? booking.quoted_price ?? activeQuote?.quoted_price;
  const currency = booking.currency || activeQuote?.currency || "KES";
  const requestedAt = booking.requested_at ?? booking.created_at;

  return (
    <article
      className={`${homeFont.variable} ${styles.page}`}
      aria-labelledby="job-title"
    >
      <header className={styles.heading}>
        <Link href="/dashboard/provider/jobs" className={styles.back}>
          <ArrowLeft size={16} aria-hidden="true" /> Jobs
        </Link>
        <h1 id="job-title">{service?.name || "Job details"}</h1>
        <p>
          {customer?.full_name && (
            <>
              {customer.full_name} <span aria-hidden="true">·</span>{" "}
            </>
          )}
          Job {booking.id.slice(0, 8).toUpperCase()}
        </p>
      </header>

      <div className={styles.layout}>
        <section className={styles.decision} aria-labelledby="job-status">
          <div className={styles.status}>
            <h2 id="job-status">{current.title}</h2>
            <p>
              {awaitingFirstQuote ? quoteNote : current.note}
            </p>
          </div>
          {weeklyVisit ? (
            <WeeklyLaundryVisitDetails
              visit={weeklyVisit}
              className={styles.facts}
            />
          ) : weeklyLaundry ? (
            <p className={styles.supporting} role="status">
              Couldn’t load the requested weekly laundry details. Reload to try
              again.
            </p>
          ) : null}
          {commercialRequest ? (
            <CommercialLaundryRequestDetails
              request={commercialRequest}
              site={details?.location_summary}
              className={styles.facts}
            />
          ) : commercialLaundry ? (
            <p className={styles.supporting} role="status">
              Couldn’t load the commercial laundry details. Reload to try again.
            </p>
          ) : null}
          <dl className={styles.facts}>
            {(!requiresAcceptedQuote || scheduled) && (
              <div>
                <dt>
                  {scheduled
                    ? cancelled
                      ? "Original visit time"
                      : "Scheduled for"
                    : "Preferred timing"}
                </dt>
                <dd>
                  {timing}
                  {visitEnd && (
                    <span className={styles.supporting}>Ends {visitEnd}</span>
                  )}
                </dd>
              </div>
            )}
            {!commercialRequest && details?.location_summary && (
              <div>
                <dt>{commercialLaundry ? "Business site" : "Location"}</dt>
                <dd>{details.location_summary}</dd>
              </div>
            )}
            {price != null && (
              <div>
                <dt>{agreedPrice != null ? "Agreed price" : "Quoted price"}</dt>
                <dd>
                  {currency} {number.format(price)}
                </dd>
              </div>
            )}
          </dl>
          {!activeDispute && (
            <JobActionButtons
              bookingId={booking.id}
              bookingStatus={status}
              hasActiveQuote={Boolean(activeQuote)}
              acceptanceGate={acceptanceGate}
              quotesUnavailable={accountStatus === "suspended"}
              requiresAcceptedQuote={requiresAcceptedQuote}
            />
          )}
        </section>

        <div className={styles.context}>
          {dispute ? (
            <DisputeStatusView
              dispute={dispute}
              photos={disputeResult?.photos}
            />
          ) : disputeResult?.error ? (
            <p className={styles.supporting} role="status">
              Couldn’t load issue updates. Reload to try again.
            </p>
          ) : null}
          <section className={styles.section} aria-labelledby="job-request">
            <h2 id="job-request">Request details</h2>
            {customerNotes && (
              <p className={styles.notes}>{customerNotes}</p>
            )}
            {requestedAt && (
              <p className={styles.supporting}>
                Requested{" "}
                <time dateTime={requestedAt}>
                  {formatDateTime(requestedAt)}
                </time>
              </p>
            )}
            {service?.description && (
              <details className={styles.disclosure}>
                <summary>
                  About the service <ChevronDown size={17} aria-hidden="true" />
                </summary>
                <p className={styles.notes}>{service.description}</p>
              </details>
            )}
            {activeQuote && <QuoteDetails quote={activeQuote} />}
          </section>

          {history.length > 0 && (
            <section className={styles.section} aria-labelledby="job-activity">
              <h2 id="job-activity">Activity</h2>
              {lastActivity && (
                <p className={styles.supporting}>
                  Last update{" "}
                  <time dateTime={lastActivity}>
                    {formatDateTime(lastActivity)}
                  </time>
                </p>
              )}
              <details className={styles.disclosure}>
                <summary>
                  View full history <ChevronDown size={17} aria-hidden="true" />
                </summary>
                <StatusTimeline
                  history={history}
                  currentStatus={status}
                  renderTimestamp={formatDateTime}
                />
              </details>
            </section>
          )}
        </div>

        <div className={styles.messages}>
          <section
            id="job-messages"
            tabIndex={-1}
            className={styles.chat}
            aria-label="Booking messages"
          >
            <BookingChat
              bookingId={booking.id}
              currentUserId={user.id}
              bookingStatus={status}
              otherPartyName={customer?.full_name || "Customer"}
              hasRecipient={true}
            />
          </section>
          <JobPhotos
            bookingId={booking.id}
            media={media}
            canUpload
            bookingStatus={status}
          />
        </div>
      </div>
    </article>
  );
}

function QuoteDetails({ quote }: { quote: BookingQuote }) {
  const breakdown = Array.isArray(quote.breakdown) ? quote.breakdown : [];
  const currency = quote.currency || "KES";
  const validUntil = formatDateTime(quote.valid_until);
  return (
    <details className={styles.disclosure}>
      <summary>
        {quote.revision_count > 0 ? "View revised quote" : "View quote"}{" "}
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      <div className={styles.quote}>
        <p className={styles.supporting}>
          {quoteStatus[quote.status]} · {currency}{" "}
          {number.format(quote.quoted_price)}
        </p>
        {quote.description && (
          <p className={styles.notes}>{quote.description}</p>
        )}
        {breakdown.length > 0 && (
          <dl className={styles.facts}>
            {breakdown.map((item, index) => (
              <div key={index}>
                <dt>
                  {item.label}
                  {(item.quantity ?? 1) > 1 && <> × {item.quantity}</>}
                  {item.note && (
                    <span className={styles.supporting}>{item.note}</span>
                  )}
                </dt>
                <dd>
                  {currency} {number.format(item.amount * (item.quantity ?? 1))}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {validUntil && (
          <p className={styles.supporting}>Valid until {validUntil}</p>
        )}
        {quote.customer_response && (
          <p className={styles.notes}>
            Customer feedback: {quote.customer_response}
          </p>
        )}
      </div>
    </details>
  );
}
