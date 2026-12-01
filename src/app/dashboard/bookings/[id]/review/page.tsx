import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ReviewForm } from "@/components/booking/ReviewForm";
import styles from "@/components/booking/review.module.css";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import { REVIEWABLE_BOOKING_STATUSES } from "@/lib/constants/booking";
import { getBookingById } from "@/lib/services/bookings";
import { getReviewForBooking } from "@/lib/services/reviews";
import { createClient } from "@/lib/supabase/server";

interface PageProps {
  params: Promise<{ id: string }>;
}

export const metadata: Metadata = {
  title: "Leave a review | MitaSafi",
  robots: { index: false, follow: false },
};

export default async function ReviewPage({ params }: PageProps) {
  const { id: bookingId } = await params;
  const bookingPath = `/dashboard/bookings/${bookingId}`;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    redirect(
      `/login?redirectTo=${encodeURIComponent(bookingPath + "/review")}`,
    );

  const { booking, error } = await getBookingById(bookingId, user.id);
  if (error || !booking || booking.customer_id !== user.id) notFound();

  const { review, error: reviewError } = await getReviewForBooking(bookingId);
  const canReview =
    REVIEWABLE_BOOKING_STATUSES.includes(booking.status) &&
    Boolean(booking.provider_id);
  const title = review ? "Your review" : "Leave a review";

  return (
    <div className={`${homeFont.variable} ${homeStyles.home}`}>
      <a href="#service-review" className={homeStyles.skipLink}>
        Skip to review
      </a>
      <HomeNavbar showBookings />
      <main id="service-review" tabIndex={-1} className={styles.wrap}>
        <header className={styles.heading}>
          <Link href={bookingPath} className={styles.back}>
            <ArrowLeft size={17} aria-hidden="true" /> Back to booking
          </Link>
          <h1>{title}</h1>
          <p className={styles.service}>
            {booking.service?.name || "Home service"}
          </p>
          {booking.provider?.business_name && (
            <p>{booking.provider.business_name}</p>
          )}
        </header>

        {review || (canReview && !reviewError) ? (
          <ReviewForm
            key={bookingId}
            bookingId={bookingId}
            existingReview={
              review
                ? {
                    rating: review.rating,
                    title: review.title,
                    review_text: review.review_text,
                  }
                : null
            }
          />
        ) : (
          <section className={styles.result} aria-labelledby="review-state">
            <h2 id="review-state">
              {reviewError ? "Review status unavailable" : "Review unavailable"}
            </h2>
            <p>
              {reviewError
                ? "Reload this page to check whether your review has already been submitted."
                : !booking.provider_id
                  ? "This booking needs an assigned provider before you can review it."
                  : "You can leave a review after confirming the job is complete."}
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
