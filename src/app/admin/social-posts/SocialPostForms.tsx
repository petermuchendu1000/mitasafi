"use client";

import Link from "next/link";
import {
  startTransition,
  useActionState,
  useState,
  type FormEvent,
} from "react";
import type { SocialBufferChannel } from "@/lib/social-publishing/channels";
import styles from "../announcements/announcements.module.css";
import {
  cancelSocialPost,
  saveSocialPostDraft,
  scheduleSocialPost,
  type SocialPostFormState,
} from "./actions";
import { socialPostHref, socialPostsPath } from "./social-post-view";

function submitKeepingFields(
  event: FormEvent<HTMLFormElement>,
  action: (form: FormData) => void,
  pending: boolean,
) {
  event.preventDefault();
  if (pending) return;
  const data = new FormData(event.currentTarget);
  startTransition(() => action(data));
}

function FormFeedback({
  state,
  id,
}: {
  state: SocialPostFormState;
  id: string;
}) {
  return (
    <>
      {state.error && (
        <p className={styles.error} role="alert">
          {state.error}
        </p>
      )}
      {state.reload && (
        <a className={styles.textLink} href={socialPostHref(id)}>
          Open saved post
        </a>
      )}
    </>
  );
}

export function SocialPostEditor({
  id,
  version,
  channels,
  textLimit,
  initial,
}: {
  id: string;
  version: string | null;
  channels: SocialBufferChannel[];
  textLimit: number;
  initial?: { channel: string; text: string; media: string | null };
}) {
  const [channel, setChannel] = useState(initial?.channel ?? "");
  const [text, setText] = useState(initial?.text ?? "");
  const [media, setMedia] = useState(initial?.media ?? "");
  const [state, action, pending] = useActionState(
    saveSocialPostDraft.bind(null, id, version),
    {},
  );
  const count = Array.from(text.trim()).length;
  const activeChannel = channels.find((item) => item.id === channel);

  return (
    <form
      className={styles.panel}
      action={action}
      onSubmit={(event) => submitKeepingFields(event, action, pending)}
      aria-label="Social post draft"
      aria-busy={pending}
    >
      {channels.length === 0 && (
        <p className={styles.error} role="status">
          Publishing channels are unavailable. Connect a channel before saving
          drafts.
        </p>
      )}
      <div className={styles.field}>
        <label htmlFor="social-channel">Publishing channel</label>
        <select
          id="social-channel"
          name="channel"
          required
          value={channel}
          onChange={(event) => setChannel(event.target.value)}
        >
          <option value="">Choose a channel</option>
          {channel && !activeChannel && (
            <option value={channel} disabled>
              Unavailable channel
            </option>
          )}
          {channels.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </div>
      <div className={styles.field}>
        <label htmlFor="social-text">Post text</label>
        <textarea
          id="social-text"
          name="text"
          required
          rows={7}
          maxLength={textLimit * 2}
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-invalid={count > textLimit || undefined}
          aria-describedby="social-text-count"
        />
        <p
          id="social-text-count"
          className={count > textLimit ? styles.error : styles.hint}
        >
          {count.toLocaleString("en-KE")} / {textLimit.toLocaleString("en-KE")}{" "}
          characters
        </p>
      </div>
      <div className={styles.field}>
        <label htmlFor="social-media">Public image URL</label>
        <input
          id="social-media"
          name="media"
          type="url"
          inputMode="url"
          value={media}
          onChange={(event) => setMedia(event.target.value)}
          aria-describedby="social-media-hint"
        />
        <p id="social-media-hint" className={styles.hint}>
          {activeChannel?.requiresImage
            ? "This channel requires an image before scheduling. Link directly to a public HTTPS image file."
            : "Optional. Link directly to a public HTTPS image file."}
        </p>
      </div>
      <FormFeedback state={state} id={id} />
      <div className={styles.formActions}>
        {!state.reload && (
          <button
            type="submit"
            className={styles.primary}
            disabled={pending || !activeChannel || count > textLimit}
          >
            {pending ? "Saving…" : "Save draft"}
          </button>
        )}
        <Link
          href={version ? socialPostHref(id) : socialPostsPath}
          className={styles.textLink}
        >
          Cancel editing
        </Link>
      </div>
    </form>
  );
}

export function ScheduleSocialPost({
  id,
  version,
}: {
  id: string;
  version: string;
}) {
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [state, action, pending] = useActionState(
    scheduleSocialPost.bind(null, id, version),
    {},
  );

  return (
    <form
      className={styles.releaseForm}
      action={action}
      onSubmit={(event) => submitKeepingFields(event, action, pending)}
      aria-busy={pending}
    >
      {!state.reload && (
        <>
          <div className={styles.field}>
            <label htmlFor="social-date">Publish date (EAT)</label>
            <input
              id="social-date"
              name="date"
              type="date"
              required
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="social-time">Publish time (EAT)</label>
            <input
              id="social-time"
              name="time"
              type="time"
              required
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
          </div>
          <label className={styles.check}>
            <input name="confirm" value="yes" type="checkbox" required />
            <span>
              I’ve reviewed the saved text, image, destination and scheduled
              time for this public post.
            </span>
          </label>
          <button className={styles.primary} type="submit" disabled={pending}>
            {pending ? "Scheduling…" : "Approve and schedule"}
          </button>
        </>
      )}
      <FormFeedback state={state} id={id} />
    </form>
  );
}

export function CancelSocialPost({
  id,
  version,
  status,
}: {
  id: string;
  version: string;
  status: "draft" | "scheduled";
}) {
  const [state, action, pending] = useActionState(
    cancelSocialPost.bind(null, id, version, status),
    {},
  );
  return (
    <details className={styles.archive}>
      <summary>
        {status === "draft" ? "Cancel draft" : "Cancel scheduled post"}
      </summary>
      <form className={styles.releaseForm} action={action} aria-busy={pending}>
        {!state.reload && (
          <button
            className={styles.secondary}
            name="confirm"
            value="yes"
            type="submit"
            disabled={pending}
          >
            {pending ? "Cancelling…" : "Confirm cancellation"}
          </button>
        )}
        <FormFeedback state={state} id={id} />
      </form>
    </details>
  );
}
