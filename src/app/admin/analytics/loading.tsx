import styles from "./analytics.module.css";

export default function LoadingAnalytics() {
  return (
    <section className={styles.page} aria-busy="true">
      <header className={styles.pageHeader}>
        <h1>Platform analytics</h1>
      </header>
      <p className={styles.notice} role="status">
        Loading marketplace metrics…
      </p>
    </section>
  );
}
