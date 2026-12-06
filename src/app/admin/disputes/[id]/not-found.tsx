import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import styles from "./case.module.css";

export default function DisputeCaseNotFound() {
  return (
    <section className={styles.workspace}>
      <Link className={styles.back} href="/admin/disputes">
        <ArrowLeft size={17} aria-hidden="true" /> Disputes
      </Link>
      <header className={styles.heading}>
        <h1>Dispute not found</h1>
      </header>
      <p>Check the dispute ID or return to the queue.</p>
    </section>
  );
}
