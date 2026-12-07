import styles from "../collection/collection.module.css";

export default function LoadingDemand() {
  return (
    <section
      className={styles.page}
      aria-busy="true"
      aria-label="Search demand"
    >
      <header className={styles.heading}>
        <h1>Search demand</h1>
      </header>
      <p className={styles.panel} role="status">
        Loading search demand…
      </p>
    </section>
  );
}
