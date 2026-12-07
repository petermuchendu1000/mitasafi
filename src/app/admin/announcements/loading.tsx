import styles from "./announcements.module.css";

export default function LoadingAnnouncements() {
  return (
    <section className={styles.workspace} aria-busy="true">
      <header className={styles.heading}>
        <h1>System announcements</h1>
      </header>
      <p className={styles.notice} role="status">
        Loading announcements…
      </p>
    </section>
  );
}
