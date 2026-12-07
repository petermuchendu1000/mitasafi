import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { announcementsPath } from "../announcement-view";
import styles from "../announcements.module.css";

export default function AnnouncementNotFound() {
  return (
    <section
      className={styles.workspace}
      aria-labelledby="missing-announcement"
    >
      <header className={styles.heading}>
        <h1 id="missing-announcement">Announcement not found</h1>
      </header>
      <Link
        className={styles.textLink}
        href={announcementsPath}
        prefetch={false}
      >
        <ArrowLeft size={17} aria-hidden="true" /> Announcements
      </Link>
    </section>
  );
}
