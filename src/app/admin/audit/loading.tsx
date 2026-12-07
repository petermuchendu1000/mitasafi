import styles from "./audit.module.css";

export default function LoadingAdminAudit() {
  return <section className={styles.page} aria-busy="true">
    <header className={styles.header}><h1>Audit log</h1></header>
    <p className={styles.dateNote} role="status">Loading audit events…</p>
  </section>;
}
