import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import styles from "./rentals.module.css";

export default function RentalsLoading() {
  return (
    <div className={`${homeFont.variable} ${homeStyles.home} ${styles.page}`}>
      <HomeNavbar activePage="rentals" />
      <main>
        <section className={styles.intro} aria-labelledby="loading-rentals">
          <div className={`${styles.wrap} ${styles.introText}`}>
            <h1 id="loading-rentals">Rentals in Kenya</h1>
            <p role="status">Loading rentals…</p>
          </div>
        </section>
        <div className={`${styles.wrap} ${styles.results}`} aria-hidden="true">
          <div className={styles.cards}>
            {[0, 1, 2].map((index) => (
              <div key={index} className={styles.loadingCard} />
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
