import Link from "next/link";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import styles from "./confirmation.module.css";

export default function RequestUnavailable() {
  return (
    <div className={`${homeFont.variable} ${homeStyles.home}`}>
      <HomeNavbar activePage="services" showBookings />
      <main className={`${styles.wrap} ${styles.unavailable}`}>
        <header className={styles.intro}>
          <h1>Request unavailable</h1>
        </header>
        <p className={styles.note}>Open My bookings to find your requests.</p>
        <div className={styles.actions}>
          <Link href="/dashboard/bookings" className={styles.primary}>
            View my bookings
          </Link>
        </div>
      </main>
    </div>
  );
}
