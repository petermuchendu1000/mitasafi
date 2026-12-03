"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { Check, CheckCheck, ImageIcon, Play } from "lucide-react";
import { getVisitFields, formatVisitTime } from "@/lib/booking-time";
import type { BookingMessage } from "@/types/bookings";
import styles from "./booking-chat.module.css";

const dateLabel = new Intl.DateTimeFormat("en-KE", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Nairobi",
});

function Bubble({
  message,
  own,
  onVisible,
}: {
  message: BookingMessage;
  own: boolean;
  onVisible: (id: string, visible: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = message.id;
  const unread = !own && !message.is_read;

  useEffect(() => {
    if (!unread || !ref.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => onVisible(id, entry.isIntersecting),
      { threshold: 0.01 },
    );
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      onVisible(id, false);
    };
  }, [id, unread, onVisible]);

  const receipt = message.is_read
    ? "Read"
    : message.delivered_at
      ? "Delivered"
      : "Sent";
  const ReceiptIcon = receipt === "Sent" ? Check : CheckCheck;
  const mediaUrl = `/api/services/jobs/${message.booking_id}/messages?media=${id}`;
  const video = message.attachment_mime?.startsWith("video/");
  const instant = new Date(message.created_at);
  const hasTime = message.created_at && Number.isFinite(instant.getTime());

  return (
    <div className={styles.bubble} data-own={own} ref={ref}>
      <span className="sr-only">{own ? "You: " : "Received: "}</span>
      {message.attachment_mime && (
        <div className={styles.attachment}>
          {video ? (
            <>
              <video
                aria-label="Video attachment"
                src={mediaUrl}
                preload="none"
                playsInline
                controls
              />
              <a href={mediaUrl} target="_blank" rel="noreferrer">
                <Play size={14} aria-hidden="true" /> Open video
              </a>
            </>
          ) : (
            <a
              href={mediaUrl}
              target="_blank"
              rel="noreferrer"
              aria-label="Open photo attachment"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- private booking media uses an authenticated endpoint */}
              <img src={mediaUrl} alt="Photo attachment" loading="lazy" />
              <ImageIcon size={14} aria-hidden="true" /> Open photo
            </a>
          )}
        </div>
      )}
      {message.message && <p className={styles.text}>{message.message}</p>}
      <div className={styles.meta}>
        {hasTime && (
          <time dateTime={message.created_at}>{formatVisitTime(instant)}</time>
        )}
        {own && (
          <span
            className={styles.receipt}
            data-status={receipt}
            title={receipt}
          >
            <ReceiptIcon size={17} aria-hidden="true" />
            <span className="sr-only">{receipt}</span>
          </span>
        )}
      </div>
    </div>
  );
}

type ThreadProps = {
  messages: BookingMessage[];
  currentUserId: string;
  isLoading: boolean;
  loadFailed: boolean;
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => Promise<void>;
  onVisible: (id: string, visible: boolean) => void;
};

export function ChatThread({
  messages,
  currentUserId,
  isLoading,
  loadFailed,
  hasMore,
  isLoadingMore,
  onLoadMore,
  onVisible,
}: ThreadProps) {
  const thread = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const scrollAnchor = useRef<{ height: number; top: number } | null>(null);
  const latestId = messages.at(-1)?.id;
  const oldestId = messages[0]?.id;
  const latestOwned = messages.at(-1)?.sender_id === currentUserId;
  const previousLatestId = useRef<string | undefined>(undefined);

  useLayoutEffect(() => {
    const node = thread.current;
    if (!node) return;
    if (scrollAnchor.current && !isLoadingMore) {
      node.scrollTop =
        scrollAnchor.current.top +
        node.scrollHeight -
        scrollAnchor.current.height;
      scrollAnchor.current = null;
    } else if (
      atBottom.current ||
      (latestOwned && latestId !== previousLatestId.current)
    ) {
      node.scrollTop = node.scrollHeight;
    }
    previousLatestId.current = latestId;
  }, [latestId, oldestId, latestOwned, isLoadingMore]);

  return (
    <div
      ref={thread}
      className={styles.thread}
      role="log"
      aria-label="Conversation"
      tabIndex={0}
      onScroll={(event) => {
        const node = event.currentTarget;
        atBottom.current =
          node.scrollHeight - node.clientHeight - node.scrollTop < 64;
      }}
    >
      {isLoading && <p className={styles.empty}>Loading messages…</p>}
      {!isLoading && !messages.length && !loadFailed && (
        <p className={styles.empty}>No messages yet.</p>
      )}
      {hasMore && (
        <button
          className={styles.older}
          type="button"
          disabled={isLoadingMore}
          onClick={() => {
            const node = thread.current;
            if (node)
              scrollAnchor.current = {
                height: node.scrollHeight,
                top: node.scrollTop,
              };
            void onLoadMore();
          }}
        >
          {isLoadingMore ? "Loading…" : "Load older messages"}
        </button>
      )}
      {messages.map((message, index) => {
        const date = new Date(message.created_at);
        const previous = messages[index - 1]?.created_at;
        const day =
          message.created_at && Number.isFinite(date.getTime())
            ? getVisitFields(date).date
            : null;
        const prevDate = previous ? new Date(previous) : null;
        const sameDay =
          day &&
          prevDate &&
          Number.isFinite(prevDate.getTime()) &&
          getVisitFields(prevDate).date === day;
        return (
          <div key={message.id} className={styles.entry}>
            {day && !sameDay && (
              <time dateTime={day} className={styles.day}>
                {dateLabel.format(date)}
              </time>
            )}
            <Bubble
              message={message}
              own={message.sender_id === currentUserId}
              onVisible={onVisible}
            />
          </div>
        );
      })}
    </div>
  );
}
