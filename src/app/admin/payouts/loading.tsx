import styles from "./payouts.module.css";

export default function LoadingAdminPayouts() {
  return <section className={styles.workspace} aria-busy="true">
    <header className={styles.header}><h1>Provider payouts</h1></header>
    <p className={styles.hint} role="status">Loading payouts…</p>
  </section>;
}
