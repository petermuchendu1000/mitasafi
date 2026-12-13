import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import styles from "./user-detail.module.css";

export default function AdminUserNotFound() {
  return (
    <section className={styles.workspace} aria-labelledby="user-not-found">
      <Link className={styles.link} href="/admin/users" prefetch={false}>
        <ArrowLeft size={16} aria-hidden="true" /> Back to users
      </Link>
      <header className={styles.heading}>
        <h1 id="user-not-found">User account not found</h1>
        <p>Search the directory to find the account you need.</p>
      </header>
    </section>
  );
}
