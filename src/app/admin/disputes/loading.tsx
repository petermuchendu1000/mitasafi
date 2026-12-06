import styles from "../verifications/verification-queue.module.css";

export default function LoadingDisputes() {
  return (
    <section className={styles.queue} aria-busy="true">
      <header className={styles.heading}>
        <h1>Disputes</h1>
      </header>
      <p role="status">Loading disputes…</p>
    </section>
  );
}
