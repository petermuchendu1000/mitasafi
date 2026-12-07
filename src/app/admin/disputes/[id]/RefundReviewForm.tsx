"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { saveRefundReview, type DisputeDecisionState } from "./actions";
import { ReloadDisputeCase } from "./DisputeDecision";
import styles from "./case.module.css";

const initialState: DisputeDecisionState = { status: "idle", message: "" };

export function RefundReviewForm({
  id,
  version,
  mode,
}: {
  id: string;
  version: string | null;
  mode: "refer" | "decline";
}) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [result, save, pending] = useActionState(
    saveRefundReview.bind(null, id, version),
    initialState,
  );
  const feedback = useRef<HTMLParagraphElement>(null);
  const refer = mode === "refer";
  const reload = result.status === "stale" || result.status === "saved";

  useEffect(() => {
    if (result.message) feedback.current?.focus();
  }, [result]);

  return (
    <details className={styles.refundDisclosure}>
      <summary>
        {refer ? "Refer a refund for review" : "Decline the refund request"}
      </summary>
      <form action={save} className={styles.decision} aria-busy={pending}>
        <input type="hidden" name="refundAction" value={mode} />
        {refer && (
          <label className={styles.message}>
            Proposed amount in KES
            <input
              className={styles.amount}
              name="refundAmount"
              type="text"
              inputMode="decimal"
              required
              pattern="[0-9]{1,8}([.][0-9]{1,2})?"
              maxLength={11}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
        )}
        <label className={styles.message}>
          Reason shown to both parties
          <textarea
            name="refundReason"
            rows={3}
            required
            maxLength={1000}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        <small>
          {refer
            ? "The case stays open while finance reviews the proposed amount."
            : "The case stays open so you can record the final outcome."}
        </small>
        {result.message && (
          <p
            ref={feedback}
            tabIndex={-1}
            role={result.status === "error" ? "alert" : "status"}
            className={styles.feedback}
          >
            {result.message}
          </p>
        )}
        {reload ? (
          <ReloadDisputeCase>Reload case</ReloadDisputeCase>
        ) : (
          <button className={styles.primary} type="submit" disabled={pending}>
            {pending
              ? "Saving…"
              : refer
                ? "Refer for refund review"
                : "Decline refund request"}
          </button>
        )}
      </form>
    </details>
  );
}
