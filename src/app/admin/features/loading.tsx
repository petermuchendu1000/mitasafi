import styles from "./features.module.css";

export default function LoadingFeatures() {
  return (
    <section className={styles.workspace} aria-busy="true">
      <header className={styles.heading}>
        <h1>Feature flags</h1>
      </header>
      <p className={styles.panel} role="status">
        Loading rollout settings…
      </p>
    </section>
  );
}
