import styles from "./account-data.module.css";

export default function LoadingAccountData() {
  return (
    <main className={styles.main} aria-busy="true">
      <header className={styles.heading}>
        <h1>Account data</h1>
      </header>
      <p role="status" className={styles.card}>
        Loading download options…
      </p>
    </main>
  );
}
