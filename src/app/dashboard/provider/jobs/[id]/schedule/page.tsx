import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { formatVisitDateTime, getVisitFields } from "@/lib/booking-time";
import { getCachedProviderId, getCachedUser } from "@/lib/cache/queries";
import { SCHEDULABLE_JOB_STATUSES } from "@/lib/constants/booking";
import { getBookingById } from "@/lib/services/bookings";
import jobStyles from "../job-detail.module.css";
import { ScheduleJobForm } from "./ScheduleJobForm";
import styles from "./schedule-visit.module.css";

interface PageProps {
  params: Promise<{ id: string }>;
}

export const metadata: Metadata = {
  title: "Schedule visit | MitaSafi",
  robots: { index: false, follow: false },
};

export default async function ScheduleJobPage({ params }: PageProps) {
  const { id: bookingId } = await params;
  const jobPath = `/dashboard/provider/jobs/${bookingId}`;
  const { user, error: authError } = await getCachedUser();
  if (authError || !user) {
    redirect(`/login?redirectTo=${encodeURIComponent(jobPath + "/schedule")}`);
  }

  const { providerId, error: providerError } = await getCachedProviderId();
  if (providerError || !providerId) redirect("/dashboard");

  const { booking, error } = await getBookingById(bookingId, user.id);
  if (error || !booking || booking.provider_id !== providerId) notFound();
  if (!SCHEDULABLE_JOB_STATUSES.includes(booking.status)) redirect(jobPath);

  const firstVisit = booking.status === "confirmed";
  const preferred = booking.scheduled_start;
  const preferredTime = formatVisitDateTime(preferred);
  const flexible = booking.metadata?.is_flexible === true;
  const urgent = booking.booking_flow_type === "emergency";
  const now = new Date();
  const hasPreviousVisit = booking.status_history?.some(
    (entry) => entry.to_status === "scheduled",
  );
  let timing: { label: string; value: string } | undefined;
  let suggested: { date: string; time: string } | undefined;

  if (firstVisit && urgent) {
    timing = { label: "Requested timing", value: "As soon as possible" };
  } else if (firstVisit && flexible) {
    timing = { label: "Requested timing", value: "Flexible" };
  } else if (firstVisit && preferred && preferredTime) {
    timing = { label: "Customer’s preferred time", value: preferredTime };
    const preferredDate = new Date(preferred);
    if (preferredDate > now) suggested = getVisitFields(preferredDate);
  } else if (hasPreviousVisit && preferredTime) {
    timing = { label: "Previous visit", value: preferredTime };
  }

  return (
    <article
      className={`${homeFont.variable} ${jobStyles.page} ${styles.page}`}
      aria-labelledby="schedule-visit-title"
    >
      <header className={jobStyles.heading}>
        <Link href={jobPath} className={jobStyles.back}>
          <ArrowLeft size={16} aria-hidden="true" /> Job details
        </Link>
        <h1 id="schedule-visit-title">
          {firstVisit ? "Schedule visit" : "Schedule another visit"}
        </h1>
        <p className={styles.jobContext}>
          <strong>{booking.service?.name || "Home service"}</strong>
          {booking.metadata?.location_summary && (
            <span>{booking.metadata.location_summary}</span>
          )}
        </p>
      </header>

      <ScheduleJobForm
        bookingId={booking.id}
        expectedUpdatedAt={booking.updated_at ?? null}
        today={getVisitFields(now).date}
        timing={timing}
        suggested={suggested}
      />
    </article>
  );
}
