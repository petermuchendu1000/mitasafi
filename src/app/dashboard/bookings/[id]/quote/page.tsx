import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, CalendarDays } from "lucide-react";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import { getBookingById } from "@/lib/services/bookings";
import {
  getActiveQuoteForBooking,
  markQuoteAsViewed,
} from "@/lib/services/quotes";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { BookingStatus, QuoteStatus } from "@/types/bookings";
import { QuoteActions } from "./QuoteActions";
import styles from "./quote-review.module.css";

interface PageProps {
  params: Promise<{ id: string }>;
}

export const metadata: Metadata = {
  title: "Service quote | MitaSafi",
  robots: { index: false, follow: false },
};

const viewableStatuses: BookingStatus[] = [
  "quote_sent",
  "quote_accepted",
  "quote_rejected",
  "confirmed",
];
const dateFormat = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi",
  day: "numeric",
  month: "short",
  year: "numeric",
});
const amountFormat = new Intl.NumberFormat("en-KE", {
  maximumFractionDigits: 2,
});

function hasExpired(validUntil: Date | null) {
  return validUntil !== null && validUntil.getTime() <= Date.now();
}

function getOutcome(booking: BookingStatus, quote: QuoteStatus) {
  if (booking === "confirmed") {
    return {
      title: "Booking confirmed",
      note: "Open your booking to see the latest visit details.",
    };
  }
  if (booking === "quote_accepted" || quote === "accepted") {
    return {
      title: "Quote accepted",
      note: "The provider still needs to confirm the booking.",
    };
  }
  if (booking === "quote_sent" && quote === "rejected") {
    return {
      title: "Decline pending",
      note: "The customer still needs to finish declining the quote.",
    };
  }
  if (booking === "quote_rejected" || quote === "rejected") {
    return {
      title: "Quote declined",
      note: "The provider can send a revised quote. Check your booking for updates.",
    };
  }
  if (quote === "expired") {
    return {
      title: "Quote expired",
      note: "Contact the provider through your booking for an updated price.",
    };
  }
  return {
    title: "Quote details",
    note: "Open the booking for the latest updates.",
  };
}

export default async function CustomerQuotePage({ params }: PageProps) {
  const { id: bookingId } = await params;
  const bookingPath = `/dashboard/bookings/${bookingId}`;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user)
    redirect(`/login?redirectTo=${encodeURIComponent(bookingPath + "/quote")}`);

  const { booking, error } = await getBookingById(bookingId, user.id);
  if (error || !booking) notFound();
  if (!viewableStatuses.includes(booking.status)) redirect(bookingPath);

  const { quote, error: quoteError } =
    await getActiveQuoteForBooking(bookingId);
  if (quoteError || !quote) redirect(bookingPath);
  const offerVersion = quote.offer_version ?? quote.id;
  const quoteRevision = quote.revision_count ?? 0;

  const isAwaitingCustomerResponse =
    booking.customer_id === user.id && booking.status === "quote_sent";
  const canRespond =
    isAwaitingCustomerResponse &&
    (quote.status === "sent" || quote.status === "viewed");
  const canFinishDecline =
    isAwaitingCustomerResponse && quote.status === "rejected";
  if (canRespond && quote.status === "sent") {
    void markQuoteAsViewed(quote.id);
  }
  const validUntil = quote.valid_until ? new Date(quote.valid_until) : null;
  const hasValidDate = validUntil && Number.isFinite(validUntil.getTime());
  const quoteExpired = hasExpired(validUntil);
  let acceptBlocked = false;
  if (canRespond && !quoteExpired) {
    const { data: provider } = booking.provider_id
      ? await createAdminClient()
          .from("service_providers")
          .select("account_status")
          .eq("id", booking.provider_id)
          .maybeSingle()
      : { data: null };
    acceptBlocked = !provider || provider.account_status === "suspended";
  }

  const serviceName = booking.service?.name || "Home service";
  const providerName = booking.provider?.business_name;
  const amount = (value: number) =>
    `${quote.currency || booking.currency || "KES"} ${amountFormat.format(value)}`;
  const total = amount(quote.quoted_price);
  const breakdown = Array.isArray(quote.breakdown) ? quote.breakdown : [];
  const description = quote.description?.trim();
  const outcome = getOutcome(booking.status, quote.status);

  return (
    <div className={`${homeFont.variable} ${homeStyles.home}`}>
      <a href="#service-quote" className={homeStyles.skipLink}>
        Skip to quote
      </a>
      <HomeNavbar showBookings />

      <main id="service-quote" tabIndex={-1} className={styles.wrap}>
        <header className={styles.heading}>
          <Link href={bookingPath} className={styles.back}>
            <ArrowLeft size={17} aria-hidden="true" />
            Back to booking
          </Link>
          <h1>{canRespond ? "Review quote" : "Service quote"}</h1>
          <p className={styles.service}>{serviceName}</p>
          {providerName && (
            <p className={styles.provider}>From {providerName}</p>
          )}
        </header>

        <section className={styles.summary} aria-labelledby="quote-total">
          <div>
            <h2 id="quote-total">Total quoted</h2>
            <p className={styles.total}>{total}</p>
          </div>
          <div className={styles.quoteMeta}>
            {quoteRevision > 0 && (
              <p>Revised quote · Version {quoteRevision + 1}</p>
            )}
            {hasValidDate && (
              <p>
                <CalendarDays size={17} aria-hidden="true" />
                <span>
                  Valid until{" "}
                  <time dateTime={quote.valid_until ?? undefined}>
                    {dateFormat.format(validUntil)}
                  </time>
                </span>
              </p>
            )}
          </div>
        </section>

        <div className={styles.layout}>
          <section className={styles.scope} aria-labelledby="quote-scope">
            <h2 id="quote-scope">What’s included</h2>
            {description && <p className={styles.description}>{description}</p>}
            {breakdown.length > 0 && (
              <dl className={styles.breakdown}>
                {breakdown.map((item, index) => (
                  <div key={index} className={styles.lineItem}>
                    <dt>
                      <span>
                        {item.label}
                        {(item.quantity ?? 1) > 1 && (
                          <small> × {item.quantity}</small>
                        )}
                      </span>
                      {item.note && (
                        <span className={styles.itemNote}>{item.note}</span>
                      )}
                    </dt>
                    <dd>{amount(item.amount * (item.quantity ?? 1))}</dd>
                  </div>
                ))}
              </dl>
            )}
            {!description && breakdown.length === 0 && (
              <p className={styles.description}>
                The provider shared a total price. You can ask for a breakdown
                in your booking.
              </p>
            )}
          </section>

          {canRespond || canFinishDecline ? (
            <QuoteActions
              key={`${offerVersion}:${quoteRevision}`}
              bookingId={bookingId}
              quoteId={quote.id}
              offerVersion={offerVersion}
              quoteRevision={quoteRevision}
              total={total}
              acceptBlocked={acceptBlocked}
              quoteExpired={quoteExpired}
              declineNeedsCompletion={canFinishDecline}
            />
          ) : (
            <section
              className={styles.response}
              aria-labelledby="quote-outcome"
            >
              <h2 id="quote-outcome">{outcome.title}</h2>
              <p>{outcome.note}</p>
              <Link className={styles.secondaryButton} href={bookingPath}>
                View booking
              </Link>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
