"use client";

import { useActionState, useId, useState } from "react";
import { recordRefundCaseAction } from "./case-actions";
import {
  caseDecisionLabels,
  refundCaseDecision,
  refundCaseHref,
  type RefundCaseActionTarget,
} from "./case-view";
import styles from "../deposit-refund-sources/refund-sources.module.css";
import evidenceStyles from "./evidence.module.css";

export default function RefundCaseActionForm({
  target,
}: {
  target: RefundCaseActionTarget;
}) {
  const fieldId = useId();
  const [note, setNote] = useState("");
  const [decision, setDecision] = useState("follow_up");
  const [state, action, pending] = useActionState(
    recordRefundCaseAction.bind(null, target),
    {},
  );
  return (
    <form action={action} className={evidenceStyles.caseForm}>
      <label htmlFor={`${fieldId}-decision`}>Case outcome</label>
      <select
        id={`${fieldId}-decision`}
        name="decision"
        value={decision}
        onChange={(event) => setDecision(event.target.value)}
      >
        {refundCaseDecision.options.map((value) => (
          <option key={value} value={value}>
            {caseDecisionLabels[value]}
          </option>
        ))}
      </select>
      <label htmlFor={`${fieldId}-note`}>Case note</label>
      <textarea
        id={`${fieldId}-note`}
        name="note"
        minLength={8}
        maxLength={500}
        rows={3}
        value={note}
        onChange={(event) => setNote(event.target.value)}
        aria-describedby={`${fieldId}-hint`}
        required
      />
      <p id={`${fieldId}-hint`}>
        Add a short summary or a provider case reference.
      </p>
      <button className={styles.primary} type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save case outcome"}
      </button>
      {state.error && <p role="alert">{state.error}</p>}
      {state.refresh && (
        <a
          className={styles.link}
          href={refundCaseHref(target.authorizationId)}
        >
          Reload case
        </a>
      )}
      {state.success && <p role="status">{state.success}</p>}
    </form>
  );
}
