"use client";

import { useActionState } from "react";
import { ChevronDown, Send } from "lucide-react";
import { archiveAnnouncement, publishAnnouncement } from "./actions";
import styles from "./announcements.module.css";

export function PublishAnnouncement({
  id,
  version,
  expectedRecipients,
}: {
  id: string;
  version: string;
  expectedRecipients: number;
}) {
  const [state, action, pending] = useActionState(
    publishAnnouncement.bind(null, id, version, expectedRecipients),
    {},
  );
  return (
    <form action={action} className={styles.releaseForm} aria-busy={pending}>
      {!state.reload && (
        <>
          <label className={styles.check}>
            <input name="confirm" value="yes" type="checkbox" required />
            <span>I’ve reviewed this message and its audience.</span>
          </label>
          <button className={styles.primary} type="submit" disabled={pending}>
            <Send size={16} aria-hidden="true" />{" "}
            {pending ? "Publishing…" : "Publish to notifications"}
          </button>
        </>
      )}
      {state.error && (
        <p className={styles.error} role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}

export function ArchiveAnnouncement({
  id,
  version,
  published,
  href,
}: {
  id: string;
  version: string;
  published: boolean;
  href: string;
}) {
  const [state, action, pending] = useActionState(
    archiveAnnouncement.bind(null, id, version),
    {},
  );
  return (
    <details className={styles.archive}>
      <summary>
        Archive announcement <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <form action={action} className={styles.releaseForm} aria-busy={pending}>
        <p className={styles.hint}>
          {published
            ? "Moves this announcement to Archived. Recipients keep the notification already in their inbox."
            : "Moves this draft to Archived and closes it for editing."}
        </p>
        {state.error && (
          <p className={styles.error} role="alert">
            {state.error}
          </p>
        )}
        {state.reload ? (
          <a className={styles.textLink} href={href}>
            Reload announcement
          </a>
        ) : (
          <button
            className={styles.secondary}
            type="submit"
            name="archive"
            value="yes"
            disabled={pending}
          >
            {pending ? "Archiving…" : "Confirm archive"}
          </button>
        )}
      </form>
    </details>
  );
}
