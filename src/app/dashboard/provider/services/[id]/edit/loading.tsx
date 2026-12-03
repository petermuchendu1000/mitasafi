import { homeFont } from "@/components/landing/home-font";
import headerStyles from "../../../jobs/[id]/job-detail.module.css";
import styles from "./service-edit.module.css";

export default function EditServiceLoading() {
  return (
    <div
      className={`${homeFont.variable} ${headerStyles.page} ${styles.page}`}
      role="status"
    >
      <p className={styles.loading}>Loading service details…</p>
    </div>
  );
}
