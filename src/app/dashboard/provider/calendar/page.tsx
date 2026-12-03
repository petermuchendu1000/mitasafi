import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { getVisitFields, parseVisitTime } from "@/lib/booking-time";
import { getCachedProviderId, getCachedUser } from "@/lib/cache/queries";
import { getProviderScheduledBookings } from "@/lib/services/bookings";
import headerStyles from "../jobs/[id]/job-detail.module.css";
import { CalendarView } from "./CalendarView";
import styles from "./calendar.module.css";

export const metadata: Metadata = {
  title: "Calendar | Provider dashboard | MitaSafi",
  robots: { index: false, follow: false },
};

function shiftDate(date: string, days: number) {
  // These UTC values represent date labels. The query below converts them to EAT.
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function mondayFor(date: string) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return shiftDate(date, -((day + 6) % 7));
}

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string | string[]; day?: string | string[] }>;
}) {
  const { week, day } = await searchParams;

  const { user, error: authError } = await getCachedUser();
  if (authError || !user)
    redirect("/login?redirectTo=%2Fdashboard%2Fprovider%2Fcalendar");
  const { providerId, error: providerError } = await getCachedProviderId();
  if (providerError || !providerId) redirect("/dashboard");

  const now = new Date();
  const today = getVisitFields(now).date;
  const requestedWeek =
    typeof week === "string" &&
    week < "9999-12-20" &&
    parseVisitTime(week, "00:00")
      ? week
      : today;
  const weekStart = mondayFor(requestedWeek);
  const prevWeek = shiftDate(weekStart, -7);
  const nextWeek = shiftDate(weekStart, 7);
  const days = Array.from({ length: 7 }, (_, index) =>
    shiftDate(weekStart, index),
  );
  const selectedDay =
    typeof day === "string" && days.includes(day) ? day : undefined;

  const start = parseVisitTime(weekStart, "00:00")!;
  const end = parseVisitTime(nextWeek, "00:00")!;
  const { bookings, error } = await getProviderScheduledBookings(
    providerId,
    start.toISOString(),
    end.toISOString(),
  );

  return (
    <article
      className={`${homeFont.variable} ${headerStyles.page} ${styles.page}`}
      aria-labelledby="provider-calendar"
    >
      <header className={headerStyles.heading}>
        <Link href="/dashboard/provider/jobs" className={headerStyles.back}>
          <ArrowLeft size={17} aria-hidden="true" /> Jobs
        </Link>
        <h1 id="provider-calendar">Calendar</h1>
      </header>

      <CalendarView
        bookings={error ? null : bookings}
        days={days}
        prevWeek={prevWeek}
        nextWeek={nextWeek}
        today={today}
        selectedDay={selectedDay}
      />
    </article>
  );
}
