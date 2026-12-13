import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { WeeklyLaundryVisitDetails } from "@/components/booking/WeeklyLaundryVisitDetails";
import { homeFont } from "@/components/landing/home-font";
import { getCachedUser, getProviderWithProfile } from "@/lib/cache/queries";
import { QUOTABLE_BOOKING_STATUSES } from "@/lib/constants/booking";
import { getBookingWithQuotes } from "@/lib/services/bookings";
import { readWeeklyLaundryBooking } from "@/lib/services/weekly-laundry";
import jobStyles from "../job-detail.module.css";
import { QuoteForm } from "./QuoteForm";
import styles from "./quote-compose.module.css";

export const metadata: Metadata = {
  title: "Send a quote | MitaSafi",
  robots: { index: false, follow: false },
};

export default async function ProviderQuotePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: bookingId } = await params;
  const jobPath = `/dashboard/provider/jobs/${bookingId}`;
  const { user, error: authError } = await getCachedUser();
  if (authError || !user) {
    redirect(`/login?redirectTo=${encodeURIComponent(jobPath + "/quote")}`);
  }

  const { data: providerData } = await getProviderWithProfile(user.id);
  if (!providerData?.hasProviderRole) redirect("/dashboard");

  const { booking, error } = await getBookingWithQuotes(bookingId, user.id);
  const { provider } = providerData;
  if (error || !booking || booking.provider_id !== provider.id) notFound();
  if (provider.account_status === "suspended") redirect(jobPath);
  if (!QUOTABLE_BOOKING_STATUSES.includes(booking.status)) redirect(jobPath);
  const weeklyLaundry = booking.metadata?.weekly_household_laundry === true;
  const weeklyVisit = weeklyLaundry
    ? await readWeeklyLaundryBooking(user.id, booking.id)
    : null;

  const quote = booking.quotes?.find((item) => !item.superseded_at);
  const isRevision =
    booking.status === "quote_rejected" ||
    quote?.status === "rejected" ||
    (quote?.revision_count ?? 0) > 0;
  const initialData = quote
    ? {
        quotedPrice: quote.quoted_price,
        breakdown: Array.isArray(quote.breakdown) ? quote.breakdown : [],
        description: quote.description ?? "",
        validityDays: quote.validity_days,
      }
    : undefined;

  return (
    <article
      className={`${homeFont.variable} ${jobStyles.page} ${styles.page}`}
      aria-labelledby="provider-quote-title"
    >
      <header className={jobStyles.heading}>
        <Link href={jobPath} className={jobStyles.back}>
          <ArrowLeft size={17} aria-hidden="true" /> Job details
        </Link>
        <h1 id="provider-quote-title">
          {isRevision ? "Revise quote" : "Send a quote"}
        </h1>
        <p className={styles.context}>
          <strong>{booking.service?.name || "Home service"}</strong>
          {booking.metadata?.location_summary && (
            <span>{booking.metadata.location_summary}</span>
          )}
        </p>
      </header>

      {weeklyVisit ? (
        <WeeklyLaundryVisitDetails
          visit={weeklyVisit}
          className={styles.notes}
        />
      ) : weeklyLaundry ? (
        <p role="status">
          Couldn’t load the requested weekly laundry details. Reload to try
          again.
        </p>
      ) : null}
      {(booking.customer_notes || quote?.customer_response) && (
        <dl className={styles.notes}>
          {booking.customer_notes && (
            <div>
              <dt>Customer request</dt>
              <dd>{booking.customer_notes}</dd>
            </div>
          )}
          {quote?.customer_response && (
            <div>
              <dt>Feedback on the last quote</dt>
              <dd>{quote.customer_response}</dd>
            </div>
          )}
        </dl>
      )}
      <QuoteForm
        key={bookingId}
        bookingId={bookingId}
        initialData={initialData}
        isRevision={isRevision}
      />
    </article>
  );
}
