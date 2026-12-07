import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Pencil, RefreshCw } from "lucide-react";
import {
  getAdminAnnouncement,
  previewAdminAnnouncement,
} from "@/lib/services/admin-announcements";
import { MessagePreview } from "../MessagePreview";
import { ArchiveAnnouncement, PublishAnnouncement } from "../ReleaseControls";
import {
  announcementCaseHref,
  announcementDate,
  announcementHref,
  audienceLabel,
  formatAccounts,
  statusLabel,
} from "../announcement-view";
import styles from "../announcements.module.css";

export const metadata: Metadata = { title: "Announcement | MitaSafi Admin" };

const historyLabels = {
  created: "Draft created",
  updated: "Draft edited",
  published: "Published",
  archived: "Archived",
};

export default async function AnnouncementPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await getAdminAnnouncement(id);
  if (result.kind === "missing") notFound();

  const href = announcementCaseHref(id);
  const back = (
    <Link
      className={styles.textLink}
      href={announcementHref(
        result.kind === "found" ? result.announcement.status : "draft",
      )}
      prefetch={false}
    >
      <ArrowLeft size={17} aria-hidden="true" /> Announcements
    </Link>
  );

  if (result.kind === "error")
    return (
      <section className={styles.workspace}>
        {back}
        <header className={styles.heading}>
          <h1>Announcement unavailable</h1>
        </header>
        <a className={styles.textLink} href={href}>
          Try again
        </a>
      </section>
    );

  const { announcement, history, historyHasMore } = result;
  const isDraft = announcement.status === "draft";
  const preview = isDraft
    ? await previewAdminAnnouncement(announcement.audience)
    : null;
  const recipientCount = preview?.recipientCount ?? null;

  return (
    <section
      className={styles.workspace}
      aria-labelledby="announcement-case-title"
    >
      {back}
      <header className={styles.queueHeader}>
        <div className={styles.heading}>
          <h1 id="announcement-case-title">{announcement.title}</h1>
          <p>
            <span className={styles.status} data-status={announcement.status}>
              {statusLabel(announcement.status)}
            </span>{" "}
            · {audienceLabel(announcement.audience)}
          </p>
        </div>
        {isDraft && (
          <Link
            className={styles.secondary}
            href={`${href}/edit`}
            prefetch={false}
          >
            <Pencil size={16} aria-hidden="true" /> Edit draft
          </Link>
        )}
      </header>

      <div className={styles.caseGrid}>
        <section
          className={styles.panel}
          aria-labelledby="inbox-preview-heading"
        >
          <h2 id="inbox-preview-heading">Inbox preview</h2>
          <MessagePreview
            title={announcement.title}
            message={announcement.message}
          />
        </section>

        {isDraft ? (
          <section
            className={styles.panel}
            aria-labelledby="recipient-preview-heading"
          >
            <header>
              <h2 id="recipient-preview-heading">Recipient preview</h2>
              <p>{audienceLabel(announcement.audience)} · In-app inbox</p>
            </header>
            {recipientCount === null ? (
              <p className={styles.error} role="status">
                Couldn’t load the recipient count. Refresh before publishing.
              </p>
            ) : (
              <p className={styles.recipientCount}>
                {formatAccounts(recipientCount)}
              </p>
            )}
            {recipientCount === 0 && (
              <p className={styles.hint}>
                No eligible accounts match this audience. Edit the draft to
                choose another audience.
              </p>
            )}
            <a className={styles.textLink} href={href}>
              <RefreshCw size={15} aria-hidden="true" /> Refresh recipient count
            </a>
            {recipientCount !== null && recipientCount > 0 && (
              <PublishAnnouncement
                key={`${announcement.updatedAt}-${recipientCount}`}
                id={id}
                version={announcement.updatedAt}
                expectedRecipients={recipientCount}
              />
            )}
          </section>
        ) : (
          <section className={styles.panel} aria-labelledby="delivery-heading">
            <h2 id="delivery-heading">Delivery record</h2>
            <dl className={styles.delivery}>
              <div>
                <dt>Audience</dt>
                <dd>{audienceLabel(announcement.audience)}</dd>
              </div>
              {announcement.recipientCount !== null && (
                <div>
                  <dt>Notifications added</dt>
                  <dd>{formatAccounts(announcement.recipientCount)}</dd>
                </div>
              )}
              {announcement.publishedAt && (
                <div>
                  <dt>Published</dt>
                  <dd>
                    <time dateTime={announcement.publishedAt}>
                      {announcementDate(announcement.publishedAt)}
                    </time>
                  </dd>
                </div>
              )}
              {announcement.archivedAt && (
                <div>
                  <dt>Archived</dt>
                  <dd>
                    <time dateTime={announcement.archivedAt}>
                      {announcementDate(announcement.archivedAt)}
                    </time>
                  </dd>
                </div>
              )}
            </dl>
            {!announcement.publishedAt && (
              <p className={styles.hint}>
                This draft was archived before publication.
              </p>
            )}
          </section>
        )}
      </div>
      <section
        className={styles.panel}
        aria-labelledby="announcement-history-heading"
      >
        <h2 id="announcement-history-heading">History</h2>
        {historyHasMore && (
          <p className={styles.hint}>Showing the latest 30 changes.</p>
        )}
        {history === null ? (
          <p role="status">Couldn’t load the history.</p>
        ) : history.length === 0 ? (
          <p>No history is available yet.</p>
        ) : (
          <ol className={styles.history} role="list">
            {history.map((item) => (
              <li key={item.id}>
                <strong>{historyLabels[item.action]}</strong>
                {item.createdAt && (
                  <time dateTime={item.createdAt}>
                    {announcementDate(item.createdAt)}
                  </time>
                )}
                {item.recipientCount !== null && (
                  <span>{formatAccounts(item.recipientCount)}</span>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
      {announcement.status !== "archived" && (
        <ArchiveAnnouncement
          key={announcement.updatedAt}
          id={id}
          version={announcement.updatedAt}
          published={announcement.status === "published"}
          href={href}
        />
      )}
    </section>
  );
}
