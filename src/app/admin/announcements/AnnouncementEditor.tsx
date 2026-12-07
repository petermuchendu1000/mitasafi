"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import {
  announcementAudiences,
  announcementMessageLimit,
  announcementTitleLimit,
  type AnnouncementDraftInput,
} from "@/lib/services/announcement-model";
import { saveAnnouncement } from "./actions";
import { MessagePreview } from "./MessagePreview";
import styles from "./announcements.module.css";

const audienceHints: Readonly<Record<string, string>> = {
  all: "Marketplace accounts across roles. Each account gets one copy.",
  customer: "Accounts without an active provider, landlord, or tenant role.",
  provider: "Accounts with an active service-provider role.",
  landlord: "Accounts with an active landlord role.",
  tenant: "Accounts linked to a current tenancy or an active tenant role.",
};

export function AnnouncementEditor({
  id,
  initial,
  version,
  backHref,
}: {
  id: string;
  initial?: AnnouncementDraftInput;
  version: string | null;
  backHref: string;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [message, setMessage] = useState(initial?.message ?? "");
  const [audience, setAudience] = useState<string>(initial?.audience ?? "");
  const [state, action, pending] = useActionState(
    saveAnnouncement.bind(null, id, version),
    {},
  );
  const titleLength = Array.from(title).length;
  const messageLength = Array.from(message).length;
  const titleError =
    titleLength > announcementTitleLimit
      ? "Use 100 characters or fewer."
      : state.fields?.title;
  const messageError =
    messageLength > announcementMessageLimit
      ? "Use 1,200 characters or fewer."
      : state.fields?.message;

  return (
    <div className={styles.editorGrid}>
      <form
        className={styles.panel}
        action={action}
        aria-label="Announcement draft"
        aria-busy={pending}
      >
        <div className={styles.field}>
          <label htmlFor="announcement-title">Title</label>
          <input
            id="announcement-title"
            name="title"
            type="text"
            required
            maxLength={2 * announcementTitleLimit}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            aria-invalid={Boolean(titleError) || undefined}
            aria-describedby={
              titleError ? "announcement-title-error" : undefined
            }
          />
          {titleError && (
            <p className={styles.error} id="announcement-title-error">
              {titleError}
            </p>
          )}
        </div>
        <div className={styles.field}>
          <label htmlFor="announcement-message">Message</label>
          <textarea
            id="announcement-message"
            name="message"
            required
            maxLength={2 * announcementMessageLimit}
            rows={6}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            aria-invalid={Boolean(messageError) || undefined}
            aria-describedby={
              messageError
                ? "announcement-message-error"
                : "announcement-message-count"
            }
          />
          {messageError && (
            <p className={styles.error} id="announcement-message-error">
              {messageError}
            </p>
          )}
          <p className={styles.hint} id="announcement-message-count">
            {messageLength.toLocaleString("en-KE")} /{" "}
            {announcementMessageLimit.toLocaleString("en-KE")}
          </p>
        </div>
        <div className={styles.field}>
          <label htmlFor="announcement-audience">Audience</label>
          <select
            id="announcement-audience"
            name="audience"
            required
            value={audience}
            onChange={(event) => setAudience(event.target.value)}
            aria-invalid={Boolean(state.fields?.audience) || undefined}
            aria-describedby={
              state.fields?.audience
                ? "announcement-audience-error"
                : audience
                  ? "announcement-audience-hint"
                  : undefined
            }
          >
            <option value="">Choose an audience</option>
            {announcementAudiences.map(({ value, label }) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
          {state.fields?.audience && (
            <p className={styles.error} id="announcement-audience-error">
              {state.fields.audience}
            </p>
          )}
          {audienceHints[audience] && (
            <p className={styles.hint} id="announcement-audience-hint">
              {audienceHints[audience]}
            </p>
          )}
        </div>
        {state.error && (
          <p className={styles.error} role="alert">
            {state.error}
          </p>
        )}
        <div className={styles.formActions}>
          {!state.reload && (
            <button className={styles.primary} type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save draft"}
            </button>
          )}
          {state.reload ? (
            <a className={styles.textLink} href={backHref}>
              Reload announcement
            </a>
          ) : (
            <Link className={styles.textLink} href={backHref}>
              Cancel
            </Link>
          )}
        </div>
      </form>
      <section
        className={styles.panel}
        aria-labelledby="message-preview-heading"
      >
        <header>
          <h2 id="message-preview-heading">Inbox preview</h2>
          <p>Save the draft to check its audience before publishing.</p>
        </header>
        <MessagePreview title={title} message={message} />
      </section>
    </div>
  );
}
