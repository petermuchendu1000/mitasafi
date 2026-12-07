import styles from "./account-data.module.css";

export default function LoadingAccountData() {
  return (
    <main className={styles.main} aria-busy="true">
      <p role="status" className={styles.card}>
        Loading…
      </p>
    </main>
  );
}
