"use client";

import { useEffect, useState, useRef, useTransition } from "react";
import type { FormEvent } from "react";
import { MessageSquare } from "lucide-react";
import { submitProviderResponse } from "./actions";
import styles from "./reviews.module.css";

const dateFormat = new Intl.DateTimeFormat("en-KE", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Nairobi",
});

export function ReviewReply({
  reviewId,
  reviewer,
  response,
  respondedAt,
}: {
  reviewId: string;
  reviewer: string;
  response: string | null;
  respondedAt: string | null;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const sending = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const fieldId = `reply-${reviewId}`;
  const replyDate = respondedAt ? new Date(respondedAt) : null;

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  function close() {
    setEditing(false);
    setError("");
    requestAnimationFrame(() => button.current?.focus());
  }

  function post(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || !draft.trim()) return;
    sending.current = true;
    setError("");
    startTransition(async () => {
      try {
        const result = await submitProviderResponse(reviewId, draft.trim());
        if (!result.success) {
          setError(result.error || "We couldn’t post your reply. Try again.");
          return;
        }
        setMessage("Reply published.");
        close();
      } catch {
        setError("We couldn’t post your reply. Try again.");
      } finally {
        sending.current = false;
      }
    });
  }

  return (
    <>
      {response && (
        <div className={styles.response}>
          <p className={styles.responseLabel}>
            Your reply
            {replyDate && Number.isFinite(replyDate.getTime()) && (
              <time dateTime={respondedAt ?? undefined}>
                {dateFormat.format(replyDate)}
              </time>
            )}
          </p>
          <p className={styles.text}>{response}</p>
        </div>
      )}
      {editing ? (
        <form className={styles.replyForm} onSubmit={post}>
          <label htmlFor={fieldId}>Public reply to {reviewer}</label>
          <textarea
            id={fieldId}
            ref={inputRef}
            value={draft}
            rows={4}
            maxLength={1000}
            aria-describedby={`${fieldId}-help${error ? ` ${fieldId}-error` : ""}`}
            disabled={pending}
            onChange={(event) => {
              setDraft(event.target.value);
              setError("");
            }}
            placeholder="Thank them or explain what you’ll do next."
          />
          <div className={styles.replyMeta} id={`${fieldId}-help`}>
            <p>
              Your reply appears on your public profile. Leave out private
              details.
            </p>
            <span>{draft.length}/1,000</span>
          </div>
          {error && (
            <p className={styles.error} role="alert" id={`${fieldId}-error`}>
              {error}
            </p>
          )}
          <div className={styles.replyActions}>
            <button
              type="button"
              className={styles.secondary}
              onClick={close}
              disabled={pending}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={`action-primary ${styles.post}`}
              disabled={pending || !draft.trim()}
            >
              {pending ? "Posting…" : response ? "Update reply" : "Post reply"}
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          ref={button}
          className={styles.reply}
          aria-label={`${response ? "Edit reply" : "Reply"} to ${reviewer}`}
          onClick={() => {
            setDraft(response ?? "");
            setMessage("");
            setEditing(true);
          }}
        >
          <MessageSquare size={16} aria-hidden="true" />{" "}
          {response ? "Edit reply" : "Reply"}
        </button>
      )}
      <p className={styles.notice} role="status">
        {message}
      </p>
    </>
  );
}
