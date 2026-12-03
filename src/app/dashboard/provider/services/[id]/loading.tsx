import { homeFont } from "@/components/landing/home-font";
import headerStyles from "../../jobs/[id]/job-detail.module.css";
import styles from "./service-preview.module.css";

export default function ServicePreviewLoading() {
  return (
    <div
      className={`${homeFont.variable} ${headerStyles.page} ${styles.page}`}
      role="status"
    >
      <p className={styles.loading}>Loading service preview…</p>
      <div className={styles.skeleton} aria-hidden="true" />
    </div>
  );
}
