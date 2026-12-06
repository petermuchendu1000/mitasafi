import styles from "../verifications/verification-queue.module.css";

export default function LoadingPayments() {
  return (
    <section className={styles.queue} aria-busy="true">
      <header className={styles.heading}>
        <h1>Booking payments</h1>
      </header>
      <p role="status">Loading payments…</p>
    </section>
  );
}
