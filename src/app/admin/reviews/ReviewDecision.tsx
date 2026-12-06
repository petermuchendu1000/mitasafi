"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import { decideReviewModeration } from "@/lib/services/review-moderation";
import styles from "./review-moderation.module.css";

type Outcome = "kept" | "hidden" | "warned" | "restored";
const maxReasonLength = 500;
const saveError = "Couldn’t save the decision. Try again.";
const pendingOutcomes: Outcome[] = ["kept", "hidden", "warned"];
const restoreOutcomes: Outcome[] = ["restored"];
const FeedbackContext = createContext<(message: string | null) => void>(
  () => {},
);

const decisions = {
  kept: {
    name: "Keep review",
    title: "Keep this review visible?",
    confirm: "Confirm keep",
    pending: "Saving…",
    success: "Review kept public.",
    field: null,
  },
  hidden: {
    name: "Hide review",
    title: "Hide this review?",
    confirm: "Confirm hide",
    pending: "Hiding…",
    success: "Review hidden.",
    field: "Reason for hiding",
  },
  warned: {
    name: "Send warning",
    title: "Send a warning?",
    confirm: "Confirm warning",
    pending: "Sending…",
    success: "Warning sent.",
    field: "Warning message",
  },
  restored: {
    name: "Restore review",
    title: "Restore this review?",
    confirm: "Confirm restore",
    pending: "Restoring…",
    success: "Review restored.",
    field: "Reason for restoring",
  },
} as const;

export function ReviewModerationFeedback({
  children,
}: {
  children: ReactNode;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const notice = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (message) notice.current?.focus();
  }, [message]);

  return (
    <FeedbackContext.Provider value={setMessage}>
      {message && (
        <p className={styles.saved} role="status" ref={notice} tabIndex={-1}>
          {message}
        </p>
      )}
      {children}
    </FeedbackContext.Provider>
  );
}

export function ReviewDecision({
  reportId,
  providerHeadingId,
  status,
  canWarnProvider,
  updatedAt,
}: {
  reportId: string;
  providerHeadingId: string;
  status: "pending" | "hidden";
  canWarnProvider: boolean;
  updatedAt: string | null;
}) {
  const router = useRouter();
  const announce = useContext(FeedbackContext);
  const id = useId();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const inFlight = useRef(false);
  const focusedAction = useRef<Outcome | null>(null);
  const buttons = useRef<Partial<Record<Outcome, HTMLButtonElement | null>>>(
    {},
  );
  const confirmation = useRef<HTMLHeadingElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const firstRecipient = useRef<HTMLInputElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (stale) {
      refreshButton.current?.focus();
    } else if (outcome) {
      confirmation.current?.focus();
    } else if (focusedAction.current) {
      buttons.current[focusedAction.current]?.focus();
      focusedAction.current = null;
    }
  }, [outcome, stale]);

  function select(next: Outcome) {
    focusedAction.current = next;
    setOutcome(next);
    announce(null);
  }

  function cancel() {
    if (inFlight.current) return;
    setOutcome(null);
    setError(null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!outcome || inFlight.current || stale || completed) return;

    const warning = outcome === "warned";
    const recipient =
      warning && canWarnProvider
        ? new FormData(event.currentTarget).get("recipient")
        : "reviewer";
    if (warning && recipient !== "reviewer" && recipient !== "provider") {
      setError("Choose who should receive this warning.");
      firstRecipient.current?.focus();
      return;
    }

    const reason = reasonInput.current?.value.trim();
    if (
      decisions[outcome].field &&
      (!reason || reason.length > maxReasonLength)
    ) {
      const missing = {
        kept: "",
        hidden: "Enter a reason for hiding this review.",
        warned: "Write the warning message.",
        restored: "Enter a reason for restoring this review.",
      };
      setError(
        !reason
          ? missing[outcome]
          : "Keep the reason to 500 characters or fewer.",
      );
      reasonInput.current?.focus();
      return;
    }

    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      const warningTarget =
        warning && (recipient === "reviewer" || recipient === "provider")
          ? recipient
          : undefined;
      const result = await decideReviewModeration(
        reportId,
        outcome,
        reason,
        warningTarget,
        updatedAt,
      );
      if (result.success) {
        setCompleted(true);
        announce(decisions[outcome].success);
        router.refresh();
      } else {
        setError(result.error || saveError);
        setStale(Boolean(result.stale));
      }
    } catch {
      setError(saveError);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  if (completed) return null;

  if (stale) {
    return (
      <div className={styles.decision}>
        <p className={styles.error} role="alert">
          {error}
        </p>
        <button
          ref={refreshButton}
          className={`${styles.control} ${styles.refresh}`}
          type="button"
          aria-disabled={refreshing || undefined}
          onClick={() => {
            if (refreshing) return;
            announce("This report changed. Check the refreshed list.");
            startRefresh(() => router.refresh());
          }}
        >
          {refreshing ? "Refreshing…" : "Refresh reports"}
        </button>
      </div>
    );
  }

  if (!outcome) {
    return (
      <div className={`${styles.decision} ${styles.buttons}`}>
        {(status === "hidden" ? restoreOutcomes : pendingOutcomes).map(
          (next) => (
            <button
              key={next}
              ref={(element) => {
                buttons.current[next] = element;
              }}
              className={
                next === "hidden"
                  ? `${styles.control} ${styles.danger}`
                  : styles.control
              }
              type="button"
              aria-describedby={providerHeadingId}
              onClick={() => select(next)}
            >
              {decisions[next].name}
            </button>
          ),
        )}
      </div>
    );
  }

  const current = decisions[outcome];
  return (
    <form
      className={styles.decision}
      onSubmit={save}
      aria-labelledby={`${id}-confirmation`}
    >
      <h3 id={`${id}-confirmation`} ref={confirmation} tabIndex={-1}>
        {current.title}
      </h3>
      {outcome === "hidden" && (
        <p className={styles.decisionNote}>
          This hides the review and any reply from the public profile.
        </p>
      )}
      {outcome === "restored" && (
        <p className={styles.decisionNote}>
          The review and any reply will be visible again.
        </p>
      )}
      {outcome === "warned" &&
        (canWarnProvider ? (
          <fieldset className={styles.recipients} disabled={saving}>
            <legend>Recipient</legend>
            <label>
              <input
                ref={firstRecipient}
                type="radio"
                name="recipient"
                value="reviewer"
              />{" "}
              Reviewer
            </label>
            <label>
              <input type="radio" name="recipient" value="provider" /> Provider
              who replied
            </label>
          </fieldset>
        ) : (
          <p className={styles.date}>Recipient is the reviewer.</p>
        ))}
      {current.field && (
        <div className={styles.reason}>
          <label htmlFor={`${id}-reason`}>{current.field}</label>
          <textarea
            id={`${id}-reason`}
            ref={reasonInput}
            rows={3}
            maxLength={maxReasonLength}
            readOnly={saving}
            aria-required="true"
            aria-describedby={`${id}-hint`}
          />
          <span id={`${id}-hint`}>
            {outcome === "warned"
              ? "Sent to the recipient. The review stays visible."
              : "Recorded for the audit."}{" "}
            Up to 500 characters.
          </span>
        </div>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <div className={styles.buttons}>
        <button
          className={`${styles.control} ${outcome === "hidden" ? styles.hideConfirm : styles.keepConfirm}`}
          type="submit"
          aria-disabled={saving || undefined}
          aria-describedby={providerHeadingId}
        >
          {saving ? current.pending : current.confirm}
        </button>
        <button
          className={styles.control}
          type="button"
          onClick={cancel}
          disabled={saving}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
