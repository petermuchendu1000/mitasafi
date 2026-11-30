import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import styles from "./confirmation.module.css";

export default function ConfirmationLoading() {
  return (
    <div className={`${homeFont.variable} ${homeStyles.home}`}>
      <HomeNavbar activePage="services" showBookings />
      <main className={styles.wrap} aria-busy="true">
        <p role="status" className={styles.loading}>
          Loading request status…
        </p>
      </main>
    </div>
  );
}
