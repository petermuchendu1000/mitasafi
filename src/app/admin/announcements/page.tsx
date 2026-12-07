import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Plus } from "lucide-react";
import { listAdminAnnouncements } from "@/lib/services/admin-announcements";
import {
  announcementPageSize,
  announcementStatuses,
  readAnnouncementFilters,
} from "@/lib/services/announcement-model";
import {
  announcementCaseHref,
  announcementDate,
  announcementHref,
  announcementsPath,
  audienceLabel,
  formatAccounts,
  statusLabel,
} from "./announcement-view";
import styles from "./announcements.module.css";

export const metadata: Metadata = {
  title: "System announcements | MitaSafi Admin",
};

const emptyState = {
  draft: "No drafts",
  published: "No published announcements",
  archived: "No archived announcements",
  all: "No announcements yet",
};

export default async function AdminAnnouncementsPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string | string[];
    page?: string | string[];
  }>;
}) {
  const { status, page } = readAnnouncementFilters(await searchParams);
  const { data, total, error } = await listAdminAnnouncements({ status, page });
  const lastPage = Math.max(1, Math.ceil(total / announcementPageSize));

  return (
    <section className={styles.workspace} aria-labelledby="announcements-title">
      <header className={styles.queueHeader}>
        <div className={styles.heading}>
          <h1 id="announcements-title">System announcements</h1>
          <p>Share updates in the MitaSafi notification inbox.</p>
        </div>
        <Link
          className={styles.primary}
          href={`${announcementsPath}/new`}
          prefetch={false}
        >
          <Plus size={17} aria-hidden="true" /> New announcement
        </Link>
      </header>

      <nav className={styles.tabs} aria-label="Announcement status">
        {announcementStatuses.map(({ value, label }) => (
          <Link
            key={value}
            href={announcementHref(value)}
            prefetch={false}
            aria-current={value === status ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>

      {error ? (
        <div className={styles.notice} role="status">
          <h2>Couldn’t load announcements</h2>
          <a className={styles.textLink} href={announcementHref(status, page)}>
            Try again
          </a>
        </div>
      ) : (
        <section className={styles.results} aria-label="Announcements">
          {page > lastPage ? (
            <div className={styles.notice}>
              <h2>This page is no longer available</h2>
              <Link
                className={styles.textLink}
                href={announcementHref(status, lastPage)}
              >
                Go to the last page
              </Link>
            </div>
          ) : data.length === 0 ? (
            <div className={styles.notice}>
              <h2>{emptyState[status]}</h2>
              {status === "draft" || status === "all" ? (
                <p>Drafts appear here after you save them.</p>
              ) : (
                <Link
                  className={styles.textLink}
                  href={announcementHref("all")}
                  prefetch={false}
                >
                  View all announcements
                </Link>
              )}
            </div>
          ) : (
            <>
              <div className={styles.resultHeader}>
                <span>
                  {total.toLocaleString("en-KE")}{" "}
                  {total === 1 ? "item" : "items"}
                </span>
                <span>Newest update first</span>
              </div>
              <ul className={styles.rows} role="list">
                {data.map((item) => (
                  <li key={item.id}>
                    <Link
                      className={styles.row}
                      href={announcementCaseHref(item.id)}
                      prefetch={false}
                    >
                      <div className={styles.rowCopy}>
                        <strong>{item.title}</strong>
                        <span>
                          {audienceLabel(item.audience)}
                          {item.recipientCount !== null &&
                            ` · ${formatAccounts(item.recipientCount)}`}
                        </span>
                      </div>
                      <div className={styles.rowMeta}>
                        <span
                          className={styles.status}
                          data-status={item.status}
                        >
                          {statusLabel(item.status)}
                        </span>
                        <time dateTime={item.updatedAt}>
                          {announcementDate(item.updatedAt)}
                        </time>
                      </div>
                      <ChevronRight size={17} aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
              {lastPage > 1 && (
                <nav
                  className={styles.pagination}
                  aria-label="Announcement pages"
                >
                  {page > 1 ? (
                    <Link
                      className={styles.textLink}
                      href={announcementHref(status, page - 1)}
                    >
                      Previous
                    </Link>
                  ) : (
                    <span />
                  )}
                  <span>
                    Page {page} of {lastPage}
                  </span>
                  {page < lastPage ? (
                    <Link
                      className={styles.textLink}
                      href={announcementHref(status, page + 1)}
                    >
                      Next
                    </Link>
                  ) : (
                    <span />
                  )}
                </nav>
              )}
            </>
          )}
        </section>
      )}
    </section>
  );
}
