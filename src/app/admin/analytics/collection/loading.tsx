import styles from "./collection.module.css";

export default function LoadingCollection() {
  return (
    <section className={styles.page} aria-busy="true">
      <header className={styles.heading}>
        <h1>Data collection</h1>
      </header>
      <p role="status" className={styles.panel}>
        Loading collection report…
      </p>
    </section>
  );
}
