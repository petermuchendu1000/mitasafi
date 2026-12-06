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
import { setAdminProviderStatus } from "@/lib/services/admin-providers";
import styles from "./providers.module.css";

const maxReasonLength = 500;
const saveError = "Couldn’t update the provider. Try again.";
const ProviderFeedback = createContext<(message: string | null) => void>(
  () => {},
);

export function ProviderStatusFeedback({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const notice = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (message) notice.current?.focus();
  }, [message]);

  return (
    <ProviderFeedback.Provider value={setMessage}>
      {message && (
        <p className={styles.saved} ref={notice} role="status" tabIndex={-1}>
          {message}
        </p>
      )}
      {children}
    </ProviderFeedback.Provider>
  );
}

export function ProviderStatusAction({
  accountStatus,
  providerId,
  providerHeadingId,
  statusVersion,
}: {
  accountStatus: "active" | "suspended";
  providerId: string;
  providerHeadingId: string;
  statusVersion: string | null;
}) {
  const router = useRouter();
  const announce = useContext(ProviderFeedback);
  const id = useId();
  const [mode, setMode] = useState<"idle" | "confirm" | "stale" | "done">(
    "idle",
  );
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const returning = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);

  const suspend = accountStatus === "active";
  const target = suspend ? "suspended" : "active";

  useEffect(() => {
    if (mode === "confirm") {
      heading.current?.focus();
    } else if (mode === "stale") {
      refreshButton.current?.focus();
    } else if (returning.current) {
      trigger.current?.focus();
      returning.current = false;
    }
  }, [mode]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode !== "confirm" || inFlight.current) return;

    const reason = reasonInput.current?.value.trim();
    if (!reason || reason.length > maxReasonLength) {
      setError(
        !reason
          ? "Enter a reason for this change."
          : "Keep the reason to 500 characters or fewer.",
      );
      reasonInput.current?.focus();
      return;
    }

    inFlight.current = true;
    setError(null);
    setSaving(true);
    try {
      const result = await setAdminProviderStatus(
        providerId,
        target,
        reason,
        accountStatus,
        statusVersion,
      );
      if (result.success) {
        setMode("done");
        announce(suspend ? "Provider suspended." : "Provider reactivated.");
        router.refresh();
      } else {
        setError(result.error || saveError);
        if (result.stale) setMode("stale");
      }
    } catch {
      setError(saveError);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  if (mode === "done") return null;

  if (mode === "stale") {
    return (
      <div className={styles.actionArea}>
        <p className={styles.error} role="alert">
          {error}
        </p>
        <button
          className={styles.control}
          ref={refreshButton}
          type="button"
          aria-disabled={refreshing || undefined}
          onClick={() => {
            if (refreshing) return;
            announce("This account changed. Check the refreshed list.");
            startRefresh(() => router.refresh());
          }}
        >
          {refreshing ? "Refreshing…" : "Refresh providers"}
        </button>
      </div>
    );
  }

  if (mode === "idle") {
    return (
      <div className={styles.actionArea}>
        <button
          ref={trigger}
          className={`${styles.control} ${suspend ? styles.danger : ""}`}
          type="button"
          aria-describedby={providerHeadingId}
          onClick={() => {
            announce(null);
            setMode("confirm");
          }}
        >
          {suspend ? "Suspend account" : "Reactivate account"}
        </button>
      </div>
    );
  }

  return (
    <form
      className={styles.actionArea}
      aria-labelledby={`${id}-heading`}
      onSubmit={save}
    >
      <h3 id={`${id}-heading`} ref={heading} tabIndex={-1}>
        {suspend ? "Suspend this provider?" : "Reactivate this provider?"}
      </h3>
      <p className={styles.help}>
        {suspend
          ? "This hides the provider profile and stops new requests."
          : "New requests can resume when the provider is available."}{" "}
        Confirmed bookings can continue.
      </p>

      <div className={styles.reason}>
        <label htmlFor={`${id}-reason`}>Reason</label>
        <textarea
          id={`${id}-reason`}
          ref={reasonInput}
          maxLength={maxReasonLength}
          aria-required="true"
          aria-describedby={`${id}-hint`}
          readOnly={saving}
          rows={3}
        />
        <p id={`${id}-hint`} className={styles.help}>
          Shared with the provider and saved to the audit log. Up to 500
          characters.
        </p>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <div className={styles.buttons}>
        <button
          className={`${styles.control} ${suspend ? styles.suspendConfirm : styles.reactivateConfirm}`}
          type="submit"
          aria-disabled={saving || undefined}
          aria-describedby={providerHeadingId}
        >
          {saving
            ? suspend
              ? "Suspending…"
              : "Reactivating…"
            : suspend
              ? "Confirm suspension"
              : "Confirm reactivation"}
        </button>
        <button
          className={styles.control}
          type="button"
          disabled={saving}
          onClick={() => {
            if (inFlight.current) return;
            returning.current = true;
            setError(null);
            setMode("idle");
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
