import styles from "../collection/collection.module.css";

export default function LoadingExperience() {
  return (
    <section
      className={styles.page}
      aria-busy="true"
      aria-label="Site experience"
    >
      <header className={styles.heading}>
        <h1>Site experience</h1>
      </header>
      <p className={styles.panel} role="status">
        Loading site experience…
      </p>
    </section>
  );
}
