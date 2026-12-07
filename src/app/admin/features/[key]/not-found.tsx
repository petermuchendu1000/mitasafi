import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { featuresPath } from "../feature-view";
import styles from "../features.module.css";

export default function FeatureNotFound() {
  return (
    <section className={styles.workspace}>
      <header className={styles.heading}>
        <h1>Feature flag not found</h1>
      </header>
      <Link className={styles.link} href={featuresPath}>
        <ArrowLeft size={17} aria-hidden="true" /> Feature flags
      </Link>
    </section>
  );
}
