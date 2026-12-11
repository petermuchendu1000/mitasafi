"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { saveRefundOutcome, type DisputeDecisionState } from "./actions";
import { ReloadDisputeCase } from "./DisputeDecision";
import styles from "./case.module.css";

const initialState: DisputeDecisionState = { status: "idle", message: "" };
const money = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 });

export function RefundOutcomeForm({
  id,
  version,
  mode,
  amount,
}: {
  id: string;
  version: string;
  mode: "approve" | "confirm";
  amount: number;
}) {
  const [proof, setProof] = useState({
    originalReceipt: "",
    refundReceipt: "",
    refundAmount: "",
    destinationLastFour: "",
    confirmedAt: "",
  });
  const [checked, setChecked] = useState(false);
  const [result, save, pending] = useActionState(
    saveRefundOutcome.bind(null, id, version),
    initialState,
  );
  const feedback = useRef<HTMLParagraphElement>(null);
  const confirm = mode === "confirm";
  const reload = result.status === "stale" || result.status === "saved";

  useEffect(() => {
    if (result.message) feedback.current?.focus();
  }, [result]);

  return (
    <details className={styles.refundDisclosure}>
      <summary>
        {confirm ? "Record confirmed refund" : "Approve refund"}
      </summary>
      <form action={save} className={styles.decision} aria-busy={pending}>
        <input type="hidden" name="refundOutcome" value={mode} />
        <p>
          {confirm ? "Approved amount" : "Proposed amount"}{" "}
          <strong>KES {money.format(amount)}</strong>
        </p>
        {confirm ? (
          <fieldset
            aria-label="Payment provider evidence"
            className={styles.proofFields}
            disabled={pending || reload}
          >
            <label className={styles.message}>
              Original payment receipt
              <input
                name="originalReceipt"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                required
                pattern="[a-zA-Z0-9]{10}"
                maxLength={10}
                value={proof.originalReceipt}
                onChange={(event) =>
                  setProof({ ...proof, originalReceipt: event.target.value })
                }
              />
            </label>
            <label className={styles.message}>
              Refund receipt
              <input
                name="refundReceipt"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                required
                pattern="[a-zA-Z0-9]{10}"
                maxLength={10}
                value={proof.refundReceipt}
                onChange={(event) =>
                  setProof({ ...proof, refundReceipt: event.target.value })
                }
              />
            </label>
            <label className={styles.message}>
              Refund amount in KES
              <input
                name="refundAmount"
                inputMode="decimal"
                required
                pattern="[0-9]{1,8}([.][0-9]{1,2})?"
                maxLength={11}
                value={proof.refundAmount}
                onChange={(event) =>
                  setProof({ ...proof, refundAmount: event.target.value })
                }
              />
            </label>
            <label className={styles.message}>
              Recipient phone last four digits
              <input
                name="destinationLastFour"
                inputMode="numeric"
                autoComplete="off"
                required
                pattern="[0-9]{4}"
                maxLength={4}
                value={proof.destinationLastFour}
                onChange={(event) =>
                  setProof({
                    ...proof,
                    destinationLastFour: event.target.value,
                  })
                }
              />
            </label>
            <label className={styles.message}>
              Confirmed at (EAT)
              <input
                type="datetime-local"
                name="confirmedAt"
                required
                value={proof.confirmedAt}
                onChange={(event) =>
                  setProof({ ...proof, confirmedAt: event.target.value })
                }
              />
            </label>
            <label>
              <input
                type="checkbox"
                name="checkedProviderRecord"
                required
                checked={checked}
                onChange={(event) => setChecked(event.target.checked)}
              />
              I checked the completed refund in the payment provider’s records.
            </label>
          </fieldset>
        ) : (
          <p>
            Approval keeps the case open while finance confirms the payment.
          </p>
        )}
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
              : confirm
                ? "Save confirmed refund"
                : "Approve refund"}
          </button>
        )}
      </form>
    </details>
  );
}
