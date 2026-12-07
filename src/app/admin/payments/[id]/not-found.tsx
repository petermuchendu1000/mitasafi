import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import styles from "./payment-case.module.css";

export default function AdminPaymentNotFound() {
  return (
    <section className={styles.page}>
      <Link className={styles.back} href="/admin/payments">
        <ArrowLeft size={17} aria-hidden="true" /> Payments
      </Link>
      <header className={styles.heading}>
        <h1>Payment not found</h1>
      </header>
      <p>Check the payment ID or return to the queue.</p>
    </section>
  );
}
