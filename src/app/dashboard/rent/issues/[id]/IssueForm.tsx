"use client";

import { useActionState } from "react";
import { rentIssueReasons } from "@/lib/payments/rent-reversals";
import { updateRentIssue } from "../actions";
import styles from "../rent-issues.module.css";

export function IssueForm({
  attemptId,
  step,
}: {
  attemptId: string;
  step: "report" | "requested" | "submitted";
}) {
  const [state, formAction, pending] = useActionState(
    updateRentIssue.bind(null, attemptId),
    {},
  );

  return (
    <form action={formAction} className={styles.form}>
      {step === "report" && (
        <label>
          What happened?
          <select name="reason" defaultValue="" required disabled={pending}>
            <option value="" disabled>
              Choose a reason
            </option>
            {Object.entries(rentIssueReasons).map(([reason, label]) => (
              <option key={reason} value={reason}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      {step === "requested" && (
        <label>
          Palpluss case reference
          <input
            name="reference"
            minLength={2}
            maxLength={64}
            required
            disabled={pending}
            autoComplete="off"
          />
        </label>
      )}
      {state.error && (
        <p className={styles.error} role="alert">
          {state.error}
        </p>
      )}
      <div className={styles.actions}>
        {step !== "submitted" && (
          <button
            type="submit"
            name="intent"
            value={step === "report" ? "report" : "submitted"}
            disabled={pending}
          >
            {step === "report" ? "Report issue" : "Record Palpluss case"}
          </button>
        )}
        {step !== "report" && (
          <button
            type="submit"
            name="intent"
            value="closed"
            formNoValidate
            disabled={pending}
            className={styles.secondary}
          >
            {step === "requested" ? "Close without sending" : "Close case"}
          </button>
        )}
      </div>
      {pending && <p role="status">Saving…</p>}
    </form>
  );
}
