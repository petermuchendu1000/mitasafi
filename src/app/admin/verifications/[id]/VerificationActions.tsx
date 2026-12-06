"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  approveVerification,
  rejectVerification,
} from "@/lib/services/admin-verification";
import { documentName } from "./review-format";
import styles from "./decision.module.css";

interface VerificationActionsProps {
  providerId: string;
  submittedAt: string;
  documents: Array<{ id: string; documentType: string }>;
  canApprove: boolean;
  reloadHref: string;
}

type Decision = "approve" | "correct";
type DecisionResult = { success: boolean; error?: string };

const maxReasonLength = 1_000;
const saveError = "We couldn’t save this decision. Try again.";

const successMessages: Record<Decision, string> = {
  approve: "Verification approved.",
  correct: "Corrections requested.",
};

export function VerificationActions({
  providerId,
  submittedAt,
  documents,
  canApprove,
  reloadHref,
}: VerificationActionsProps) {
  const router = useRouter();
  const id = useId();
  const [decision, setDecision] = useState<Decision | null>(null);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const returnFocus = useRef<Decision | null>(null);
  const approveButton = useRef<HTMLButtonElement>(null);
  const correctionsButton = useRef<HTMLButtonElement>(null);
  const confirmationHeading = useRef<HTMLHeadingElement>(null);
  const generalReason = useRef<HTMLTextAreaElement>(null);
  const successNotice = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (success) {
      successNotice.current?.focus();
    } else if (decision === "approve") {
      confirmationHeading.current?.focus();
    } else if (decision === "correct") {
      generalReason.current?.focus();
    } else if (returnFocus.current) {
      const target =
        returnFocus.current === "approve" && canApprove
          ? approveButton
          : correctionsButton;
      target.current?.focus();
      returnFocus.current = null;
    }
  }, [canApprove, decision, success]);

  async function save(kind: Decision, run: () => Promise<DecisionResult>) {
    if (inFlight.current || (kind === "approve" && !canApprove)) return;

    inFlight.current = true;
    setSaving(true);
    setError(null);

    try {
      const result = await run();
      if (!result.success) {
        setError(result.error || saveError);
        return;
      }
      setSuccess(successMessages[kind]);
      router.refresh();
    } catch {
      setError(saveError);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  function sendCorrections(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;

    const fields = new FormData(event.currentTarget);
    const notes = Object.fromEntries(
      ["general", ...documents.map(({ id }) => id)].flatMap((key) => {
        const value = String(fields.get(key) ?? "").trim();
        return value ? [[key, value]] : [];
      }),
    );

    if (Object.keys(notes).length === 0) {
      setError("Enter at least one reason for requesting corrections.");
      generalReason.current?.focus();
      return;
    }
    if (Object.values(notes).some((value) => value.length > maxReasonLength)) {
      setError("Keep each reason to 1,000 characters or fewer.");
      return;
    }

    void save("correct", () =>
      rejectVerification(providerId, submittedAt, notes),
    );
  }

  function openDecision(kind: Decision) {
    returnFocus.current = kind;
    setDecision(kind);
  }

  function cancelDecision() {
    if (inFlight.current) return;
    setError(null);
    setDecision(null);
  }

  const cancel = (
    <button
      className={styles.secondary}
      type="button"
      disabled={saving}
      onClick={cancelDecision}
    >
      Cancel
    </button>
  );

  return (
    <section className={styles.panel} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Review decision</h2>

      {success ? (
        <p
          ref={successNotice}
          className={styles.success}
          role="status"
          tabIndex={-1}
        >
          {success}
        </p>
      ) : (
        <>
          {!canApprove && (
            <div className={styles.notice}>
              <p id={`${id}-unavailable`}>
                Reload the unavailable documents before approving.
              </p>
              {!saving && (
                <a className={styles.reload} href={reloadHref}>
                  Reload documents
                </a>
              )}
            </div>
          )}

          {decision === null && (
            <div className={styles.actions}>
              <button
                ref={approveButton}
                className={`${styles.primary} action-primary`}
                type="button"
                disabled={!canApprove}
                aria-describedby={canApprove ? undefined : `${id}-unavailable`}
                onClick={() => openDecision("approve")}
              >
                Approve verification
              </button>
              <button
                ref={correctionsButton}
                className={styles.secondary}
                type="button"
                onClick={() => openDecision("correct")}
              >
                Request corrections
              </button>
            </div>
          )}

          {decision === "approve" && (
            <div className={styles.confirmation}>
              <h3 ref={confirmationHeading} tabIndex={-1}>
                Approve this verification?
              </h3>
              <p>
                The provider will be verified and can accept bookings while
                their profile is active.
              </p>
              <div className={styles.actions}>
                <button
                  className={`${styles.primary} action-primary`}
                  type="button"
                  disabled={!canApprove}
                  aria-disabled={saving || undefined}
                  aria-describedby={
                    canApprove ? undefined : `${id}-unavailable`
                  }
                  onClick={() =>
                    void save("approve", () =>
                      approveVerification(providerId, submittedAt),
                    )
                  }
                >
                  {saving ? "Approving…" : "Confirm approval"}
                </button>
                {cancel}
              </div>
            </div>
          )}

          {decision === "correct" && (
            <form className={styles.form} onSubmit={sendCorrections}>
              <p id={`${id}-reason-hint`}>
                Tell the provider what to update. Add at least one reason, up to
                1,000 characters per field.
              </p>
              <label className={styles.field}>
                General reason
                <textarea
                  ref={generalReason}
                  name="general"
                  rows={3}
                  maxLength={maxReasonLength}
                  readOnly={saving}
                  aria-describedby={`${id}-reason-hint`}
                />
              </label>

              <details className={styles.details}>
                <summary>Add document feedback</summary>
                <div className={styles.fields}>
                  {documents.map(({ id: documentId, documentType }) => (
                    <label key={documentId} className={styles.field}>
                      {documentName(documentType)}
                      <textarea
                        name={documentId}
                        rows={2}
                        maxLength={maxReasonLength}
                        readOnly={saving}
                      />
                    </label>
                  ))}
                </div>
              </details>

              <div className={styles.actions}>
                <button
                  className={`${styles.primary} action-primary`}
                  type="submit"
                  aria-disabled={saving || undefined}
                >
                  {saving ? "Sending…" : "Send corrections"}
                </button>
                {cancel}
              </div>
            </form>
          )}

          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}
