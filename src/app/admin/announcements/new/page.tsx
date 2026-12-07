import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireAdmin } from "@/lib/identity/require-admin";
import { AnnouncementEditor } from "../AnnouncementEditor";
import { announcementsPath } from "../announcement-view";
import styles from "../announcements.module.css";

export const metadata: Metadata = {
  title: "New announcement | MitaSafi Admin",
};

export default async function NewAnnouncementPage() {
  const { error } = await requireAdmin();
  if (error) return null;

  return (
    <section
      className={styles.workspace}
      aria-labelledby="new-announcement-title"
    >
      <Link
        className={styles.textLink}
        href={announcementsPath}
        prefetch={false}
      >
        <ArrowLeft size={17} aria-hidden="true" /> Announcements
      </Link>
      <header className={styles.heading}>
        <h1 id="new-announcement-title">New announcement</h1>
      </header>
      <AnnouncementEditor
        id={crypto.randomUUID()}
        version={null}
        backHref={announcementsPath}
      />
    </section>
  );
}
