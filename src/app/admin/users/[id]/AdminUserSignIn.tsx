"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { changeAdminUserSignIn } from "@/app/admin/users/actions";
import styles from "./user-detail.module.css";

const durations = [1, 7, 30] as const;
const maxReasonLength = 500;
const saveError = "Couldn’t update sign-in access. Try again.";

export function AdminUserSignIn({
  userId,
  action,
  expectedVersion,
  reloadHref,
}: {
  userId: string;
  action: "block" | "restore";
  expectedVersion: string | null;
  reloadHref: string;
}) {
  const router = useRouter();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const reload = useRef<HTMLAnchorElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const inFlight = useRef(false);
  const returning = useRef(false);
  const revision = `${action}:${expectedVersion ?? ""}`;
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{
    revision: string;
    kind: "error" | "stale" | "saved";
    message: string;
  } | null>(null);
  const current = result?.revision === revision ? result : null;
  const success = result?.kind === "saved" ? result : null;
  const confirming = confirmation === revision && !success;
  const stale = current?.kind === "stale";
  const block = action === "block";

  useEffect(() => {
    if (success) {
      feedback.current?.focus();
    } else if (stale) {
      reload.current?.focus();
    } else if (confirming) {
      heading.current?.focus();
    } else if (returning.current) {
      trigger.current?.focus();
      returning.current = false;
    }
  }, [confirming, stale, success]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirming || stale || inFlight.current) return;

    const fields = new FormData(event.currentTarget);
    const days = durations.find((duration) => String(duration) === fields.get("days"));
    const reason = reasonInput.current?.value.trim() ?? "";
    if (!reason || reason.length > maxReasonLength) {
      setResult({
        revision,
        kind: "error",
        message: !reason
          ? "Enter a reason for this change."
          : "Keep the reason to 500 characters or fewer.",
      });
      reasonInput.current?.focus();
      return;
    }
    if (block && !days) {
      setResult({ revision, kind: "error", message: "Choose a duration." });
      return;
    }

    inFlight.current = true;
    setSaving(true);
    setResult(null);
    try {
      const response = await changeAdminUserSignIn(userId, {
        action,
        expectedVersion,
        reason,
        ...(block && days ? { days } : {}),
      });
      if (response.ok) {
        setConfirmation(null);
        setResult({
          revision,
          kind: "saved",
          message: block ? "New sign-ins blocked." : "Sign-in restored.",
        });
        router.refresh();
      } else {
        setResult({ revision, kind: response.stale ? "stale" : "error", message: response.error });
      }
    } catch {
      setResult({ revision, kind: "error", message: saveError });
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <div className={styles.group}>
      {success && (
        <p className={styles.saved} ref={feedback} role="status" tabIndex={-1}>
          {success.message}
        </p>
      )}
      {block && <p>Existing sessions can continue until they expire.</p>}
      {current?.kind === "saved" ? (
        <a className={styles.link} href={reloadHref}>Reload account</a>
      ) : !confirming ? (
        <button
          className={styles.control}
          type="button"
          ref={trigger}
          onClick={() => {
            setResult(null);
            setConfirmation(revision);
          }}
        >
          {block ? "Block new sign-ins" : "Restore sign-in"}
        </button>
      ) : (
        <form className={styles.form} noValidate onSubmit={save} aria-labelledby={`${id}-title`} aria-busy={saving}>
          <h3 id={`${id}-title`} ref={heading} tabIndex={-1}>
            {block ? "Block new sign-ins for this account?" : "Restore sign-in for this account?"}
          </h3>
          <fieldset disabled={stale}>
            {block && (
              <div className={styles.field}>
                <label htmlFor={`${id}-duration`}>Duration</label>
                <select id={`${id}-duration`} name="days" defaultValue="1" disabled={saving}>
                  {durations.map((days) => (
                    <option value={days} key={days}>{days} {days === 1 ? "day" : "days"}</option>
                  ))}
                </select>
              </div>
            )}
            <div className={styles.field}>
              <label htmlFor={`${id}-reason`}>Reason</label>
              <textarea
                id={`${id}-reason`}
                ref={reasonInput}
                required
                readOnly={saving}
                rows={3}
                maxLength={maxReasonLength}
                aria-describedby={`${id}-hint`}
              />
              <p id={`${id}-hint`}>Saved in account history. Up to 500 characters.</p>
            </div>
            {!stale && (
              <div className={styles.buttons}>
                <button
                  className={`${styles.control} ${block ? styles.danger : styles.primary}`}
                  type="submit"
                  aria-disabled={saving || undefined}
                >
                  {saving ? "Saving…" : block ? "Confirm block" : "Confirm restoration"}
                </button>
                <button
                  className={styles.control}
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    if (inFlight.current) return;
                    returning.current = true;
                    setResult(null);
                    setConfirmation(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            )}
          </fieldset>
          {current && <p className={styles.error} role="alert">{current.message}</p>}
          {stale && <a className={styles.link} href={reloadHref} ref={reload}>Reload account</a>}
        </form>
      )}
    </div>
  );
}
