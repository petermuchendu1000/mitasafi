import styles from "./privacy.module.css";

export default function LoadingPrivacyRequests() {
  return (
    <section className={styles.workspace} aria-busy="true">
      <header className={styles.heading}>
        <h1>Privacy requests</h1>
      </header>
      <p className={styles.notice} role="status">
        Loading requests…
      </p>
    </section>
  );
}
