"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ChevronRight, Search, X } from "lucide-react";
import type { ConversationSummary } from "@/types/bookings";
import styles from "./conversation-inbox.module.css";

const inbox = {
  customer: {
    party: "provider",
    route: "/dashboard/bookings",
    anchor: "booking-messages",
  },
  provider: {
    party: "customer",
    route: "/dashboard/provider/jobs",
    anchor: "job-messages",
  },
} as const;

const messageDate = new Intl.DateTimeFormat("en-KE", {
  day: "numeric",
  month: "short",
  timeZone: "Africa/Nairobi",
});

function normalize(value: string) {
  return value
    .toLocaleLowerCase("en-KE")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
}

export function ConversationInbox({
  conversations,
  viewer,
}: {
  conversations: ConversationSummary[];
  viewer: keyof typeof inbox;
}) {
  const { party, route, anchor } = inbox[viewer];
  const [query, setQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const allFilter = useRef<HTMLButtonElement>(null);
  const unreadThreads = conversations.filter(
    (thread) => thread.unreadCount > 0,
  ).length;
  const searchTerms = normalize(query.trim()).split(/\s+/).filter(Boolean);
  const visible = conversations.filter((thread) => {
    if (unreadOnly && thread.unreadCount === 0) return false;
    const text = normalize(`${thread.otherPartyName} ${thread.serviceName}`);
    return searchTerms.every((term) => text.includes(term));
  });

  function clearSearch() {
    setQuery("");
    search.current?.focus();
  }

  return (
    <section aria-label="Conversations">
      <div
        className={styles.search}
        role="search"
        aria-label="Booking messages"
      >
        <Search size={19} strokeWidth={1.7} aria-hidden="true" />
        <input
          ref={search}
          type="search"
          aria-label={`Search by ${party} or service`}
          placeholder={`Search ${party} or service`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {query && (
          <button type="button" onClick={clearSearch} aria-label="Clear search">
            <X size={19} strokeWidth={1.7} aria-hidden="true" />
          </button>
        )}
      </div>

      <div
        className={styles.filters}
        role="group"
        aria-label="Filter conversations"
      >
        <button
          ref={allFilter}
          type="button"
          aria-pressed={!unreadOnly}
          onClick={() => setUnreadOnly(false)}
        >
          All
        </button>
        <button
          type="button"
          aria-pressed={unreadOnly}
          onClick={() => setUnreadOnly(true)}
        >
          Unread {unreadThreads > 0 && <span>{unreadThreads}</span>}
        </button>
      </div>
      <p role="status" className="sr-only">
        {visible.length}{" "}
        {visible.length === 1 ? "conversation" : "conversations"} shown
      </p>

      {visible.length ? (
        <ul className={styles.threads}>
          {visible.map((thread) => {
            const date = thread.lastMessageAt
              ? new Date(thread.lastMessageAt)
              : null;
            const unread = thread.unreadCount > 0;
            const hasDate = date && Number.isFinite(date.getTime());
            const rowId = `thread-${thread.bookingId}`;
            const description = [
              thread.preview && `${rowId}-preview`,
              hasDate && `${rowId}-date`,
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <li key={thread.bookingId}>
                <Link
                  href={`${route}/${thread.bookingId}#${anchor}`}
                  prefetch={false}
                  className={styles.thread}
                  data-unread={unread}
                  aria-labelledby={`${rowId}-name ${rowId}-service${unread ? ` ${rowId}-unread` : ""}`}
                  aria-describedby={description || undefined}
                >
                  <div className={styles.threadBody}>
                    <p className={styles.name} id={`${rowId}-name`}>
                      {thread.otherPartyName}
                    </p>
                    <p className={styles.service} id={`${rowId}-service`}>
                      {thread.serviceName}
                    </p>
                    {thread.preview && (
                      <p className={styles.preview} id={`${rowId}-preview`}>
                        {thread.sentByViewer && <span>You: </span>}
                        {thread.preview}
                      </p>
                    )}
                  </div>
                  <div className={styles.threadMeta}>
                    {hasDate && (
                      <time
                        id={`${rowId}-date`}
                        dateTime={thread.lastMessageAt ?? undefined}
                      >
                        {messageDate.format(date)}
                      </time>
                    )}
                    {unread && (
                      <>
                        <span className={styles.unread} aria-hidden="true">
                          {thread.unreadCount}
                        </span>
                        <span className="sr-only" id={`${rowId}-unread`}>
                          {thread.unreadCount} unread{" "}
                          {thread.unreadCount === 1 ? "message" : "messages"}
                        </span>
                      </>
                    )}
                  </div>
                  <ChevronRight
                    size={18}
                    strokeWidth={1.7}
                    className={styles.arrow}
                    aria-hidden="true"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className={styles.empty}>
          <h2>
            {searchTerms.length
              ? "No matching conversations"
              : "You’re all caught up"}
          </h2>
          {searchTerms.length ? (
            <button
              type="button"
              className={styles.textLink}
              onClick={clearSearch}
            >
              Clear search
            </button>
          ) : (
            <button
              type="button"
              className={styles.textLink}
              onClick={() => {
                setUnreadOnly(false);
                allFilter.current?.focus();
              }}
            >
              View all messages
            </button>
          )}
        </div>
      )}
    </section>
  );
}
