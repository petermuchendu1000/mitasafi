import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import { weeklyLaundryPath } from "@/lib/booking/weekly-laundry";
import { formatVisitDateTime } from "@/lib/booking-time";
import { getBookingStatusConfig } from "@/lib/constants/booking";
import { readWeeklyLaundryForCustomer, weeklyLaundryEnabled, type WeeklyLaundrySeries } from "@/lib/services/weekly-laundry";
import { createClient } from "@/lib/supabase/server";
import type { BookingStatus } from "@/types/bookings";
import { WeeklyLaundryControls } from "./WeeklyLaundryControls";
import styles from "./weekly-laundry.module.css";

export const metadata: Metadata = { title: "Weekly laundry | MitaSafi", robots: { index: false, follow: false } };

const labels: Record<WeeklyLaundrySeries["state"], string> = {
  waiting_for_first_visit: "Waiting for first booking confirmation",
  active: "Active",
  paused: "Paused",
  finished: "Finished",
};

const skipReasons: Record<string, string> = {
  paused: "Dates that passed while this series was paused were skipped.",
  first_visit_not_confirmed: "A later request was skipped because the first booking was still unconfirmed.",
  capacity_unavailable: "The provider had no availability for a pickup.",
  offer_unavailable: "The laundry service was unavailable for a pickup.",
  notice_elapsed: "There was too little time left to request a pickup.",
};

export default async function WeeklyLaundryPage() {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) {
    redirect("/login?redirectTo=" + encodeURIComponent(weeklyLaundryPath));
  }
  const series = await readWeeklyLaundryForCustomer(user.id);

  return (
    <div className={`${homeFont.variable} ${homeStyles.home}`}>
      <a href="#weekly-laundry" className={homeStyles.skipLink}>Skip to weekly laundry</a>
      <HomeNavbar showBookings />
      <main className={styles.wrap} id="weekly-laundry" tabIndex={-1}>
        <header className={styles.heading}>
          <Link href="/dashboard/bookings" className={styles.link}><ArrowLeft size={17} aria-hidden="true" /> My bookings</Link>
          <h1>Weekly laundry</h1>
          <p className={styles.hint}>Review the quote and payment for each visit from its booking.</p>
        </header>
        {!weeklyLaundryEnabled() && (
          <p className={styles.banner} role="status">Automatic weekly requests are currently paused across MitaSafi.</p>
        )}
        {series === null ? (
          <section className={styles.card} aria-labelledby="weekly-laundry-unavailable">
            <h2 id="weekly-laundry-unavailable">We couldn’t load your weekly laundry</h2>
            <a href={weeklyLaundryPath} className={styles.link}>Reload weekly laundry</a>
          </section>
        ) : series.length === 0 ? (
          <section className={styles.card} aria-labelledby="weekly-laundry-empty">
            <h2 id="weekly-laundry-empty">No weekly laundry requests yet</h2>
            <p className={styles.hint}>Choose weekly quote requests on a participating household laundry offer.</p>
            <Link href="/services" className={styles.link}>Find a service <ArrowRight size={16} aria-hidden="true" /></Link>
          </section>
        ) : (
          <div className={styles.series}>
            {series.map((item) => (
              <section key={item.series_id} className={styles.card} aria-labelledby={"series-" + item.series_id}>
                <header className={styles.cardHeader}>
                  <h2 id={"series-" + item.series_id}>{item.provider_name ?? "Your provider"}</h2>
                  <p className={styles.badge} data-state={item.state}>{labels[item.state]}</p>
                </header>
                <p>{item.generated_count} of {item.occurrence_count} visits requested
                  {item.skipped_count > 0 && " · " + item.skipped_count + " skipped"}
                </p>
                {item.state === "waiting_for_first_visit" && (
                  <p className={styles.hint}>Future requests start once the provider confirms the first booking.</p>
                )}
                {item.state === "paused" && (
                  <p className={styles.hint}>Dates that pass during the pause are skipped. Manage existing visits in each booking.</p>
                )}
                {item.state === "active" && item.next_pickup_at && (
                  <p className={styles.hint}>Next requested pickup <time dateTime={item.next_pickup_at}>{formatVisitDateTime(item.next_pickup_at)}</time></p>
                )}
                {item.last_skip_reason && Object.hasOwn(skipReasons, item.last_skip_reason) && (
                  <p className={styles.hint}>{skipReasons[item.last_skip_reason]}</p>
                )}
                <ol className={styles.occurrences} aria-label="Bookings in this series">
                  {item.occurrences.map((visit) => (
                    <li key={visit.booking_id}>
                      <Link className={styles.occurrence} href={"/dashboard/bookings/" + visit.booking_id}>
                        <span><strong>Visit {visit.occurrence}</strong>
                          <time dateTime={visit.pickup_start}>{formatVisitDateTime(visit.pickup_start)}</time></span>
                        <span>{getBookingStatusConfig(visit.status as BookingStatus).label}</span>
                        <ArrowRight size={16} aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ol>
                {item.state !== "finished" && <WeeklyLaundryControls seriesId={item.series_id} paused={item.state === "paused"} />}
              </section>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
