import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { getCachedUser } from "@/lib/cache/queries";
import headerStyles from "../jobs/[id]/job-detail.module.css";
import { getProviderWorkingHours } from "../profile/actions";
import { AvailabilityClient } from "./AvailabilityClient";
import styles from "./availability.module.css";

const availabilityPath = "/dashboard/provider/availability";

export const metadata: Metadata = {
  title: "Availability | Provider dashboard | MitaSafi",
  robots: { index: false, follow: false },
};

export default async function AvailabilityPage() {
  const { user } = await getCachedUser();
  if (!user)
    redirect(`/login?redirectTo=${encodeURIComponent(availabilityPath)}`);

  const {
    hours,
    emergencyAvailable,
    emergencySurchargeType,
    emergencySurchargeAmount,
    responseTime,
    error,
  } = await getProviderWorkingHours();

  return (
    <article
      className={`${homeFont.variable} ${headerStyles.page} ${styles.page}`}
      aria-labelledby="availability-title"
    >
      <header className={headerStyles.heading}>
        <Link href="/dashboard/provider/calendar" className={headerStyles.back}>
          <ArrowLeft size={17} aria-hidden="true" /> Calendar
        </Link>
        <h1 id="availability-title">Availability</h1>
      </header>

      {error ? (
        <section className={styles.section}>
          <h2>We couldn’t load your availability</h2>
          <a className={styles.textButton} href={availabilityPath}>
            Reload availability
          </a>
        </section>
      ) : (
        <AvailabilityClient
          initialHours={hours}
          initialEmergency={{
            available: emergencyAvailable,
            surchargeType: emergencySurchargeType,
            surchargeAmount: emergencySurchargeAmount,
          }}
          initialResponseTime={responseTime}
        />
      )}
    </article>
  );
}
