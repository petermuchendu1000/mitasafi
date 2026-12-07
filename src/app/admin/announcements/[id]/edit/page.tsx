import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getAdminAnnouncement } from "@/lib/services/admin-announcements";
import { AnnouncementEditor } from "../../AnnouncementEditor";
import { announcementCaseHref } from "../../announcement-view";
import styles from "../../announcements.module.css";

export const metadata: Metadata = {
  title: "Edit announcement | MitaSafi Admin",
};

export default async function EditAnnouncementPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await getAdminAnnouncement(id);
  if (result.kind === "missing") notFound();
  const href = announcementCaseHref(id);
  if (result.kind === "found" && result.announcement.status !== "draft")
    redirect(href);

  return (
    <section
      className={styles.workspace}
      aria-labelledby="edit-announcement-title"
    >
      <Link className={styles.textLink} href={href} prefetch={false}>
        <ArrowLeft size={17} aria-hidden="true" /> Announcement
      </Link>
      <header className={styles.heading}>
        <h1 id="edit-announcement-title">Edit draft</h1>
      </header>
      {result.kind === "error" ? (
        <div className={styles.notice} role="status">
          <h2>Couldn’t load the draft</h2>
          <a className={styles.textLink} href={`${href}/edit`}>
            Try again
          </a>
        </div>
      ) : (
        <AnnouncementEditor
          id={id}
          version={result.announcement.updatedAt}
          backHref={href}
          initial={result.announcement}
        />
      )}
    </section>
  );
}
