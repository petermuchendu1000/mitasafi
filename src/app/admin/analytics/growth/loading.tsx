import styles from "../collection/collection.module.css";

export default function LoadingGrowth() {
  return (
    <section
      className={styles.page}
      aria-busy="true"
      aria-label="Acquisition and onboarding"
    >
      <header className={styles.heading}>
        <h1>Acquisition and onboarding</h1>
      </header>
      <p className={styles.panel} role="status">
        Loading acquisition and onboarding…
      </p>
    </section>
  );
}
