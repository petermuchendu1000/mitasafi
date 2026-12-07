import styles from "../collection/collection.module.css";

export default function LoadingJourneys() {
  return (
    <section
      className={styles.page}
      aria-busy="true"
      aria-label="Site journeys"
    >
      <header className={styles.heading}>
        <h1>Site journeys</h1>
      </header>
      <p className={styles.panel} role="status">
        Loading journey analytics…
      </p>
    </section>
  );
}
