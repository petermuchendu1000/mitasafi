import { Check } from "lucide-react";
import styles from "./profile.module.css";

export function ProfileSave({
  pending,
  error,
  notice,
}: {
  pending: boolean;
  error: string;
  notice: string;
}) {
  return (
    <div className={styles.formFooter}>
      <div>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className={styles.saved} role="status">
            <Check size={16} aria-hidden="true" />
            {notice}
          </p>
        )}
      </div>
      <button className={styles.save} type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save changes"}
      </button>
    </div>
  );
}
