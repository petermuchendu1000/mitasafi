import styles from "../collection/collection.module.css";

export default function LoadingProgression() {
  return (
    <section
      className={styles.page}
      aria-busy="true"
      aria-label="Marketplace progression"
    >
      <header className={styles.heading}>
        <h1>Marketplace progression</h1>
      </header>
      <p className={styles.panel} role="status">
        Loading marketplace progression…
      </p>
    </section>
  );
}
