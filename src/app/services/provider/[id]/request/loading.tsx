import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import styles from "@/components/booking/BookingRequestForm.module.css";

export default function RequestLoading() {
  return (
    <div className={`${homeFont.variable} ${homeStyles.home} ${styles.page}`}>
      <HomeNavbar activePage="services" />
      <main className={styles.wrap} aria-busy="true">
        <p className={styles.link} role="status">Loading your request…</p>
        <div className={styles.skeleton} aria-hidden="true">
          <div /><div /><div />
        </div>
      </main>
    </div>
  );
}
