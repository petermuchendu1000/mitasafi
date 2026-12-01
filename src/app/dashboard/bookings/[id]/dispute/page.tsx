import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { DisputeForm } from "@/components/booking/DisputeForm";
import { DisputeStatusView } from "@/components/booking/DisputeStatus";
import styles from "@/components/booking/dispute.module.css";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import { DISPUTABLE_BOOKING_STATUSES } from "@/lib/constants/booking";
import { getBookingById } from "@/lib/services/bookings";
import { createClient } from "@/lib/supabase/server";
import { getDisputeForBooking } from "./actions";

export const metadata: Metadata = {
  title: "Booking issue | MitaSafi",
  robots: { index: false, follow: false },
};

export default async function DisputePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: bookingId } = await params;
  const bookingPath = `/dashboard/bookings/${bookingId}`;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(
      `/login?redirectTo=${encodeURIComponent(bookingPath + "/dispute")}`,
    );
  }

  const { booking, error } = await getBookingById(bookingId, user.id);
  if (error || !booking) notFound();

  const {
    dispute,
    photos,
    error: issueError,
  } = await getDisputeForBooking(bookingId);
  const canReport =
    booking.customer_id === user.id &&
    DISPUTABLE_BOOKING_STATUSES.includes(booking.status);
  if (!dispute && !canReport && booking.status !== "disputed") {
    redirect(bookingPath);
  }

  const unavailable = issueError || (!dispute && !canReport);

  return (
    <div className={`${homeFont.variable} ${homeStyles.home}`}>
      <a href="#booking-issue" className={homeStyles.skipLink}>
        Skip to booking issue
      </a>
      <HomeNavbar showBookings />
      <main id="booking-issue" tabIndex={-1} className={styles.wrap}>
        <header className={styles.heading}>
          <Link href={bookingPath} className={styles.back}>
            <ArrowLeft size={17} aria-hidden="true" /> Back to booking
          </Link>
          <h1>
            {unavailable
              ? "Booking issue"
              : dispute
                ? "Track your issue"
                : "Report an issue"}
          </h1>
          {!dispute && !unavailable && (
            <p>Tell us what happened and how we can help.</p>
          )}
        </header>

        <div className={styles.booking}>
          <p>{booking.service?.name || "Home service"}</p>
          {booking.provider?.business_name && (
            <p>{booking.provider.business_name}</p>
          )}
        </div>

        {unavailable ? (
          <section className={styles.result}>
            <h2>Issue status unavailable</h2>
            <p>Reload this page to check for an existing report.</p>
          </section>
        ) : (
          <DisputeForm
            key={bookingId}
            bookingId={bookingId}
            statusContent={
              dispute ? (
                <DisputeStatusView dispute={dispute} photos={photos} />
              ) : null
            }
          />
        )}
      </main>
    </div>
  );
}
