import { Bell } from "lucide-react";
import styles from "./announcements.module.css";

export function MessagePreview({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <div className={styles.preview}>
      <Bell size={17} aria-hidden="true" />
      <div>
        <strong>{title || "Announcement title"}</strong>
        <p>{message || "Your message will appear here."}</p>
      </div>
    </div>
  );
}
