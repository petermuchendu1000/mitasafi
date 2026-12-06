import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import styles from "../payouts.module.css";

export default function PayoutNotFound() {
  return <section className={styles.workspace} aria-labelledby="payout-missing">
    <header className={styles.header}>
      <h1 id="payout-missing">Payout not found</h1>
      <p>Check the payout reference or return to the list.</p>
    </header>
    <Link className={styles.inlineLink} href="/admin/payouts">
      <ArrowLeft size={17} aria-hidden="true" /> Provider payouts
    </Link>
  </section>;
}
