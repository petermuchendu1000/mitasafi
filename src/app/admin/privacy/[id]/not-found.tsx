import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { privacyPath } from "../privacy-view";
import styles from "../privacy.module.css";

export default function PrivacyRequestNotFound() {
  return (
    <section className={styles.workspace}>
      <Link className={styles.link} href={privacyPath}>
        <ArrowLeft size={16} aria-hidden="true" /> Privacy requests
      </Link>
      <header className={styles.heading}>
        <h1>Request not found</h1>
        <p>Check the reference and try again.</p>
      </header>
    </section>
  );
}
