import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, MapPin } from "lucide-react";
import { formatVisitTime, getVisitFields } from "@/lib/booking-time";
import { getBookingStatusConfig } from "@/lib/constants/booking";
import type { CalendarBooking } from "@/lib/services/bookings";
import styles from "./calendar.module.css";

const calendarPath = "/dashboard/provider/calendar";
const dateLabel = new Intl.DateTimeFormat("en-KE", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const agendaTitle = new Intl.DateTimeFormat("en-KE", {
  weekday: "long",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const weekday = new Intl.DateTimeFormat("en-KE", {
  weekday: "short",
  timeZone: "UTC",
});

function asDate(day: string) {
  return new Date(`${day}T00:00:00Z`);
}

function calendarHref(week?: string, day?: string) {
  const search = new URLSearchParams();
  if (week) search.set("week", week);
  if (day) search.set("day", day);
  return search.size ? `${calendarPath}?${search}` : calendarPath;
}

function VisitRow({
  booking,
  start,
  day,
}: {
  booking: CalendarBooking;
  start: Date;
  day: string;
}) {
  const service = booking.service?.name || "Home service";
  const label =
    booking.status === "confirmed"
      ? "Preferred time"
      : booking.status === "scheduled"
        ? "Scheduled"
        : getBookingStatusConfig(booking.status).label;
  const end = booking.scheduled_end ? new Date(booking.scheduled_end) : null;
  const endDay = end && end > start ? getVisitFields(end).date : null;

  return (
    <li>
      <Link
        href={`/dashboard/provider/jobs/${booking.id}`}
        prefetch={false}
        className={styles.visit}
      >
        <div className={styles.slot}>
          <time dateTime={booking.scheduled_start}>
            {formatVisitTime(start)}
          </time>
          {booking.status !== "confirmed" && endDay && end && (
            <span>
              to{" "}
              <time dateTime={booking.scheduled_end ?? undefined}>
                {endDay !== day && `${agendaTitle.format(asDate(endDay))}, `}
                {formatVisitTime(end)}
              </time>
            </span>
          )}
        </div>
        <div className={styles.visitDetails}>
          <p className={styles.service}>{service}</p>
          <p className={styles.status}>{label}</p>
          {booking.metadata?.location_summary && (
            <p className={styles.location}>
              <MapPin size={15} aria-hidden="true" />
              {booking.metadata.location_summary}
            </p>
          )}
        </div>
        <ChevronRight
          size={18}
          className={styles.arrow}
          strokeWidth={1.7}
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}

export function CalendarView({
  bookings,
  days,
  prevWeek,
  nextWeek,
  today,
  selectedDay,
}: {
  bookings: CalendarBooking[] | null;
  days: string[];
  prevWeek: string;
  nextWeek: string;
  today: string;
  selectedDay?: string;
}) {
  const weekStart = days[0];
  const fullWeek = calendarHref(weekStart);
  const weekLabel = dateLabel.formatRange(asDate(weekStart), asDate(days[6]));
  const visitsByDay = new Map<
    string,
    { booking: CalendarBooking; start: Date }[]
  >(days.map((day) => [day, []]));
  for (const booking of bookings ?? []) {
    if (
      booking.status === "confirmed" &&
      (booking.metadata?.is_flexible ||
        booking.booking_flow_type === "emergency")
    )
      continue;
    const start = new Date(booking.scheduled_start);
    if (!Number.isFinite(start.getTime())) continue;
    visitsByDay.get(getVisitFields(start).date)?.push({ booking, start });
  }
  const agendaDays = selectedDay
    ? [selectedDay]
    : days.filter((day) => visitsByDay.get(day)?.length);
  const hasVisits = agendaDays.some((day) => visitsByDay.get(day)?.length);

  return (
    <>
      <section className={styles.week} aria-labelledby="calendar-week">
        <div className={styles.weekHeading}>
          <div>
            <h2 id="calendar-week">{weekLabel}</h2>
            <p>East Africa Time</p>
          </div>
          <nav aria-label="Calendar weeks" className={styles.weekNav}>
            <Link href={calendarHref(prevWeek)} aria-label="Previous week">
              <ChevronLeft size={20} aria-hidden="true" />
            </Link>
            <Link href={calendarHref(undefined, today)}>Today</Link>
            <Link href={calendarHref(nextWeek)} aria-label="Next week">
              <ChevronRight size={20} aria-hidden="true" />
            </Link>
          </nav>
        </div>
        <nav aria-label="Days of the week">
          <ul className={styles.days}>
            {days.map((day) => {
              const date = asDate(day);
              const count = visitsByDay.get(day)?.length ?? 0;
              const label = count
                ? `${count} ${count === 1 ? "entry" : "entries"}`
                : "No entries";
              return (
                <li key={day}>
                  <Link
                    href={calendarHref(weekStart, day)}
                    aria-current={
                      day === selectedDay
                        ? "page"
                        : day === today
                          ? "date"
                          : undefined
                    }
                    data-today={day === today}
                    aria-label={`${agendaTitle.format(date)}${day === today ? ", today" : ""}${bookings ? `, ${label}` : ""}`}
                  >
                    <span>{weekday.format(date)}</span>
                    <strong>{date.getUTCDate()}</strong>
                    {count > 0 && (
                      <span className={styles.dot} aria-hidden="true" />
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </section>

      <section className={styles.agenda} aria-labelledby="calendar-agenda">
        <header className={styles.agendaHeading}>
          <h2 id="calendar-agenda">
            {selectedDay
              ? agendaTitle.format(asDate(selectedDay))
              : "Week agenda"}
          </h2>
          {selectedDay && (
            <Link className={styles.textLink} href={fullWeek}>
              Full week
            </Link>
          )}
        </header>

        {!bookings ? (
          <div className={styles.empty}>
            <h3>Calendar unavailable</h3>
            <p>Try again to load your visits.</p>
            <a
              className={styles.textLink}
              href={calendarHref(weekStart, selectedDay)}
            >
              Reload calendar
            </a>
          </div>
        ) : !hasVisits ? (
          <div className={styles.empty}>
            <CalendarDays size={24} strokeWidth={1.6} aria-hidden="true" />
            <h3>
              {selectedDay ? "No visits on this day" : "No visits this week"}
            </h3>
            <Link
              className={styles.textLink}
              href="/dashboard/provider/jobs?tab=active"
            >
              View active jobs
            </Link>
          </div>
        ) : (
          agendaDays.map((day) => (
            <section
              key={day}
              className={styles.agendaDay}
              aria-label={agendaTitle.format(asDate(day))}
            >
              {!selectedDay && (
                <h3>
                  {agendaTitle.format(asDate(day))}
                  {day === today && <span>Today</span>}
                </h3>
              )}
              <ul>
                {visitsByDay.get(day)?.map(({ booking, start }) => (
                  <VisitRow
                    key={booking.id}
                    booking={booking}
                    start={start}
                    day={day}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
      </section>
    </>
  );
}
