import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Plus } from "lucide-react";
import {
  getSocialBufferChannels,
  socialPublishingIsConfigured,
} from "@/lib/social-publishing/channels";
import styles from "../announcements/announcements.module.css";
import { listSocialPublicationPosts } from "./data";
import {
  readSocialPostFilters,
  socialPostDate,
  socialPostFilters,
  socialPostHref,
  socialPostStatusLabel,
  socialPostTitle,
  socialPostsHref,
  socialPostsPageSize,
  socialPostsPath,
} from "./social-post-view";

export const metadata: Metadata = { title: "Social posts | MitaSafi Admin" };

export default async function SocialPostsPage({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string | string[];
    page?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const { filter, page } = readSocialPostFilters(params.status, params.page);
  const result = await listSocialPublicationPosts(filter.statuses, page);
  const channels = result.kind === "found" ? getSocialBufferChannels() : [];
  const lastPage =
    result.kind === "found"
      ? Math.max(1, Math.ceil(result.count / socialPostsPageSize))
      : 1;

  return (
    <section className={styles.workspace} aria-labelledby="social-posts-title">
      <header className={styles.queueHeader}>
        <div className={styles.heading}>
          <h1 id="social-posts-title">Social posts</h1>
          <p>Prepare, approve and track public posts sent through Buffer.</p>
        </div>
        <Link
          className={styles.primary}
          href={`${socialPostsPath}/new`}
          prefetch={false}
        >
          <Plus size={17} aria-hidden="true" /> New draft
        </Link>
      </header>

      <nav className={styles.tabs} aria-label="Social post status">
        {socialPostFilters.map((entry) => (
          <Link
            key={entry.value}
            href={socialPostsHref(entry.value)}
            prefetch={false}
            aria-current={entry.value === filter.value ? "page" : undefined}
          >
            {entry.label}
          </Link>
        ))}
      </nav>

      {result.kind === "unavailable" ? (
        <div className={styles.notice} role="status">
          <h2>Couldn’t load social posts</h2>
          <a
            className={styles.textLink}
            href={socialPostsHref(filter.value, page)}
          >
            Try again
          </a>
        </div>
      ) : (
        <>
          {channels.length === 0 ? (
            <p className={styles.hint} role="status">
              Publishing channels are unavailable. An operator must connect a
              channel before posts can be scheduled.
            </p>
          ) : !socialPublishingIsConfigured() ? (
            <p className={styles.hint} role="status">
              Automatic delivery is paused in this environment. You can still
              prepare and schedule posts.
            </p>
          ) : null}
          {result.data.length === 0 ? (
            <div className={styles.notice}>
              <h2>
                {page > lastPage
                  ? "This page is no longer available"
                  : filter.value === "all"
                    ? "No social posts yet"
                    : `No posts in ${filter.label.toLowerCase()}`}
              </h2>
              {page > lastPage && (
                <Link
                  className={styles.textLink}
                  href={socialPostsHref(filter.value, lastPage)}
                >
                  Go to the last page
                </Link>
              )}
            </div>
          ) : (
            <>
              <ul className={styles.rows} aria-label="Social posts" role="list">
                {result.data.map((post) => {
                  const date = post.scheduled_at ?? post.created_at;
                  return (
                    <li key={post.id}>
                      <Link
                        className={styles.row}
                        href={socialPostHref(post.id)}
                        prefetch={false}
                      >
                        <div className={styles.rowCopy}>
                          <strong>{socialPostTitle(post.text)}</strong>
                          <span>
                            {channels.find(
                              (channel) => channel.id === post.channel_id,
                            )?.label ?? "Unavailable channel"}
                          </span>
                        </div>
                        <div className={styles.rowMeta}>
                          <span
                            className={styles.status}
                            data-status={post.status}
                          >
                            {socialPostStatusLabel(post.status)}
                          </span>
                          <time dateTime={date}>{socialPostDate(date)}</time>
                        </div>
                        <ChevronRight aria-hidden="true" size={18} />
                      </Link>
                    </li>
                  );
                })}
              </ul>
              {lastPage > 1 && (
                <nav
                  className={styles.pagination}
                  aria-label="Social post pages"
                >
                  {page > 1 ? (
                    <Link
                      className={styles.textLink}
                      href={socialPostsHref(filter.value, page - 1)}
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
                      href={socialPostsHref(filter.value, page + 1)}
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
        </>
      )}
    </section>
  );
}
